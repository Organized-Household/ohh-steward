# DIP — S1.2 Dev database reset and migration pipeline

| Field | Value |
|---|---|
| Story | S1.2 (Epic E1 Foundation and design system), Backlog Rev 2 |
| DIP ID | DIP-S1.2 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-12 |
| Readiness | L3 Approved. Validator PASS (Dec 12, 2026, after the owner's BQ-1 answer); Claude's DIP review approved (Dec 12, 2026, 01:37 UTC) with one wording fix in §1, applied. Frozen. |
| Sources | BACKLOG.md S1.2; ATD Rev 2 §1 (C11), §2 I12, §3.1, §4 NFR-3 and NFR-11, DD-08, DD-09, DD-10; DVP Rev 2 §1.5, §2 row 5, §8.6, TC-1.2-1 to TC-1.2-5, VC-1 to VC-9, pattern P-3; Execution Manifest Rev 2 §1.1, §3, §5; DIP-S1.1 (merged into `dev` at `b014dd5`); September migrations under `reference/september-2026/supabase/migrations/` (20 files, read only) |

## Blocking Questions / Decisions Required

### BQ-1. Three September objects live outside the `public` schema — RESOLVED (owner, option A)

**Resolution (2026-12-12 01:35 UTC):** the owner answered "Remove all three" to the question describing option A. This sets the reset's scope only; it is not approval of any SQL. The owner still approves the exact generated SQL at step 12 before anything is dropped.

The September migrations created three things that are not in `public`, and the reset cannot leave dev working without changing them. The Backlog says "Touching Supabase's auth, storage or system schemas" is not to be implemented, and AC2 says Supabase's own auth tables stay untouched. These three are September's own objects, not Supabase's, but each sits in a schema that Supabase or its CLI manages, so the owner decided.

| Object | Where | Why it matters |
|---|---|---|
| Trigger `trg_bootstrap_household_on_signup` | on the table `auth.users` (from `20260905133453_household_bootstrap_trigger.sql`) | It calls `public.fn_bootstrap_household()`. Postgres will not drop that function while the trigger exists; if only the function went, every new sign-up on dev would fail. |
| pg_cron job `rollover-budget-periods-daily` | `cron.job` (from `20260907140000_budget_period_rollover.sql`) | It runs `select fn_rollover_budget_periods();` at 03:00 daily. After the reset it would fail every night. |
| September rows in `supabase_migrations.schema_migrations` | the Supabase CLI's migration history table | The CLI refuses to push new migrations while the remote history lists versions that are not in the repository. Without clearing them, AC3 cannot work. |

- **Option A (recommended):** the reset drops that one trigger on `auth.users` (no table, column, row or other trigger in `auth` changes), unschedules that cron job, and deletes the September version rows from the migration history. Everything else outside `public` stays as is: auth users and their data, storage, the `pg_net` and `pg_cron` extensions, Edge Functions. Each of the three statements appears in the quoted preview, so the owner sees them before saying yes.
- **Option B:** leave all three. The reset then cannot drop the two functions they depend on, new sign-ups on dev fail until S2.1 replaces the trigger, the cron job fails nightly, and the migration pipeline (AC3) needs a different approach that this DIP does not cover. Not recommended.

The preview job (step 12) lists every object outside `public` that depends on a `public` object. If it finds anything other than the three above, the generator stops and that becomes a new Blocking Question; nothing is dropped.

### Owner setup before the first pull request of this story merges (Execution Manifest §3, DVP §1.5)

These are the owner's steps. None of them is done by Claude, and no secret value passes through Claude.

1. In the repository settings, create the GitHub environment `dev-database`, limited to the branch `dev`, with one secret `SUPABASE_DEV_DB_URL`: the **Session pooler** connection string for the Supabase dev project `poqvothxwmjbtitqtbgh` (Supabase dashboard → Connect → Session pooler), with the database password filled in.
2. Create the GitHub environment `production`, limited to the branch `main`, with the owner's approver account as **required reviewer**. Its secret `SUPABASE_PROD_DB_URL` is added later, when the prod project exists again (open loop before REL-1); this story never uses it.
3. (Already open from S1.1, not blocking:) branch protection on `dev` and `main` with `CI / checks` and `CI / db-scripts` as required checks.

## 1. Overview

**Business intent.** The owner wants the new data model to start on an empty dev database, and every later schema change to arrive as a numbered migration applied by CI, so that dev and prod can never drift (Backlog S1.2 user story; PIB O2, O3, C7, A15; PSDD FC-35; ATD DD-08).

**What this story delivers.**
- A read-only **preview job** that lists every object in the dev `public` schema with exact row counts for tables, every object outside `public` that depends on them, and the exact SQL that would drop them, generated deterministically from the live catalog.
- A **one-time reset job** on dev that runs only that exact SQL, only after the owner's yes and the owner's approval of the pull request that commits it, in one transaction, and only while the September migration history is still present.
- A **migration pipeline**: on every push to `dev`, CI previews the reset (read only), applies any new migrations (a no-op when there are none) to dev with the Supabase CLI and then lists the real objects in `public`; a manual workflow applies migrations to prod only from `main`, only in the protected `production` environment the owner approves.
- A first, empty **baseline migration** applied to dev through CI, with the object list as proof.
- A **runbook** (`supabase/README.md`) for the reset and for adding migrations.

**Delivered in two pull requests,** because the Backlog requires the owner's yes on SQL that only exists after the preview runs against live dev:
- **PR A — pipeline and preview** (steps 1–11): workflows, SQL scripts, tests, runbook. Merging it into `dev` runs the preview job. Nothing is dropped; no migration exists yet.
- **PR B — approved reset and baseline** (steps 12–17): the exact reset SQL the owner approved and the baseline migration. Merging it runs the reset, then applies the baseline, then lists the objects.

**Out of this story (scope boundary from the Backlog):** the new schema itself (E2, S2.1 to S2.3); pgTAP access tests on a fresh local stack (DD-09, S2.5); Vercel and EAS environment values (S1.3); waking or changing prod (owner, before S9.2).

**Trust boundary.** Untrusted inputs: (a) the live dev catalog (names of tables, functions and types created in September), which flow into generated DDL and must be quoted as identifiers, never interpolated as text; (b) the database connection string, a secret held only in the GitHub environment; (c) pull request code, which must never run with database secrets.

## 2. Technical Specification

**Tools (pinned).**

| Tool | Version | How |
|---|---|---|
| Supabase CLI | 3.6.0 | `supabase/setup-cli@689adcfb80d947100a1eab127289b97d1fb07b13` (tag v3.2.0) with `version: 3.6.0` |
| psql | the PostgreSQL client preinstalled on `ubuntu-latest` | `psql` with `-X -v ON_ERROR_STOP=1` |
| Postgres for script tests | `postgres:17.6` image as a GitHub Actions service container | CI job `db-scripts` only; no secrets |
| Node, pnpm, Vitest | as in DIP-S1.1 | unchanged |

No new npm dependency. If the CLI version or action commit cannot be used, stop and report it as a Blocking Question; do not substitute.

**Supabase CLI 3.x target syntax.** `supabase db push --remote="$DB_URL" --yes --skip-vault`. (The older `--db-url` flag is gone in 3.x; checked with `supabase db push --help` on 3.6.0, Dec 12, 2026.) Running `--dry-run` first is required in every job.

**Layout added by this story.**
```
supabase/
├── README.md                       runbook: reset, adding a migration, prod release
├── migrations/
│   └── <timestamp>_baseline.sql    PR B only; comment-only, no statements
├── reset/
│   ├── preview.sql                 read-only report of objects and row counts
│   ├── generate-reset.sql          read-only; prints the reset SQL, deterministic
│   └── dev-reset.sql               PR B only; the exact SQL the owner approved
└── verify/
    └── list-objects.sql            read-only; real objects in public (AC4)
.github/workflows/
├── db-dev.yml                      push to dev: preview, one-time reset, migrate, verify
└── db-prod.yml                     manual, main only, environment production
tooling/db-checks/
├── fixture.sql                     a small September-shaped schema for script tests
└── reset-scripts.test.ts           runs the scripts against the service Postgres
```

**`preview.sql` (read-only).** Starts with `begin transaction read only;` and ends with `rollback;`. Prints, in this order, each section sorted by schema, then name:
1. Tables in `public` with exact row counts (one `count(*)` per table, built with `format('select count(*) from %I.%I', schema, name)` and run through `query_to_xml`, so names are quoted identifiers).
2. Views and materialized views, functions and procedures (with identity arguments), types (enum, composite, domain; not table row types), and sequences not owned by a table, in `public`.
3. Objects outside `public` that depend on a `public` object (from `pg_depend`), with their kind.
4. pg_cron jobs (name, schedule, command), if `cron.job` exists.
5. Rows of `supabase_migrations.schema_migrations`, if that table exists.
Objects that belong to an extension (`pg_depend.deptype = 'e'`) are excluded from every list and counted in one line ("kept: N objects owned by extensions").

**`generate-reset.sql` (read-only).** Same transaction wrapper. Prints only the reset SQL, nothing else, so that `psql -At` output is the file. Output is deterministic (sorted, no timestamps), so the same catalog always gives byte-identical SQL. Shape:
```
-- OHh Steward S1.2 dev reset. Generated from the live catalog by supabase/reset/generate-reset.sql.
-- Runs once, on Supabase dev only, in one transaction. No CASCADE: any unexpected dependency aborts it.
begin;
select cron.unschedule('<job name>');                          -- one line per cron job (BQ-1, owner chose A)
drop trigger <trigger> on auth.users;                          -- only triggers on auth.users whose function is in public (BQ-1 A)
drop materialized view public.<a>, public.<b>;                 -- omitted if none
drop view public.<a>, public.<b>;                              -- omitted if none
drop table public.<a>, public.<b>, ...;                        -- all tables in one statement, so foreign keys between them do not matter
drop function public.<f>(<identity args>), ...;                -- omitted if none
drop type public.<t>, ...;                                     -- omitted if none
drop sequence public.<s>, ...;                                 -- only sequences not owned by a table; omitted if none
delete from supabase_migrations.schema_migrations where version in ('<v1>', ...);   -- (BQ-1 A)
commit;
```
Rules: every identifier through `format('%I')` or a `regprocedure`/`regtype` cast; never `CASCADE`, `drop schema`, `truncate`, or any statement on `auth` other than the `drop trigger` lines, nor on `storage`. If section 3 of the preview contains anything other than triggers on `auth.users` (for example a storage policy or a trigger in another schema), the generator raises an error naming the object and prints no SQL.

**`list-objects.sql` (read-only, AC4).** Lists from the catalog, not from the migration history: tables, views, functions, types, sequences, RLS policies (`pg_policies`), and triggers in `public`; triggers on `auth.users` whose function is in `public`; and the migration history versions. Ends with one line `public_objects=<n>`, the count of all `public` objects listed (extension-owned excluded).

**`db-dev.yml`.** Trigger: `push` to `dev` only (no `pull_request`, no `pull_request_target`, no `workflow_dispatch` in this story). `permissions: contents: read`. `concurrency: { group: db-dev, cancel-in-progress: false }`. Every job: `environment: dev-database`, `runs-on: ubuntu-latest`, `timeout-minutes: 15`, `actions/checkout@v4` with `persist-credentials: false`, env `DB_URL: ${{ secrets.SUPABASE_DEV_DB_URL }}` and `DO_NOT_TRACK: '1'`, and a first step **"Check target is dev"** that fails unless `DB_URL` contains `poqvothxwmjbtitqtbgh` and does not contain `epyrsgsmvorxewmuuexr` (no echo of the value).
- Job `preview`: runs `preview.sql` and `generate-reset.sql`; writes both outputs to the job summary in fenced blocks; uploads `generated-reset.sql` as artifact `dev-reset-preview` (retention 7 days); computes its SHA-256 and writes it to the summary and as a job output.
- Job `reset` (needs `preview`): runs only when all three hold, otherwise it ends with a summary line saying which one did not: (1) `supabase/reset/dev-reset.sql` exists in the commit; (2) its SHA-256 equals the preview job's SHA-256 of freshly generated SQL (no drift since the owner's yes); (3) `supabase_migrations.schema_migrations` still contains at least one row whose version is not a file in `supabase/migrations/` (the reset has not run). When it runs: `psql -X -v ON_ERROR_STOP=1 --single-transaction -f supabase/reset/dev-reset.sql`, then `list-objects.sql` to the summary.
- Job `migrate` (needs `reset`, runs whether `reset` ran or skipped, but not if it failed): first a guard that skips with a summary line if the history still holds versions with no matching file ("dev reset has not run yet"); then `supabase db push --remote="$DB_URL" --dry-run --yes --skip-vault`, then the same without `--dry-run`, then `list-objects.sql` to the summary.

**`db-prod.yml`.** Trigger: `workflow_dispatch` only. `permissions: contents: read`. Job `migrate-prod`: `if: github.ref == 'refs/heads/main'`, `environment: production` (the owner's required review is the gate), env `DB_URL: ${{ secrets.SUPABASE_PROD_DB_URL }}`, a first step that fails unless `DB_URL` contains `epyrsgsmvorxewmuuexr` and not `poqvothxwmjbtitqtbgh`, then dry run, push, `list-objects.sql`. This story adds the file and never runs it.

**`ci.yml` change.** Add job `db-scripts` (no secrets, `permissions` stays `contents: read`): service container `postgres:17.6` with `POSTGRES_HOST_AUTH_METHOD: trust` (no password anywhere), health check, then `pnpm install --frozen-lockfile` and `pnpm run test:db` with `PGHOST=localhost PGUSER=postgres PGDATABASE=postgres`. The existing `checks` job is unchanged.

**`fixture.sql`.** A throwaway schema shaped like September's risks: schemas `auth` (table `users` with two rows) and `supabase_migrations` (table `schema_migrations` with three versions) and a stub `cron` schema (table `job` with one row, function `unschedule(text)` that deletes it); in `public`: an enum, three tables with foreign keys between them (one also referencing `auth.users`), an RLS policy, a view, two functions, a trigger on a `public` table, a standalone sequence, and a trigger on `auth.users` calling a `public` function; one extension-owned object (`create extension if not exists pgcrypto schema public` is not used; instead `citext` in schema `public`, whose objects must be excluded).

**`reset-scripts.test.ts`** (root script `test:db` = `vitest run --config tooling/db-checks/vitest.config.ts`). Fails immediately if `PGHOST` is unset. Before each case, drops and recreates a scratch database and loads `fixture.sql`. Uses `spawnSync('psql', [args...])` with argument arrays only.

## 3. Implementation Instructions

1. **Standing Rule:** Implement only what is necessary to satisfy the Acceptance Criteria. Any implementation that goes beyond the ACs is out of scope for this story. If additional work appears needed beyond the ACs, surface it as a Blocking Question — do not silently expand scope. Do NOT add, remove, or modify any authorization rules, security constraints, or business logic that is not present in the original source code and not explicitly required by the Acceptance Criteria. Preserve existing behavior exactly. Any perceived gap or improvement must be raised as a Blocking Question — do not silently implement it. This rule governs security *policy*, not secure *implementation*: the Secure Coding Baseline below always applies and is never out of scope.

2. **Standing Rule scope clarification:** the Standing Rule forbids changing **security policy** - who may do what, which roles exist, which endpoints are protected, what an authorization check decides. It does **not** forbid, and never overrides, the **Secure Coding Baseline**: writing the authorized behavior safely. Parameterizing a query, validating input at a trust boundary, encoding output, keeping a secret out of source, and keeping sensitive data out of logs are *implementation obligations*, not scope additions. **If satisfying an Acceptance Criterion appears to require weakening the Secure Coding Baseline, that is a Blocking Question - never resolve it by writing the insecure version.**

3. **Do NOT implement:**
   - Dropping anything without the owner's yes on the quoted preview and the owner's approving review of PR B.
   - Any change to prod, waking prod, dispatching `db-prod.yml`, or adding a prod secret.
   - Touching Supabase's auth, storage or system schemas beyond the three statements BQ-1 option A names (chosen by the owner).
   - Applying SQL or migrations by hand, from a developer machine, or through a chat connector (Supabase MCP included), to dev or prod.
   - `supabase db reset --linked`, `drop schema`, `CASCADE`, `truncate`, or deleting auth users.
   - Any new table, policy, function or seed data (E2).
   - pgTAP tests or `supabase start` in CI (S2.5).
   - Running any database job on `pull_request`, or giving `ci.yml` any secret.
   - Editing `reference/september-2026/`.
   - Entering, reading back, printing or committing any connection string or password.

**PR A — pipeline and preview**

4. **Pre-checks.** `dev` contains `b014dd5` (S1.1 merge). `CI / checks` passed on it. If not, stop.
5. Branch `feature/S1.2a-migration-pipeline` from `origin/dev`. First commit: this DIP saved verbatim to `documentation/dips/DIP-S1.2.md` ("S1.2: Add DIP").
6. Write `tooling/db-checks/fixture.sql` and `reset-scripts.test.ts` first, with these cases, and watch them fail:
   - (a) `preview.sql` on the fixture lists the three tables with row counts, the view, both functions, the enum, the sequence, the trigger on `auth.users` under "outside public", the cron job and the three history versions, and excludes `citext` objects.
   - (b) `generate-reset.sql` run twice gives byte-identical output; it contains no `cascade`, `drop schema`, `truncate`, `storage.`, and no `auth.` text except `drop trigger … on auth.users`.
   - (c) applying the generated SQL with `--single-transaction` leaves `list-objects.sql` reporting `public_objects=0`; `auth.users` still has its two rows and its columns unchanged; the cron job and the three history rows are gone.
   - (d) negative: add a policy on a fake `storage.objects` table that calls a `public` function; the generator exits non-zero, names that policy, and prints no `drop` line.
   - (e) negative: insert one extra table between generation and apply; applying the old SQL still succeeds for the listed objects, and a fresh generation differs (proves the drift check in `db-dev.yml` has something to compare).
   - (f) negative: inject a dependency the generator does not know (a view in schema `other` selecting from a `public` table); applying the SQL fails and the whole transaction rolls back (all fixture tables still exist).
7. Write `supabase/reset/preview.sql`, `generate-reset.sql` and `supabase/verify/list-objects.sql` until the tests pass on a local Postgres. Every catalog name goes through `format('%I…')` or a reg-type cast.
8. Write `.github/workflows/db-dev.yml` and `db-prod.yml` as in §2, and add the `db-scripts` job to `ci.yml`.
9. Add repo checks in `tooling/repo-checks/db-workflows.test.ts`: `db-dev.yml` triggers only on `push` to `dev`, references only `secrets.SUPABASE_DEV_DB_URL`, contains `poqvothxwmjbtitqtbgh` in its target check and no `SUPABASE_PROD_DB_URL`; `db-prod.yml` triggers only on `workflow_dispatch`, uses `environment: production`, checks `refs/heads/main`, references only `secrets.SUPABASE_PROD_DB_URL`; no workflow uses `pull_request_target`; `ci.yml` still has no `secrets.`; every workflow has only `contents: read`; if `supabase/reset/dev-reset.sql` exists, it starts with the two comment lines and `begin;`, ends with `commit;`, and contains none of the banned strings in step 6(b).
10. Write `supabase/README.md` (runbook): what the preview shows and where (job summary and artifact); how the owner's yes is recorded (chat message plus PR B review); how the reset is gated; how to add a migration (`supabase migration new <name>` locally, numbered by timestamp, forward-only: never edit or delete an applied migration; a fix is a new migration); how a prod release runs (dispatch `db-prod.yml` on `main`, the owner approves the `production` environment). Add one line to the root README's layout section for `supabase/`.
11. Run locally: `pnpm run ci`, and `pnpm run test:db` against a local Postgres; record outputs including the three negative cases. Push, open PR A into `dev` with the description in §10. **Stop.** Merge only after the owner sets up `dev-database` (owner setup 1) and approves PR A on GitHub. After merge, confirm the `db-dev.yml` run: `preview` succeeded; `reset` skipped with "no dev-reset.sql"; `migrate` skipped with "dev reset has not run yet".

**Owner's yes on the quoted preview (Unsafe gate)**

12. From the `preview` job of that run, take the job summary and the `dev-reset-preview` artifact (read through the GitHub API; nothing else touches the database). Show the owner, quoted exactly: the table list with row counts, the list of other objects, the objects outside `public` and the full generated SQL with its SHA-256. Ask for a yes on that exact SQL. If the generator stopped on an unknown dependency, raise it as a Blocking Question instead. **Stop until the owner says yes in the conversation.** Any change to the SQL means a new preview and a new yes.

**PR B — approved reset and baseline**

13. Branch `feature/S1.2b-dev-reset` from `origin/dev`. Commit the artifact byte for byte as `supabase/reset/dev-reset.sql` ("S1.2: Add approved dev reset SQL"). Check its SHA-256 equals the one the owner approved.
14. Create the baseline with `supabase migration new baseline` (Supabase CLI 3.6.0) and give it one comment line and no statements: `-- Baseline for the new OHh Steward schema (S1.2). Intentionally empty; E2 adds the first tables.` Commit ("S1.2: Add empty baseline migration").
15. Run `pnpm run ci` and `pnpm run test:db`. Push, open PR B into `dev`; its description quotes the owner's yes (date, time, words) and the SHA-256. **Stop.** Merge only after the owner's approving review.
16. After merge, watch the `db-dev.yml` run: `preview` regenerates SQL with the same SHA-256; `reset` runs and succeeds; `migrate` dry-runs then applies the baseline; `list-objects.sql` reports `public_objects=0` and the migration history lists only the baseline version. If the SHA-256 differs (dev changed after the yes), `reset` does not run: report it, run a new preview, and ask again.
17. Report to the owner with the run link and the object list. Prod is not touched.

## 4. Code Requirements

**Business logic:** none in the app. The logic is in three read-only SQL reports, one generated one-time DDL script and two workflows.

**Data transformations:** catalog rows → sorted text report; catalog rows → deterministic DDL text.

**Validation rules:**
- The reset runs only if the committed file's SHA-256 equals freshly generated SQL from the same run.
- The reset runs only while the September history is present (one-time).
- The target check fails closed when the connection string does not name the expected project.
- Migrations: file names `<14-digit timestamp>_<snake_case>.sql`, forward-only; a repo check fails if a migration file that exists on `origin/dev` is changed or deleted in a pull request (compare with `git diff --name-status origin/dev...HEAD -- supabase/migrations` in `db-workflows.test.ts`, skipped only when `origin/dev` is not fetchable, and then reported).

**Error handling:** `psql -v ON_ERROR_STOP=1` everywhere; `--single-transaction` for the reset; any error ends the job red with Postgres's message, which names objects but never the connection string. Skips write one plain line to the job summary saying why.

**Edge cases:** no tables in `public` (generator prints only `begin;`, the history delete if any, and `commit;`); no cron schema; no migration history table; function overloads (identity arguments disambiguate); names that need quoting (mixed case, spaces) handled by `%I`.

### Secure Coding Requirements

1. **Injection.** All SQL is parameterized. String concatenation or interpolation of any value into SQL, shell commands, file paths, LDAP filters, or XPath is prohibited. This applies equally to SQL written *by the DIP author* - any SQL supplied in a DIP must itself be parameterized, or explicitly marked as a one-time DDL/migration statement executed with no user-supplied input. (CWE-89, CWE-78; ASVS V5)
2. **Input validation at trust boundaries.** Validate type, range, length, format, and allowed values on every input crossing a boundary - API request, message payload, file, or external system response. Validate on the server side; client-side validation is never sufficient. Reject by default rather than sanitize where a closed set of valid values exists. (ASVS V5)
3. **Output encoding.** Encode data for the context it enters - HTML, URL, SQL identifier, log line, or downstream message. (CWE-79; ASVS V5)
4. **Secrets.** No credential, connection string, key, token, or certificate may appear in source, configuration committed to the repository, test fixtures, log output, error messages, or telemetry. Secrets are resolved at runtime through the platform's secret interface. (CWE-798; ASVS V6, V14)
5. **Sensitive data in logs and telemetry.** Do not log credentials, tokens, personal data, or full message payloads. Where a payload must be traceable, log an identifier or reference, never the content. This obligation applies to structured logs, traces, spans, and metric dimensions alike. (CWE-532; ASVS V7, V8)
6. **Authentication and authorization.** Use the platform's primitives. Never implement custom authentication, session handling, or token validation. Enforce authorization on the server for every protected operation, and **fail closed** - an authorization check that errors must deny, never allow. (ASVS V2, V3, V4)
7. **Least privilege.** Database principals, service identities, file permissions, and network access are the minimum required by the story. Do not grant broad roles for convenience. (ASVS V1)
8. **Cryptography.** Never write custom cryptography or invent a scheme. Use platform-provided algorithms and key management. TLS is required for all data in transit; do not disable certificate validation, including in test and development code paths. (CWE-327, CWE-295; ASVS V6, V9)
9. **Deserialization and parsing.** Treat every inbound payload as untrusted. Do not deserialize to arbitrary or polymorphic types from untrusted input. Disable external entity resolution when parsing XML. (CWE-502, CWE-611; ASVS V5)
10. **Error handling.** Error responses must not disclose stack traces, SQL text, connection strings, internal hostnames, or file paths. Log the detail internally; return a correlation identifier externally. (CWE-209; ASVS V7)
11. **Dependencies.** Do not add a dependency not named in the DIP. Any dependency the DIP does add must be pinned to an explicit version. (ASVS V14)
12. **Concurrency and state.** Where the story involves shared state, leases, or idempotency, the implementation must be safe under concurrent execution and retry. A check-then-act sequence over shared state must be atomic. (CWE-362)

#### Application to this story

- **Obligation 1 (Injection)** is central. The generated reset is a one-time DDL script with no user-supplied input; every object name in it comes from the catalog through `format('%I')` or a `regprocedure`/`regtype` cast. Row counts in the preview use `format('… %I.%I')` inside `query_to_xml`. Test helpers call `psql` through `spawnSync` with argument arrays, never a shell string.
- **Obligation 4 (Secrets):** the only secrets are `SUPABASE_DEV_DB_URL` (environment `dev-database`) and, later, `SUPABASE_PROD_DB_URL` (environment `production`), both entered by the owner. They are passed to tools through environment variables, never echoed. The CI test database uses trust authentication, so no password exists in the repository. secretlint keeps running over the repository and build output (S1.1).
- **Obligation 5 (Logs):** job summaries show object names, row counts and SQL only; no row data, no connection string. The target-check step compares without printing.
- **Obligation 7 (Least privilege):** every workflow keeps `permissions: contents: read`; database jobs run only on `push` to `dev` (or manual on `main` for prod), never on pull requests, so pull request code never sees a database secret; environments are limited to their branch; prod needs the owner's review. Using the `postgres` role through the pooler is the minimum that can drop September's objects; no new role or grant is created.
- **Obligation 6 (fail closed):** the target check, the SHA-256 match and the one-time guard each stop the job when in doubt.
- **Obligation 8 (TLS):** the pooler connection keeps Supabase's default TLS; no `sslmode=disable` anywhere (repo check).
- **Obligation 10 (Errors):** Postgres errors name objects, which is expected in CI logs; connection strings are masked by GitHub and never printed by scripts.
- **Obligation 11 (Dependencies):** one GitHub Action pinned by commit (`supabase/setup-cli`), CLI 3.6.0, image `postgres:17.6`. No npm additions.
- **Obligation 12 (Concurrency):** `concurrency: db-dev` with `cancel-in-progress: false` serializes dev database runs; the reset is one transaction, and the one-time guard is re-checked inside the same job immediately before it runs.
- Obligations 2, 3 and 9 have no runtime surface beyond the catalog-name quoting above (no app inputs, no rendering, no parsing of payloads).

## 5. API Contract

None. No endpoint, route, server action or Edge Function is added or changed. The existing September Edge Functions deployed to dev (if any) are not touched; they will fail once their tables are gone, which is expected and harmless on dev.

## 6. Acceptance Criteria

From Backlog S1.2, each mapped to its DVP test case.

1. **AC1 (TC-1.2-1, CI pipeline run).** Given Supabase dev (poqvothxwmjbtitqtbgh) holds the September tables, when the reset is prepared, then the exact SQL that drops them is shown to the owner as a preview with the list of tables and row counts, and nothing is dropped until the owner says yes. Verified by: the `db-dev.yml` run after PR A shows `preview` succeeded and `reset` skipped; the preview quoted to the owner matches the artifact's SHA-256; tests 6(a) and 6(b).
2. **AC2 (TC-1.2-2, CI pipeline run).** Given the owner's yes, when the reset runs on dev, then dev has no tables in the public schema from September, and Supabase's own auth tables are untouched. Verified by: the run after PR B shows `reset` succeeded and `list-objects.sql` reports no table in `public`; test 6(c) proves `auth.users` keeps its rows and columns and that only the named trigger is removed.
3. **AC3 (TC-1.2-3, CI pipeline run).** Given the migrations folder, when a migration is added, then it is numbered, forward-only, and applied to dev first; prod (epyrsgsmvorxewmuuexr) receives it only after the owner approves the release, by the CLI in CI (ATD DD-08). Verified by: the baseline applied by `migrate` on dev; `db-workflows.test.ts` (naming, forward-only check, prod workflow manual on `main` behind `production`).
4. **AC4 (TC-1.2-4, CI pipeline run).** Given a migration was applied, when the schema is checked, then a query of the real objects (tables, policies, functions) confirms it, not only the migration list. Verified by: `list-objects.sql` output in the `migrate` job summary after the baseline (`public_objects=0`, history shows only the baseline).
5. **AC5 (TC-1.2-5, CI pipeline run).** Given the prod project, when this story is done, then prod has not been changed by this story. Verified by: no run of `db-prod.yml` exists; `db-dev.yml` target check refuses the prod reference; `db-workflows.test.ts`.
6. **Negative security criterion (Secure Coding Baseline, obligations 1, 4, 6 and 7).** No workflow that runs on `pull_request` references a secret; the reset SQL contains no `CASCADE`, `drop schema`, `truncate` or `storage.` text and no `auth.` text other than the named `drop trigger`; a dependency the generator does not know makes it stop without SQL (test 6(d)), and an unexpected dependency at apply time rolls the whole reset back (test 6(f)); a connection string naming the wrong project stops the job. Verified by `db-workflows.test.ts` and `reset-scripts.test.ts`.

## 7. Non-Functional Requirements

- **Performance:** each `db-dev.yml` job finishes in under 5 minutes (timeout 15); the `db-scripts` CI job in under 5 minutes.
- **Reliability:** the generator is deterministic; the reset is one transaction and one-time; the dev jobs are serialized; a failed reset leaves dev exactly as before.
- **Release safety (ATD NFR-11):** prod migrations only from `main`, only through the `production` environment with the owner's review.
- **Maintainability:** one runbook; migrations numbered by timestamp; scripts are plain SQL readable in review.
- **Accessibility:** not applicable.

### Security

- **ASVS Level 2 chapters in scope:** V1 Architecture (V1.14 configuration and least privilege for CI identities), V5 Validation (V5.3 output encoding of SQL identifiers), V6.4 secret management, V7 logging (no secrets in logs), V14 Configuration (V14.1 build and deploy pipeline, V14.2 pinned dependencies).
- **Trust boundaries crossed:** (1) GitHub Actions → Supabase dev database over TLS with an owner-held secret; (2) live catalog names → generated DDL; (3) pull request code → CI without secrets.
- **Sensitive data handled:** the dev connection string (secret). September test rows are counted, never read or printed.
- **Weaknesses this story must not introduce:** CWE-89 SQL injection through object names; CWE-798 hard-coded credentials; CWE-532 secrets in logs; CWE-250 and CWE-732 excessive privilege (secrets on `pull_request`); CWE-362 race between two reset runs; CWE-295 disabled certificate validation.

## 8. Deployment Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Feature branches:** `feature/S1.2a-migration-pipeline` (PR A), `feature/S1.2b-dev-reset` (PR B)
- **Deploy:** the merge of PR B runs the one-time reset and the baseline migration on Supabase dev through `db-dev.yml`. Nothing deploys to prod. No Vercel or EAS change.
- **Owner steps:** owner setup 1 and 2 before PR A merges; the owner's yes on the quoted preview before PR B is opened; approving reviews on PR A and PR B.
- **Merge:** the owner approves each pull request on GitHub from the approver account; Claude merges after that review (Execution Manifest §3, §5.2). No direct push to `dev` or `main`.
- **Rollback:** before PR B merges, nothing has changed in any database. After the reset there is no rollback on dev by design (the owner chose to start clean); dev's September rows were test data. Reverting either PR through a new pull request removes the files; it does not restore dropped objects.

## 9. Observability

- The `db-dev.yml` job summaries are the record: preview report, generated SQL and SHA-256, reset result, migration dry run and apply, and the object list.
- The `dev-reset-preview` artifact keeps the exact generated SQL for 7 days; PR B keeps it in the repository for good.
- PR B's description records the owner's yes (date, time, words) and the SHA-256.

## 10. Repository Integration Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Components to extend:** `supabase/` (created empty in S1.1), `.github/workflows/ci.yml` (one new job), `tooling/` (new `db-checks/`, one new repo check), root `package.json` (script `test:db` only), root README layout line.
- **Expected integration behavior:** from now on every schema story adds exactly one new file under `supabase/migrations/` (pattern P-3); merging it into `dev` applies it to dev and lists the objects; releases apply to prod through `db-prod.yml`.
- **Data flow impact:** GitHub Actions on `dev` reads the dev catalog and, once, drops September's objects; later it applies migrations. No app code reads the database yet.
- **Dependencies to add:** none in npm. GitHub Action `supabase/setup-cli` pinned by commit; Supabase CLI 3.6.0; service image `postgres:17.6`.
- **Constraints (must NOT be altered):** `reference/september-2026/`; S1.1's `checks` job and its guarantees; the Supabase prod project; auth users and data; storage; extensions; Edge Functions; repository, environment and branch-protection settings (owner's).
- **DIP file:** `documentation/dips/DIP-S1.2.md`, saved verbatim as the first commit of PR A and not edited after approval. PR B does not change it.

**Pull request descriptions (plain GitHub markdown):**
- Before / After paragraphs; How; Evidence (local `pnpm run ci` and `pnpm run test:db` outputs, the negative test cases, CI run links; for PR B, the owner's yes and the SHA-256, and after merge the `db-dev.yml` run link and object list); Deviations from this DIP with reasons; Not tested (prod workflow, by design); ends with the attribution line required by the session.

**Stop points.** After opening PR A; after PR A's first `db-dev.yml` run (wait for the owner's yes on the quoted preview); after opening PR B. Never merge without the owner's approving review. Never dispatch `db-prod.yml`.

---

## Confidence Assessment

- **Confidence Score:** 82
- **Reasoning:** the ACs map onto CI runs and tests that can be proved locally against a real Postgres before anything touches dev, and every destructive step has three independent gates (owner's yes on the exact SQL, owner's review of PR B, SHA-256 match at run time) plus a one-time guard. The score is held down by owner setup that must happen before PR A merges, and by facts only the live dev catalog can confirm (drift from the September migrations, objects created by hand).
- **Top Risk Areas:** (1) Live dev differs from the September migrations; handled by generating from the live catalog and stopping on unknown dependencies. (2) Supabase CLI 3.x behaviour with the session pooler for `db push --remote`; checked only for flags, not against a live project; the dry run comes first. (3) GitHub environments and their branch limits are the owner's settings; a missing secret makes the first `db-dev.yml` run fail safely (red, nothing changed).
