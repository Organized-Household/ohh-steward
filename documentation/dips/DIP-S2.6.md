# DIP — S2.6 Audit history

| Field | Value |
|---|---|
| Story | S2.6 (Epic E2 Data model, access rules and history), Backlog Rev 2 |
| DIP ID | DIP-S2.6 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-12 |
| Readiness | L2 Validated — Execution Readiness Validator: PASS (Dec 12, 2026), confidence 82. Awaiting reviewer approval. No owner Blocking Questions. |
| Sources | BACKLOG.md S2.6 (and S3.2, S3.4, S3.5, S5.5, S7.5 for scope edges); PIB Rev 3 O3, O9, §6.1 Audit trail and Retention; PSDD Rev 3 FC-32, E2; ATD Rev 2 §3.1 (`audit_events`), §3.4, §3.7, §3.8; DVP Rev 2 §2 row 11, TC-2.6-1 to TC-2.6-4; Execution Manifest Rev 2 §1.1, §1.2, §3, §5; DIP-S2.1 to DIP-S2.5 (merged into `dev`, last at 0b1aef3) |

## Blocking Questions / Decisions Required

No question for the owner. The decisions below follow the Backlog ACs; each is listed so the reviewer can change it before code is written. Two are deviations from the ATD's wording (D-2, D-4) and one picks between two readings of who may read history (D-8).

### D-1. What is recorded: six kinds (AC1; ATD §3.7)
A new enum `audit_kind`: `visibility_changed`, `owner_changed`, `role_changed`, `person_status_changed` (removal, archive and restore, including `deleted_at`), `child_budget_edit`, `request_decided`. ATD §3.7 also lists PIN resets, "route writes it"; no PIN-reset route exists yet, so the story that builds it adds its kind (`alter type ... add value`) and writes the row. Not built here.

### D-2. A `budget_id` column beside the ATD's columns (AC3; deviation from ATD §3.1's column list)
AC3 needs to know which budget a row is about. `budget_id` is set for `child_budget_edit` and `request_decided` and empty for the household-level kinds; a check constraint holds that rule. The ATD's other columns are kept as named.

### D-3. No foreign key on `budget_id`, `actor_person_id` or `row_id`
History must outlive the rows it describes: a foreign key would either block deleting a transaction or a person (S3.4) or, with `on delete set null` or `cascade`, change or remove history, which AC2 forbids. Only `household_id` has a foreign key, `on delete cascade`, for AC4.

### D-4. Append-only by trigger; the only delete allowed is the household's cascade (AC2, AC4; deviation from ATD §3.7's `app.deleting_household` setting)
A `before update or delete` row trigger raises `audit_append_only` (SQLSTATE P0001), except a delete whose household row no longer exists, which only happens inside the `on delete cascade` from `households` (checked on the build machine: inside the cascade the household row is already gone). A `before truncate` trigger raises the same. This needs no session setting, so nothing a session can set opens history, and S3.5's `delete_household()` needs no flag. Clients also have no insert, update or delete privilege and no write policy, so they are refused with 42501 before the trigger.

### D-5. "Parent edits in a child's budget" means the signed-in parent changing a child's personal budget (AC1; ATD §3.7)
Recorded: insert, update and delete on `transactions`, `balance_records` and `budget_lines` (budget found through `periods`) when the signed-in person is a parent of the household, the budget is a personal budget owned by a child, and the parent is not its owner. Not recorded, because not listed: a child's own edits, edits in the household budget or a parent's own budget, other adults, writes with nobody signed in (setup, jobs), and other tables (daily limits, allowance schedules, categories, periods).

### D-6. Recorded columns are listed, never transaction text (Backlog S2.6 §7)
`before` and `after` hold named columns only. Transactions: account, category, direction, amount, date, time, source, approval status, purchase request, `deleted_at`; never `description` or `store`. Balance records: kind, name, opening balance, target, target date, main spending, `archived_at`, `deleted_at`. Budget lines: period, category, planned amount. Households: the changed setting only. People: `role`, or `status` and `deleted_at`. Purchase requests: `status`, `decided_by`, `decided_at`.

### D-7. Who is the signed-in person, or empty
`actor_person_id` is `private.current_person_id(household)` (S2.4). With nobody signed in (service role, jobs), it is empty; the row is still written for the household-level kinds and request decisions.

### D-8. Who reads history: the household's parents, and rows about a budget only if they can see it (AC3; ATD §3.7; DVP row 11 item 3)
AC3 alone would let a child read rows about their own budget; ATD §3.7 and DVP row 11 say "parents-only". The narrower reading meets all three: a reader must be a parent of the household, and a row with a `budget_id` also needs `private.can_view_budget()` (S2.4). So children, other adults, other households, `anon` and a caller with no person see nothing. If the reviewer prefers children to see parent edits in their own budget, the policy's first condition is dropped for rows with a `budget_id` (negative run (c) shows that version).

### D-9. Request decisions are pending → approved and pending → declined
A child's cancel is not a decision and writes no row.

### D-10. An update that changes no recorded column writes no row
For example, setting visibility to the value it already has, renaming the household, changing a display name, or changing only a transaction's description.

### D-11. Not built here
A history screen (extra 2, E11); a PIN-reset kind (D-1); the 7-year purge of PIB §6.1 Retention (a later job); S3.5's `delete_household()`; any change to S2.1–S2.5's tables, rules or tests. For S3.4's DIP: whether a deleted person's history rows stay until the household goes (PIB C10) is a decision for that story.

## 1. Overview

**Business intent.** Record every sensitive change in the database itself, append-only, so the owner can answer "who changed this?" and the history viewer extra has data from day one (Backlog S2.6; PIB O3, O9, §6.1).

**What this story delivers.**
- One migration: `audit_kind`, `audit_events`, its guards, the recording triggers on five tables, and its read policy.
- One pgTAP file (99 assertions).
- Generated types updated from CI's local stack.

**Out of this story:** see D-11.

**Trust boundary.** History is written only by triggers running as their owner (`security definer`, empty `search_path`); clients can read through one policy and cannot write.

## 2. Technical Specification

**Versions.** No package or tool version changes.

**Migration** `supabase/migrations/20261212073000_audit_history.sql`, one transaction, forward-only:
1. `create type public.audit_kind` (D-1).
2. `create table public.audit_events`: `id uuid primary key default gen_random_uuid()`, `household_id uuid not null references public.households on delete cascade`, `budget_id uuid`, `actor_person_id uuid`, `kind audit_kind not null`, `table_name text not null` (check: one of `households`, `people`, `purchase_requests`, `transactions`, `balance_records`, `budget_lines`), `row_id uuid not null`, `before jsonb`, `after jsonb`, `created_at timestamptz not null default now()`; checks: `before` or `after` is not null; `budget_id` is set exactly for `child_budget_edit` and `request_decided` (D-2, D-3). Indexes on `(household_id, created_at)` and on `budget_id` where not null. A table comment.
3. Guards (D-4): `private.guard_audit_events()` (`before update or delete`, row) and `private.refuse_audit_truncate()` (`before truncate`, statement).
4. `private.write_audit_event(household, budget, actor, kind, table, row_id, before, after)`: skips when `before` equals `after` (D-10) or the household no longer exists; otherwise inserts.
5. `private.audit_household_change()`: `after update of parent_visibility, owner_person_id on households`.
6. `private.audit_person_change()`: `after update of role, status, deleted_at on people`.
7. `private.audit_request_decision()`: `after update of status on purchase_requests`, `when (old.status = 'pending' and new.status in ('approved', 'declined'))` (D-9).
8. `private.parent_editing_child_budget(budget)` returns the signed-in parent's person id when D-5 applies, else null; `private.audit_record(table, row)` picks the columns of D-6; `private.audit_child_budget_edit()`: `after insert or update or delete` row triggers on `transactions`, `balance_records`, `budget_lines`.
9. Every new function: `revoke all ... from public, anon, authenticated`. Trigger functions and the two helpers that read other tables are `security definer` with `set search_path = ''`; every name in them is schema-qualified.
10. Access (D-8): row level security on; `revoke all on audit_events from anon, authenticated`; `grant select` to both (the S2.4 pattern); one policy `audit_events_read for select to authenticated`.

The migration was written and applied on the build machine (saved in the working notes as `s26-prototype-migration.sql`); the build commits it as checked.

**Test file** `supabase/tests/database/s2_6_audit_history.test.sql`, invented names only, one transaction ending in `rollback`, `select plan(99)`. Helpers in `pg_temp` in the S2.4 style (`make_household`, `add_person`, `budget`, `household_budget`, `add_account`, `sign_in_as`, `sign_out`, `count_as`, `try_as`, `try_role`), plus `run_signed_in` (writes whose client path is a later story's function, run as the test owner with a person signed in) and `next_event(row)`. All rows in one transaction share `created_at`, so `next_event` takes the rows about a row id not taken before, by id, and counts them. Any SQL a helper runs is built with `format()` and `%L`.

**Generated types.** `audit_events` and `audit_kind` change `packages/shared/src/database.types.ts`; the first `db-tests` run shows the difference, and the build commits CI's output, as in S2.1–S2.3.

## 3. Implementation Instructions

1. **Standing Rule:** Implement only what is necessary to satisfy the Acceptance Criteria. Any implementation that goes beyond the ACs is out of scope for this story. If additional work appears needed beyond the ACs, surface it as a Blocking Question — do not silently expand scope. Do NOT add, remove, or modify any authorization rules, security constraints, or business logic that is not present in the original source code and not explicitly required by the Acceptance Criteria. Preserve existing behavior exactly. Any perceived gap or improvement must be raised as a Blocking Question — do not silently implement it. This rule governs security *policy*, not secure *implementation*: the Secure Coding Baseline below always applies and is never out of scope.

2. **Standing Rule scope clarification:** the Standing Rule forbids changing **security policy** - who may do what, which roles exist, which endpoints are protected, what an authorization check decides. It does **not** forbid, and never overrides, the **Secure Coding Baseline**: writing the authorized behavior safely. Parameterizing a query, validating input at a trust boundary, encoding output, keeping a secret out of source, and keeping sensitive data out of logs are *implementation obligations*, not scope additions. **If satisfying an Acceptance Criterion appears to require weakening the Secure Coding Baseline, that is a Blocking Question - never resolve it by writing the insecure version.**


3. **Do NOT implement:**
   - A history screen, a PIN-reset kind, the 7-year purge, `delete_household()` (D-11).
   - Recording transaction text (`description`, `store`) anywhere in history (D-6).
   - Any change to S2.1–S2.4's tables, columns, functions, triggers, policies or grants; editing an earlier migration, `reference/september-2026/`, S1.2's scripts or the `db-dev` workflow; any change to the S2.1–S2.5 test files or to `ci.yml`.
   - A write policy or write grant on `audit_events`; a session setting that opens it.
   - A skipped, optional, `todo` or conditional assertion.
   - SQL run by hand or through a connector on any hosted project; any merge into `main`; real people or family data.

4. **Pre-checks.** This DIP approved; no other pull request open (one at a time); `origin/dev` at or after 0b1aef3.
5. Branch `feature/S2.6-audit-history` from `origin/dev`. First commit: this DIP saved verbatim to `documentation/dips/DIP-S2.6.md` ("S2.6: Add DIP").
6. Tests first ("S2.6: Audit history tests"): the pgTAP file of §2. It fails until the migration exists.
7. Migration ("S2.6: Audit history table, guards and triggers"): §2's migration.
8. Local runs before pushing, on the build machine's Postgres 16 with the Supabase stand-in (not committed): apply all six migrations with `psql -v ON_ERROR_STOP=1`; run all six test files; `pnpm run ci`. Negative runs, each reverted before commit, outcomes recorded for the pull request: (a) guard triggers dropped; (b) the whole row recorded, text included; (c) children read rows about their own budget; (d) other adults read household rows; (e) the guard refusing the household's cascade too; (f) a child's own edits recorded; (g) a cancel recorded; (h) updates that change nothing recorded. Checked on the build machine while writing this DIP (16:58 UTC): (a) 10, (b) 9, (c) 1, (d) 1, (e) 2, (f) 6, (g) 6, (h) 8 failures; the unchanged files S2.1 73/73, S2.2 83/83, S2.3 96/96, S2.4 121/121, S2.5 193/193 still pass with the migration.
9. Push and open the pull request into `dev`. The first `db-tests` run fails only on the generated types; commit CI's output ("S2.6: Generated database types from CI's local stack") and push. Confirm every required check is green.
10. Send the review report (diff without generated files, the AC mapping, test results) to the reviewer. **Stop.**
11. After the owner's approving review on the head commit and with the required checks green, merge with a merge commit. Confirm the `db-dev` run on the merge commit applied `20261212073000_audit_history.sql` and only it. Report the result.

## 4. Code Requirements

**Business logic:** D-1, D-5, D-9, D-10. A row is written in the same transaction as the change, so a change that rolls back leaves no history.

**Data transformations:** `before` and `after` are JSON objects of the recorded columns (D-6); an insert has no `before`, a delete no `after`.

**Validation rules:** the table's checks (D-2): a known `table_name`; `before` or `after` present; `budget_id` exactly for the two budget kinds.

**Error handling:** an update, delete or truncate of history raises `audit_append_only` (P0001) with no row data in the message; clients get 42501 from their missing privileges.

**Edge cases:** the same value set twice; a change made with nobody signed in; a child's own edit; a parent's own budget and the household budget; a hard delete; a soft delete; a cancelled request; deleting a household that has history; the history of another household.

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

- **Obligation 1 (Injection):** the migration is one-time DDL with no user input; trigger functions take values only from `old` and `new`; test helpers build statements with `format()` and `%L` from ids the file created.
- **Obligation 2 (Input validation):** no new client input; the table's checks bound what a trigger can write.
- **Obligation 3 (Output encoding):** no output path in this story.
- **Obligation 4 (Secrets):** none.
- **Obligation 5 (Logs):** history holds ids, amounts, dates and statuses, never transaction text (D-6); error messages carry no row data.
- **Obligation 6 (Authorization, fail closed):** one select policy; no write policy; the guard raises on anything but the household's cascade; a reader who is not a parent of the household, or cannot see the budget, gets no rows.
- **Obligation 7 (Least privilege):** clients get `select` only; every new function is revoked from `public`, `anon` and `authenticated`; definer functions run with an empty `search_path` and schema-qualified names.
- **Obligation 10 (Errors):** `audit_append_only` only.
- **Obligation 11 (Dependencies):** none added.
- **Obligation 12 (Concurrency):** each row is written inside the transaction of its change; no check-then-act across transactions.
- Obligations 8 and 9: no cryptography or payload parsing in this story.

## 5. API Contract

No HTTP route. Through Supabase's data API, clients may read `public.audit_events` (columns of §2) under D-8's policy and may not write it. Generated TypeScript types gain the `audit_events` table and the `audit_kind` enum.

## 6. Acceptance Criteria

From Backlog S2.6, each mapped to its DVP test case. All tests use invented names. The file below was run on the build machine while writing this DIP: 99 checks, all passing.

1. **AC1 (TC-2.6-1, pgTAP).** For each listed change, exactly one row with who, what (`kind`, `table_name`, `row_id`), when, old and new value, and the household: visibility off by the owner; owner handed over and back (empty who with nobody signed in); role changed and back; removal and restore; a parent's insert, update and soft delete of a child's transaction (no `description` or `store` in the row); a balance record insert and update; a budget line insert and delete; a request approved and one declined. No row for: the same value again, renaming the household, a display name, a description-only update, a hard delete with nobody signed in, the child's own expense, a parent's own budget, the household budget, a cancel.
2. **AC2 (TC-2.6-2, pgTAP, negative).** Update, delete and truncate as the database owner, and update and delete as `service_role`, raise `audit_append_only`; a signed-in owner's insert, update and delete and `anon`'s insert get 42501; the household's history is unchanged afterwards.
3. **AC3 (TC-2.6-3, pgTAP).** Both parents see all of the household's rows and the rows about the child's budget; the child, a sibling, an other adult, another household's parent, `anon` and a signed-in caller with no person see none (D-8).
4. **AC4 (TC-2.6-4, pgTAP).** A third household with two history rows is deleted by `service_role` (ordered as in DIP-S2.5 D-6); its history is gone and household 1's is untouched.
5. **Security (negative).** Row level security on; exactly one policy, select to `authenticated`; no write privilege for `anon` or `authenticated`; none of the new functions executable by them; each new definer function has an empty `search_path`.

## 7. Non-Functional Requirements

- **Performance:** one small insert per recorded change; the triggers on `transactions` return at once when the budget is not a child's or nobody is signed in. Indexes serve the household's history by date and a budget's history.
- **Reliability:** history is written in the change's own transaction (all or nothing).
- **Retention:** rows go with their household (AC4); the 7-year purge is later (D-11).
- **Data:** invented names only; everything in the test rolls back.

### Security

- **ASVS Level 2 chapters in scope:** V4 Access control (V4.1, V4.2), V7 Error handling and logging (V7.1 no sensitive data, V7.3 log protection), V8 Data protection (V8.3 sensitive private data).
- **Trust boundaries crossed:** client roles → `public.audit_events` (read only).
- **Sensitive data handled:** money amounts and dates in children's budgets; no transaction text.
- **Weaknesses this story must not introduce:** CWE-117 / CWE-779 history that can be changed or erased; CWE-532 transaction text in history; CWE-284 a reader seeing another budget's or household's history; CWE-427 an unqualified name in a definer function.

## 8. Deployment Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Feature branch:** `feature/S2.6-audit-history`
- **Deploy:** merging into `dev` runs `db-dev`, which applies the new migration to Supabase dev through `supabase db push` after its dry run. Nothing reaches production.
- **Owner steps:** approving review on GitHub.
- **Merge:** the owner approves on GitHub from the approver account; Claude merges after that review with the required checks green (Execution Manifest §3, §5.2). No direct push to `dev` or `main`.
- **Rollback:** a new forward migration that drops the triggers, functions, table and type, in a new pull request.

## 9. Observability

- `audit_events` itself is the record of sensitive changes.
- The `db-tests` job log is the record for TC-2.6-1 to TC-2.6-4; the `db-dev` run shows the migration applied.

## 10. Repository Integration Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Components to extend:** `supabase/migrations/` (one new file), `supabase/tests/database/` (one new file), `packages/shared/src/database.types.ts` (generated).
- **Expected integration behavior:** S3.2, S3.4, S5.5 and S7.5 change roles, removals, the owner and request decisions through their own functions; their changes are recorded by these triggers with no extra code. The PIN-reset story adds its kind and row. S3.5's `delete_household()` deletes the household row and history goes with it, with no flag. The history viewer (E11) reads through D-8's policy.
- **Data flow impact:** writes to five tables now also write history rows in the same transaction.
- **Dependencies to add:** none.
- **Constraints (must NOT be altered):** earlier migrations; the S2.1–S2.5 test files; `ci.yml`; `reference/september-2026/`; S1.2's scripts and `db-dev`; hosted Supabase, Vercel and GitHub settings (owner's).
- **DIP file:** `documentation/dips/DIP-S2.6.md`, saved verbatim as the first commit and not edited after approval.

**Pull request description (plain GitHub markdown):** Before / After paragraphs; How; Evidence (local runs from step 8, the `db-tests` job link, the negative runs); Deviations from this DIP with reasons; Not tested (pgTAP and Supabase Auth first run for real in CI; screens); ends with the attribution line required by the session.

**Stop points.** After sending the review report; never merge without the owner's approving review; never merge into `main`.

---

## Confidence Assessment

- **Confidence Score:** 82
- **Reasoning:** the migration and all 99 checks already ran on the build machine, the five earlier test files still pass with it, and eight broken versions were each caught. Held down by: two deviations from the ATD's wording (D-2's column, D-4's cascade check in place of a session flag) and one choice between readings (D-8), all for the reviewer; and the local stand-in is not Supabase, so CI is the first real run.
- **Top Risk Areas:** (1) Supabase's real cascade order differing from local Postgres 16: shows as a red AC4 check, not a silent pass. (2) Later stories changing these tables through new paths (for example a definer function that runs with nobody signed in): the change is still recorded with an empty who, and that story's DIP should say so. (3) The types diff step failing on the first run, which is expected and fixed by committing CI's output.
