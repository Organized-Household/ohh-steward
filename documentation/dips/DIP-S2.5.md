# DIP — S2.5 Access test suite in CI

| Field | Value |
|---|---|
| Story | S2.5 (Epic E2 Data model, access rules and history), Backlog Rev 2 |
| DIP ID | DIP-S2.5 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-12 |
| Readiness | L2 Validated — Execution Readiness Validator: PASS (Dec 12, 2026), confidence 80. Awaiting reviewer approval. No owner Blocking Questions. |
| Sources | BACKLOG.md S2.5 (and S2.4, S3.5, S8.1 for scope edges); PIB Rev 3 O3, M8, R4, §6.2 Visibility; PSDD Rev 3 FC-04, FC-33, E2; ATD Rev 2 §3.1, §3.4, NFR-1, TR-1, TR-9, DD-09; DVP Rev 2 §1.2, §2 row 10, §3.1, TC-2.5-1 to TC-2.5-4, VC-11; Execution Manifest Rev 2 §1.1, §1.2, §3, §5; RELEASE_MANIFEST Rev 1 (release PR dev → main); DIP-S2.1 D-6 (`db-tests` job); DIP-S2.3 D-4 (`is_minor`), D-8 (daily limit, `least()`); DIP-S2.4 (approved Dec 12, 07:00 UTC); branch `feature/S2.4-access-rules` at 4d8305a; the owner's ruleset "dev and main" (Dec 12, 2026) |

## Blocking Questions / Decisions Required

No question for the owner. The decisions below follow the Backlog ACs and the DVP; each is listed so the reviewer can change it before code is written. One finding (D-6) affects S3.5, not this story, and is raised so the reviewer can decide where it is fixed.

### D-1. The suite is a grid written out by hand (AC1; DVP row 10 item 1)
A new pgTAP file, `supabase/tests/database/s2_5_access_suite.test.sql`, holds a table of cells: case id, phase, who looks, whose budget, whether they may read it and whether they may add to it. Every expected value is typed out from PIB §6.2, never computed from the helpers, so the grid is an independent statement of the rules. For each cell the file runs two assertions as the real `authenticated` role: **read** (the budget row and its seeded transaction are both visible, or neither) and **write** (an insert of a transaction is accepted, or refused by a policy, a missing grant or S2.2's `person_required`). Any other outcome (one row visible but not the other, or an unexpected error) is reported as itself and fails. Each assertion's message names the case, the phase, the viewer and the budget, so a red CI run says which rule broke. A final count assertion stops a cell from dropping out unnoticed. S2.4's own file stays as it is; this file adds the combinations, not a second copy of S2.4's checks.

### D-2. Households, people and phases (AC1)
Three invented households, at most 5 people each:
- **k** (`Pacific/Kiritimati`, UTC+14): the owner, a second parent, a child whose 18th birthday is tomorrow there (email), a child whose 18th birthday is today there (no app access, never signed in), an other adult.
- **p** (`Pacific/Pago_Pago`, UTC−11): the owner, a child of 12 (no app access), a child whose 18th birthday is tomorrow there (username and PIN), a child whose 18th birthday is today there (username and PIN), a child of 19 (no app access).
- **d** (`America/Toronto`): an owner and a child of 9, with a row in every table; deleted during the test (D-6).

The grid runs in phases, each after a real change made through the same paths later screens will use: **on** (visibility on, nobody but the parents signed in); **off** (the owner turns visibility off through row level security); **signed-in** (visibility back on; the 18-today child with no app access signs in for the first time, which S2.1's trigger records from `auth.users.last_sign_in_at`); **p-before** and **p-after** (household p before and after each child's first sign-in); **cross** (viewers against another household's budgets); **d-before** (household d before deletion). 84 cells, 168 assertions.

### D-3. Ages and midnight in the household time zone (DVP row 10 item 2; TR-9)
Kiritimati and Pago Pago are 25 hours apart, so their dates always differ, and at every moment at least one of them differs from the UTC date (Kiritimati's from 10:00 UTC, Pago Pago's until 11:00 UTC). Birth dates are built from each household's own today by subtracting the years first and then adding the days, so a Feb 29 never moves a case across the boundary.
- **18th birthday (BD-1 to BD-4):** in each household, the child whose 18th birthday is today is 18 and the one whose birthday is tomorrow is not. A rule that used the UTC date would fail at least one of these four at any time of day. The grid then shows the effect: the parents keep editing until the first sign-in, and lose editing after it for the child who is 18 today, but not for the one who turns 18 tomorrow.
- **Midnight (MN-1, MN-2):** a child under 18 in each household has a daily limit of 10; 8 spent yesterday and 8 today (both their local dates) are each within it; 3 more dated tomorrow counts against today (DIP-S2.3 D-8's `least()`) and is saved as not approved. A limit rule that used the UTC date gets one of these wrong in Kiritimati from 10:00 UTC and in Pago Pago until 11:00 UTC, which covers every hour.

### D-4. AC2 runs on the `db-tests` job from S2.1; blocking is the owner's required check
`db-tests` (DIP-S2.1 D-6) already builds a fresh local Supabase stack from the migrations on every pull request into `dev` and `main` and runs every file in `supabase/tests/database/` with `supabase test db`; a failing assertion fails the job and the pull request shows a red check. S2.5 adds its file to that folder and changes nothing in how the job runs tests. A red check stops a merge only when the check is required: the owner's ruleset "dev and main" (created Dec 12, 2026) requires a status check, and the reviewer has asked the owner to name `checks`, `db-scripts` and `db-tests`. That setting is the owner's (Execution Manifest §5.3), so this story lists it under owner steps and a repository test cannot check it.

### D-5. AC3: the release pull request shows the suite's result for its commit (M8, VC-11)
The release in RELEASE_MANIFEST Rev 1 is a pull request from `dev` into `main`. `ci.yml` runs on pull requests into `main`, so `db-tests` runs on the release commit and its result is shown on the pull request; the ruleset requires it on `main` too (D-4). To make the result readable without opening the log, `db-tests` gets one more step after the pgTAP run that writes a short job summary: the commit SHA, each test file with its assertion count and "all passed" (taken from `supabase test db`'s own output, which the step saves with `tee`). No other workflow change.

### D-6. A deleted household, and a finding for S3.5 (AC1)
FC-04 lists "deleted household". S3.5 builds household deletion (service role); the access rule to prove here is that its former members, whose Auth users still exist, then read nothing, a later sign-in brings nothing back, and other households are untouched. The test removes household d as the service role, the rows that point at others first, then the household itself.
**Finding (not fixed here):** a single `delete from public.households` as the service role is refused today when the household has transactions or plan lines, for two reasons: (1) deleting its people sets `transactions.created_by`/`updated_by` to null through their `ON DELETE SET NULL` keys, and S2.3's `set_transaction_people()` then raises `person_required` because the service role has no person; (2) `budget_lines` → `categories` (and other `NO ACTION` keys) can be checked before the cascade has removed the referencing rows. Both were found on the build machine while writing this DIP. Fixing either changes S2.2's or S2.3's frozen design, which is outside S2.5's ACs (Standing Rule). The reviewer decides where it goes; the natural place is S3.5's DIP, which can delete in order inside its function (as this test does) or change those keys. Nothing in S3.5 is built here.

### D-7. AC4: invented people only, and never prod
- **Fresh database guard:** the file's first statement stops the whole file with an error if `public.households` holds any row, so it cannot run against dev, prod or any shared database; CI reports that as a failure.
- **Everything rolls back:** the file is one transaction ending in `rollback`.
- **Invented data:** names are made up; auth users use `@example.invalid` addresses.
- **Repository test** (`tooling/repo-checks/access-suite.test.ts`, run by the `checks` job): the `db-tests` job uses no `secrets.` and no `environment:`, starts a local stack (`supabase start`) and runs `supabase test db` without `--db-url` or `--linked`; every e-mail address in `supabase/tests/` ends in `@example.invalid`.

### D-8. Coverage table (DVP row 10 item 4; DVP "Access rules" coverage)
`supabase/tests/README.md` gets a table with one row per FC-04 combination and the case ids that prove it. The repository test of D-7 also reads that table and the suite file and fails if a case id appears in one but not the other.

### D-9. Not built here
Screen tests (each screen story); `household_is_active()` and the view-only gate (S8.1); audit history and its tests (S2.6); household deletion itself (S3.5, D-6); any change to S2.1–S2.4's tables, functions, policies or test files; any change to the ruleset (owner's).

### D-10. When the pull request opens and merges
The branch starts from `feature/S2.4-access-rules`. The pull request opens into `dev` after the S2.4 pull request has merged and merges after the owner's approving review. No migration, so no timestamp to take.

## 1. Overview

**Business intent.** Prove, on every change, that each person sees and changes exactly what PIB §6.2 says, so no later story can quietly break it (Backlog S2.5; PIB O3, M8).

**What this story delivers.**
- One pgTAP file with the grid of D-1 and D-2, the age and midnight cases of D-3, the deleted household of D-6 and the guard of D-7 (193 assertions).
- One job-summary step in `db-tests` (D-5).
- A coverage table in `supabase/tests/README.md` (D-8) and a repository test (D-7, D-8).

**Out of this story:** see D-9.

**Trust boundary.** The suite plays the untrusted side: every check runs as `authenticated` or `anon` with an identity set only through `request.jwt.claims`, as Supabase Auth does. No new input reaches the app.

## 2. Technical Specification

**Versions.** No package or tool version changes. Supabase CLI 3.6.0 through the S1.2/S2.1 pin; pgTAP as enabled by `supabase test db`; Vitest 5.1.2 already in the repository.

**Test file.** `supabase/tests/database/s2_5_access_suite.test.sql`, invented names only, one transaction ending in `rollback`:
1. The guard of D-7, then `select plan(193)`.
2. Helpers in `pg_temp` (gone at the end of the session): `id`, `today(household)`, `born(household, years, days)` (D-3), `make_household`, `add_person`, `target_budget`, `sign_in_as` (links an invented auth user and sets `request.jwt.claims`), `sign_out`, `first_sign_in` (updates `auth.users.last_sign_in_at`), `count_as`, `reads`, `writes`, `grid(phase, rows)` and `check_phase(phase)` (D-1), `spend` (D-3), `delete_household_as_service` (D-6), `count_as_user`, `all_rows_sql`. Any SQL text a helper runs is built with `format()` and `%L` from values the file itself created (obligation 1).
3. Setup of D-2, one account and one seeded transaction in every budget, and a row in every table for household d.
4. Setup checks (15 budgets; the two households are on different dates; nobody signed in yet), BD-1 to BD-4, the grid's cell count, then the phases in order with their changes: visibility off and on through the owner's own update, first sign-ins, the signed-out checks (AN-1), MN-1 and MN-2, household d's deletion and DH-2's checks. `finish()`.

**Grid (D-1, D-2).** Expected values, written in the file as rows `case viewer target read write`:
- **on:** each parent reads and writes their own budget and the household budget, reads the other parent's but cannot write it, reads and writes both children's; the other adult reads and writes only their own; the parents cannot read the other adult's; the child under 18 reads and writes only their own (not the 18-today child's, the household's, the parents' or the other adult's).
- **off:** the parents no longer read each other's budgets; everything else as on.
- **signed-in:** the parents read but no longer write the budget of the child who is 18 today; that child reads and writes their own and nothing else; the parents still write the under-18 child's.
- **p-before / p-after:** the owner writes in every child's budget before their first sign-in; after it, still in the 12-year-old's (no app access, under 18) and the one turning 18 tomorrow, not in the one who turned 18 today or the 19-year-old; each child reads and writes only their own.
- **cross:** 13 cells across the three households, all no.
- **d-before:** household d's owner and child as usual.

**Workflow.** `.github/workflows/ci.yml`, job `db-tests`: the `supabase test db` step becomes `supabase test db 2>&1 | tee "$RUNNER_TEMP/pgtap.txt"` with `set -o pipefail`, and a new step after it (`if: always()`) appends to `$GITHUB_STEP_SUMMARY`: the heading "Access suite", `$GITHUB_SHA`, the lines of the saved output that end in `ok` per file, and its `Result:` line. No other change to the job; no secret, no environment, no new action.

**Repository test.** `tooling/repo-checks/access-suite.test.ts` with the checks of D-7 and D-8, written in the style of `db-workflows.test.ts` (plain file reads and regular expressions, no new dependency).

**Coverage table.** `supabase/tests/README.md`, a section "Access suite coverage (S2.5)": columns "FC-04 combination", "Case ids", "What is checked".

**Generated types.** No schema change; the `db-tests` types check must show no difference.

## 3. Implementation Instructions

1. **Standing Rule:** Implement only what is necessary to satisfy the Acceptance Criteria. Any implementation that goes beyond the ACs is out of scope for this story. If additional work appears needed beyond the ACs, surface it as a Blocking Question — do not silently expand scope. Do NOT add, remove, or modify any authorization rules, security constraints, or business logic that is not present in the original source code and not explicitly required by the Acceptance Criteria. Preserve existing behavior exactly. Any perceived gap or improvement must be raised as a Blocking Question — do not silently implement it. This rule governs security *policy*, not secure *implementation*: the Secure Coding Baseline below always applies and is never out of scope.

2. **Standing Rule scope clarification:** the Standing Rule forbids changing **security policy** - who may do what, which roles exist, which endpoints are protected, what an authorization check decides. It does **not** forbid, and never overrides, the **Secure Coding Baseline**: writing the authorized behavior safely. Parameterizing a query, validating input at a trust boundary, encoding output, keeping a secret out of source, and keeping sensitive data out of logs are *implementation obligations*, not scope additions. **If satisfying an Acceptance Criterion appears to require weakening the Secure Coding Baseline, that is a Blocking Question - never resolve it by writing the insecure version.**


3. **Do NOT implement:**
   - Any change to a table, column, type, trigger, function, policy or grant; any new migration; editing an earlier migration, `reference/september-2026/`, or S1.2's scripts and the `db-dev` workflow.
   - Any change to the S2.1–S2.4 test files, or to `ci.yml` beyond D-5's step and `tee`.
   - Household deletion, `household_is_active()`, audit history or screen tests (D-9); a fix for D-6's finding.
   - A skipped, optional, `todo` or conditional assertion; anything that lets the file pass with fewer than 193 assertions.
   - Any connection to a hosted database from the suite or the job (`--db-url`, `--linked`, a secret or an environment); SQL run by hand or through a connector on any hosted project; any merge into `main`.
   - Real people or family data.

4. **Pre-checks.** This DIP approved; the S2.4 branch's local checks green (DIP-S2.4 step 8). If the S2.4 pull request has merged, branch from `origin/dev`; if not, branch from `feature/S2.4-access-rules` and bring the branch up to date with `origin/dev` by a merge once it merges (no history rewrite).
5. Branch `feature/S2.5-access-suite`. First commit: this DIP saved verbatim to `documentation/dips/DIP-S2.5.md` ("S2.5: Add DIP").
6. Tests first ("S2.5: Access suite"): the pgTAP file of §2, the coverage table and the repository test. Nothing in the schema changes, so the suite passes at once; the negative runs of step 8 show it can fail.
7. Workflow ("S2.5: Access suite result in the job summary"): D-5's change to `db-tests`.
8. Local runs before pushing, on the build machine's Postgres 16 with the S2.1–S2.4 stand-in for Supabase (not committed): apply the four migrations with `psql -v ON_ERROR_STOP=1`; run all five test files with the stand-in for the pgTAP functions; `pnpm run ci` (which runs the new repository test) and `pnpm run test:db`. Negative runs, each reverted before commit, outcomes recorded for the pull request: (a) `can_view_budget` ignoring `parent_visibility`; (b) `is_minor` on the UTC date; (c) `set_transaction_approval` on the UTC date; (d) `parent_can_edit_child` true only for children under 18; (e) parents allowed to see other adults' budgets; (f) the guard run with one household row present; (g) a case id removed from the README table. Checked on the build machine while writing this DIP (at 14:47 UTC): (a) 2, (b) 3, (c) 1, (d) 4, (e) 4 failures; (f) the file stops at the guard with its message and writes nothing; (g) is run at build time, since the repository test does not exist yet.
9. Push. Confirm every job is green, the job summary shows the five files and `Result: PASS`, and the types check shows no difference.
10. Send the review report (diff without generated files, the AC mapping, test results) to the reviewer, and open the pull request into `dev` once the S2.4 pull request has merged (D-10). **Stop.**
11. After the owner's approving review and with the required checks green, merge with a merge commit. No migration, so the `db-dev` run on the merge commit has nothing to apply; confirm it ran and changed nothing. Report the result.

## 4. Code Requirements

**Business logic:** none added. The suite states PIB §6.2 as expected values and checks the S2.1–S2.4 rules against them.

**Data transformations:** none.

**Validation rules:** the grid's expected values are authoritative for this story; where the grid and a helper disagree, the test fails and the reviewer decides which is wrong (Standing Rule).

**Error handling:** an assertion that fails reports its case id, phase, viewer and budget, and what was seen; the guard of D-7 stops the file with a plain message before any data is written.

**Edge cases:** a child turning 18 today and tomorrow in two zones whose dates always differ; the first sign-in of a child with no app access, by email and by username and PIN; a 19-year-old who never signed in; visibility off and back on; spending yesterday, today and a future date against one daily limit; a deleted household whose Auth users remain and sign in again; `anon`; a signed-in user with no person.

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

- **Obligation 1 (Injection):** no product SQL. Helpers that run statements as another role build them with `format()` and `%L`/`%I` from ids and names the file itself created; no input comes from outside the file.
- **Obligation 2 (Input validation):** no new input.
- **Obligation 3 (Output encoding):** the job summary prints `supabase test db`'s own lines and `$GITHUB_SHA`; nothing user-supplied.
- **Obligation 4 (Secrets):** none. The job keeps using the local stack's fixed development login, which is not a secret; the repository test checks that `db-tests` references no `secrets.` and no `environment:`.
- **Obligation 5 (Logs):** assertion messages carry case ids and invented short names, never personal data.
- **Obligation 6 (Authorization, fail closed):** the suite checks that every combination not listed as allowed is refused, and treats any unexpected outcome as a failure, not a pass.
- **Obligation 7 (Least privilege):** every check runs as `authenticated` or `anon`; only setup and the deletion of D-6 run as `postgres` or `service_role`; the job's permissions stay as S2.1 set them.
- **Obligation 10 (Errors):** no change.
- **Obligation 11 (Dependencies):** none added.
- **Obligation 12 (Concurrency):** the file is one transaction ending in `rollback`; S2.1's race test is unchanged.
- Obligations 8 and 9: no cryptography or payload parsing in this story.

## 5. API Contract

No HTTP route and no database change. The contract this story fixes is the grid: from this story on, any change that alters who reads or writes which budget turns `db-tests` red until the grid row is changed in a reviewed pull request that says why. Generated TypeScript types do not change.

## 6. Acceptance Criteria

From Backlog S2.5, each mapped to its DVP test case. All tests use invented names. The suite below was run on the build machine while writing this DIP: 193 checks, all passing.

1. **AC1 (TC-2.5-1, pgTAP).** The grid of D-1 and D-2 (84 cells, 168 assertions) plus the cases of D-3 and D-6, mapped in the README table:
   - parent and parent, visibility on and off (PP-1 to PP-3);
   - parent and the household budget (HB-1, HB-2);
   - parent and child under 18 and 18 or over (PC-1 to PC-4), with ages at the boundary in the household time zone (BD-1 to BD-4);
   - a child with no app access before 18, after 18 and after first sign-in (NA-1 to NA-4);
   - other adult (OA-1, OA-2);
   - child and child (CC-1, CC-2); child and household budget (CH-1, CH-2); child and parent (CP-1, CP-2);
   - a second household (SH-1) and a third in another zone;
   - a deleted household (DH-1, DH-2);
   - no session and no person (AN-1); midnight and the daily limit (MN-1, MN-2).
2. **AC2 (TC-2.5-2, pgTAP, negative).** `db-tests` builds a fresh local stack from the migrations and runs the suite on every pull request into `dev`; negative runs (a) to (e) of step 8 each fail the file, and so fail the job; the pull request shows the red check. Blocking a merge on it is the owner's required check (D-4).
3. **AC3 (TC-2.5-3, pgTAP).** On the release pull request from `dev` into `main`, `db-tests` runs on the release commit and its summary shows the commit SHA, each file "ok" and `Result: PASS` (D-5).
4. **AC4 (TC-2.5-4, pgTAP and Vitest, negative).** The guard of D-7 stops the file on any database that holds a household; negative run (f) shows it; the file rolls back; the repository test fails if `db-tests` gains a secret, an environment, `--db-url` or `--linked`, or if a test file holds an e-mail address outside `@example.invalid`.
5. **Coverage table (DVP row 10 item 4).** The repository test fails if a case id is in the suite and not in the README table, or the other way round; negative run (g) shows it.

## 7. Non-Functional Requirements

- **Performance:** the file runs in well under a minute on the local stack; `db-tests` keeps its 20-minute limit.
- **Reliability:** results do not depend on the hour. The file is one transaction, and Postgres fixes `now()` for a whole transaction, so the suite's helpers, S2.3's `is_minor()` and S2.3's daily-limit trigger all see the same instant and the same local dates, even if the run crosses a household's midnight.
- **Time zones (TR-9):** D-3.
- **Maintainability:** one grid row per cell with its case id; the README table names what each case proves.
- **Data:** invented names only; everything rolls back.

### Security

- **ASVS Level 2 chapters in scope:** V1 Architecture (V1.14 build pipeline checks), V4 Access control (V4.1, V4.2 verified by test), V14 Configuration (V14.1 build and deploy pipeline without secrets).
- **Trust boundaries crossed:** none new; the suite exercises client roles → `public` tables on a throwaway local database.
- **Sensitive data handled:** none; invented values only.
- **Weaknesses this story must not introduce:** CWE-1068 / CWE-1164 tests that pass without checking (each assertion compares to a literal); CWE-798 a credential in the workflow; CWE-284 a rule regression passing unnoticed.

## 8. Deployment Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Feature branch:** `feature/S2.5-access-suite`
- **Deploy:** nothing deploys; merging into `dev` runs `db-dev`, which finds no new migration.
- **Owner steps:** name `checks`, `db-scripts` and `db-tests` as required checks in the ruleset "dev and main" (D-4); approving review on GitHub.
- **Merge:** the owner approves on GitHub from the approver account; Claude merges after that review with the required checks green (Execution Manifest §3, §5.2). No direct push to `dev` or `main`.
- **Rollback:** revert the merge in a new pull request.

## 9. Observability

- The `db-tests` job log and its summary are the record for TC-2.5-1 to TC-2.5-4 and, on the release pull request, for VC-11.
- A failing cell names its case id; the README table says which rule that case proves.

## 10. Repository Integration Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Components to extend:** `supabase/tests/database/` (one new file), `supabase/tests/README.md` (new), `tooling/repo-checks/` (one new test), `.github/workflows/ci.yml` (`db-tests` only, D-5).
- **Expected integration behavior:** every later story that touches access runs against this grid; a story that changes a rule on purpose changes the grid row and the README in the same pull request and says why. S2.6 adds audit-history tests of its own; S3.5 builds household deletion and owns D-6's finding; S8.1 adds the view-only gate and its tests.
- **Data flow impact:** none.
- **Dependencies to add:** none.
- **Constraints (must NOT be altered):** migrations; the S2.1–S2.4 test files; `reference/september-2026/`; S1.1's `checks` job; S1.2's scripts and `db-dev`; hosted Supabase, Vercel and GitHub settings (owner's).
- **DIP file:** `documentation/dips/DIP-S2.5.md`, saved verbatim as the first commit and not edited after approval.

**Pull request description (plain GitHub markdown):** Before / After paragraphs; How; Evidence (local runs from step 8, the `db-tests` job link and its summary, the negative runs); the D-6 finding for S3.5; Deviations from this DIP with reasons; Not tested (pgTAP and Supabase Auth first run for real in CI; screens; the ruleset's required checks, which are the owner's); ends with the attribution line required by the session.

**Stop points.** After opening the pull request; never merge without the owner's approving review; never merge before the S2.4 pull request has merged; never merge into `main`.

---

## Confidence Assessment

- **Confidence Score:** 80
- **Reasoning:** every AC maps onto a check that already ran on the build machine (193 assertions), and five broken versions of the rules were each caught, including both UTC mistakes at the hour they were tried. The grid is written out by hand, so it tests the rules rather than repeating the helpers. Held down by: AC2's blocking depends on the owner's required-check setting (D-4); the deleted-household case tests an ordered deletion, not S3.5's future function (D-6); and the local stand-in is not Supabase, so CI is the first real pgTAP run.
- **Top Risk Areas:** (1) Supabase's real `auth.users` or pgTAP behaving differently from the stand-in: shows as a red `db-tests` job, never a false pass, because each assertion compares to a literal and the cell count is checked. (2) The required-check setting not being changed: the check still turns red, but a merge would not be blocked by GitHub; the reviewer and owner hold that. (3) D-6's finding being lost: it is in this DIP, the pull request and the working notes, for S3.5's DIP.
