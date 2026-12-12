# DIP — S2.4 Row-level security for the visibility rules

| Field | Value |
|---|---|
| Story | S2.4 (Epic E2 Data model, access rules and history), Backlog Rev 2 |
| DIP ID | DIP-S2.4 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-12 |
| Readiness | L2 Validated — Execution Readiness Validator: PASS (Dec 12, 2026), confidence 78. Awaiting reviewer approval. No owner Blocking Questions. |
| Sources | BACKLOG.md S2.4 (and S2.5, S2.6, S4.4, S5.1, S5.2, S5.3, S5.5, S5.6, S6.3, S6.5, S6.6, S7.2, S7.4, S7.5, S7.6, S8.1 for scope edges); PIB Rev 3 O3, R4, §6.2 Visibility; PSDD Rev 3 FC-03, E2, J6, J7, J11; ATD Rev 2 §3.1, §3.2, §3.4, §3.5, NFR-1, NFR-3, TR-1, DD-05; DVP Rev 2 §2 rows 9, 26, 27, 32, 34, 35, 41, TC-2.4-1 to TC-2.4-5; Execution Manifest Rev 2 §1.1, §1.2, §3, §5; DIP-S2.1 D-5; DIP-S2.2 D-8, D-11; DIP-S2.3 D-4, D-10, D-12, D-13 (approved Dec 12, 06:37 UTC); branch `feature/S2.3-teaching-tables` at 044e0d5 |

## Blocking Questions / Decisions Required

No question that stops the build. Every decision follows the Backlog ACs, PIB §6.2 and ATD §3.4, and is listed so the reviewer can change it before code is written. Four of them differ from the ATD or DVP wording and are marked as deviations: D-2, D-5, D-10 and D-11.

### D-1. The helpers (ATD §3.4)
Four functions in `private`, each `SECURITY DEFINER`, `STABLE`, language sql, `search_path = ''`, every rule written once:
- `current_person()` returns at most one row `(person_id, household_id, role, is_owner)`: the active, not deleted person whose `auth_user_id = auth.uid()`, and whether they are `households.owner_person_id`. No signed-in user, a removed or deleted person, or an auth user with no person gives no row, so every policy built on it denies.
- `parent_can_edit_child(child_id)`: the person is a child and either `is_minor(child)` (DIP-S2.3 D-4, reused unchanged) or `first_signed_in_at is null` (D-2).
- `can_view_budget(budget_id)`: the budget is in the caller's household and is the caller's own; or the household budget and the caller is a parent; or a child's budget and the caller is a parent; or the other parent's budget, the caller is a parent and `parent_visibility` is on. Never an other adult's budget but their own, never another child's.
- `can_edit_budget(budget_id)`: the budget is not archived and is in the caller's household, and is the caller's own; or the household budget and the caller is a parent; or a child's budget, the caller is a parent and `parent_can_edit_child`. Never another parent's or an other adult's. Archived budgets are read-only for everyone (ATD §3.2).
`is_minor()` exists from S2.3. `household_is_active()` is S8.1's (D-10). Household-level checks (member, parent, owner) use `current_person()` directly in the policy as a scalar subquery, so Postgres runs it once per statement.

### D-2. A parent edits an adult child's budget until the child's first sign-in, whatever the sign-in type (AC3; deviation from ATD §3.4's wording)
AC3 covers every child of 18 or over: signed in at least once, refused; never signed in, allowed until the first sign-in. ATD §3.4 writes `is_minor(child) OR (sign_in_type = 'none' AND first_signed_in_at IS NULL)`, which would also refuse a child with a username and PIN who has never signed in, leaving that budget with nobody able to change it, which PIB §6.2 wants to avoid. This DIP follows the AC: `is_minor(child) OR first_signed_in_at IS NULL`. A test covers the username-and-PIN case.

### D-3. Policies, table by table (AC1 to AC5; ATD §3.4)
Every policy is `TO authenticated`; `anon` has no policy, so it sees and writes nothing. "Member", "parent" and "owner" mean of the row's household, from `current_person()`.

| Table | Read | Insert | Update | Delete |
|---|---|---|---|---|
| `currency` | any signed-in caller (D-9) | — | — | — |
| `households` | member | — | member may target the row; the new row must pass "owner" (D-7) | — |
| `people` | member, display columns only (D-8) | — | — | — |
| `categories` | member | parent | parent | — |
| `budgets` | `can_view_budget(id)` | — | `can_edit_budget(id)` | — |
| `periods` | `can_view_budget(budget_id)` | `can_edit_budget(budget_id)` | — | — |
| `budget_lines` | view on its period's budget | edit on its period's budget | edit on its period's budget | edit on its period's budget |
| `balance_records` | `can_view_budget` | `can_edit_budget` | `can_edit_budget` | — |
| `transactions` | `can_view_budget` | `can_edit_budget` | `can_edit_budget` | — |
| `allowance_schedules` | `can_view_budget` | parent and `can_edit_budget` | parent and `can_edit_budget` | — |
| `allowance_entries` | `can_view_budget` | — | — | — |
| `daily_limits` | the child themself, or a parent | parent | parent | parent |
| `purchase_requests` | `can_view_budget` | the child themself (role child) and `can_edit_budget` | — | — |
| `notices` | recipient | — | recipient (`read_at` only) | — |

Update policies use the same rule in `USING` and `WITH CHECK`, so a row can be neither picked from nor moved into a budget the caller may not change. `balance_record_totals` already runs with the caller's rights (DIP-S2.2 D-10), so it follows the policies above. What "—" leaves closed is in D-5 and D-6.

### D-4. Grants say which columns a client may write (DVP row 9 item 4; obligation 7)
Policies decide rows; grants decide columns. The migration revokes every privilege on the fourteen tables and the view from `anon` and `authenticated`, then grants:
- `anon`: `SELECT` only. With no policy it returns no rows; it keeps PostgREST's answer for a signed-out call an empty list rather than an error.
- `authenticated`: `SELECT` on all of them (on `people`, the display columns of D-8), and writes on exactly these columns:
  - `households`: update `parent_visibility`.
  - `categories`: insert `household_id, name`; update `name, deleted_at`.
  - `budgets`: update `name, currency`.
  - `periods`: insert `household_id, budget_id, start_date, end_date`.
  - `budget_lines`: insert `household_id, period_id, category_id, planned_amount`; update `category_id, planned_amount`; delete.
  - `balance_records`: insert `household_id, budget_id, kind, name, currency, opening_balance, target_amount, target_date, is_main_spending`; update `name, opening_balance, target_amount, target_date, is_main_spending, archived_at, deleted_at`.
  - `transactions`: insert `household_id, budget_id, balance_record_id, category_id, direction, amount, description, occurred_on, occurred_at_time, store`; update `balance_record_id, category_id, direction, amount, description, occurred_on, occurred_at_time, store, deleted_at`.
  - `allowance_schedules`: insert `household_id, budget_id, child_person_id, amount, frequency, day, start_date, destination_record_id, active`; update `amount, frequency, day, start_date, destination_record_id, active`.
  - `daily_limits`: insert `household_id, child_person_id, amount`; update `amount`; delete.
  - `purchase_requests`: insert `household_id, budget_id, child_person_id, amount, description, category_id, balance_record_id, reason`.
  - `notices`: update `read_at`.
So no client can send `created_by`, `updated_by`, `approval_status`, `source`, `purchase_request_id`, a request's status or decision, `owner_person_id`, `subscription_status`, `login_code`, a role or a household or budget move; the triggers that set some of these stay as they are. `TRUNCATE`, `REFERENCES` and `TRIGGER` are gone for both roles (`TRUNCATE` ignores row level security). `service_role` keeps Supabase's defaults. Tables added by later stories get Supabase's default grants and stay closed by row level security until their own story adds policies and grants.

### D-5. Writes left closed until the story that builds their function (deviation from DVP row 9 item 3)
DVP row 9 lists `approve/decline/cancel` request, `mark_allowance_received`, `set_parent_visibility`, `hand_off_owner`, `remove_person` and `restore_*` under S2.4. The same functions are tasks of S7.5, S7.4, S7.2, S5.3 and S5.5 (DVP rows 35, 34, 32, 26, 27), whose ACs and screens define them, and DIP-S2.3 D-13 (approved) already placed them there. S2.4's ACs need none of them. Building them here would be work beyond the ACs, so S2.4 leaves those writes closed: no client may insert, update or delete people; change a role, the owner, the subscription or the login code; decide, cancel or edit a purchase request; write an allowance entry; or insert a notice (S2.3's trigger writes those). Each later story opens exactly its own path. Until S5.5, the owner too is refused a direct change of roles or the owner flag; AC5 only needs everyone else refused.

### D-6. No hard delete where the data model has soft delete (PIB §6.2; ATD §3.1)
`categories`, `budgets`, `balance_records` and `transactions` carry `deleted_at` and get no `DELETE` policy or grant; deleting is an update of `deleted_at`, and restoring clears it. Deleting a household or an account (S3.4, S3.5) runs through the service role. `periods` get no update or delete (their dates are fixed by S2.2's check and S6.5 only creates them). `budget_lines` and `daily_limits` have no `deleted_at`, so a parent may delete a plan line or a limit. `allowance_schedules` get no delete; a parent sets `active = false` (DIP-S2.3 D-2), so received entries keep their schedule.

### D-7. How AC5's refusal shows (AC5)
On `households` the update policy's `USING` is "member" and its `WITH CHECK` is "owner". A parent or child who is not the owner reaches the row and gets `42501` (new row violates row level security) instead of a silent "0 rows". Someone from another household reaches no row. Roles (`people.role`) and the owner flag (`households.owner_person_id`) have no update grant, so every signed-in caller gets `42501` (permission denied).

### D-8. People: members read display columns only (ATD §3.4)
ATD §3.4: "members read display fields of their own household". `authenticated` gets `SELECT` on `people (id, household_id, display_name, role, status, deleted_at, created_at)`. `auth_user_id`, `birth_date`, `sign_in_type`, `username` and `first_signed_in_at` are not readable by clients; the helpers read them as definer. A screen must name its columns (`select=*` on `people` is refused). A later story that needs one of the hidden fields for a screen raises it in its DIP.

### D-9. Currencies are readable by any signed-in caller
`currency` is ISO reference data with no household. Any signed-in caller reads it (`USING (true)`); `anon` reads nothing. AC1's "only their own household's rows" applies to household data.

### D-10. `household_is_active()` is S8.1's (deviation from DVP row 9 item 1)
DVP row 41 gives S8.1 "household_is_active() in every write policy", with S8.1's ACs and banner. Adding the helper here and using it nowhere would be dead code, and using it would make S8.1's gate part of S2.4. S8.1 adds the helper and `AND private.household_is_active()` to each write policy listed in D-3.

### D-11. Three earlier test files lose the assertions that said "closed until S2.4" (deviation from DIP-S2.1/S2.2/S2.3 "must not be altered")
Seven assertions in the S2.1, S2.2 and S2.3 test files check the temporary state that this story ends by design. This DIP removes exactly those, lowers each file's plan to match, and changes nothing else in them:
- `s2_1_households_people.test.sql` (plan 76 → 73): "no access policies yet (S2.4 adds them)"; "anon and authenticated cannot use the private schema"; "anon and authenticated cannot run any private function".
- `s2_2_budgets_money.test.sql` (plan 85 → 83): "no policies yet (S2.4 adds them)"; the block "Signed in as a real member, so only row level security can refuse the insert" with its assertion "a signed-in member cannot insert transactions before S2.4".
- `s2_3_teaching_tables.test.sql` (plan 98 → 96): "no policies yet (S2.4 adds them)"; the `rls_limit` statement and its assertion "a signed-in member cannot insert daily limits before S2.4".
Their replacements are in the S2.4 test file: row level security and a policy on every table, every policy for signed-in callers only, and the private functions a signed-in caller may run (exactly the three of D-12). Every other assertion in the three files keeps passing unchanged (checked on the build machine).

### D-12. The private schema opens to signed-in callers for three helpers only
Policy expressions run with the caller's rights, so `authenticated` gets `USAGE` on `private` and `EXECUTE` on `current_person()`, `can_view_budget(uuid)` and `can_edit_budget(uuid)`. `parent_can_edit_child()`, `is_minor()`, `current_person_id()` and every other private function stay closed (called inside definer functions only). PostgREST does not expose `private`, so clients cannot call the three directly; each answers only about the caller. `anon` gets nothing in `private`.

### D-13. Not built here
The full access suite over every FC-04 combination, the cases across midnight and an 18th birthday, the coverage table and the M8 gate (S2.5); audit history and its read policy (S2.6); the functions of D-5 (S5.3, S5.5, S7.2, S7.4, S7.5, S7.6); `household_is_active()` (S8.1, D-10); household category totals (S6.6, DIP-S2.2 D-10); admin or support bypass roles (Backlog "Do NOT implement").

### D-14. When the pull request opens and merges
The branch starts from `feature/S2.3-teaching-tables`. The pull request opens into `dev` after the S2.3 pull request has merged and merges after the owner's approving review. Take a fresh UTC timestamp for the migration when the branch is rebased onto `dev`, sorting after S2.3's.

## 1. Overview

**Business intent.** The database itself decides who can see and change each budget, so a bug in a screen can never show a private budget to someone else (Backlog S2.4; PIB O3, §6.2 Visibility).

**What this story delivers.**
- One forward-only migration with: the four helpers (D-1, D-2); explicit grants on every table and the totals view (D-4, D-12); the policies of D-3.
- A pgTAP test file for TC-2.4-1 to TC-2.4-5 and the negative security criterion, in the S2.1 `db-tests` job; the seven assertions of D-11 removed from the earlier files.
- Generated database types checked (policies and grants do not change them).

**Out of this story:** see D-13.

**Trust boundary.** Untrusted inputs: every query and write from `anon` and `authenticated` through PostgREST, including any column, id or value a client sends; the caller's identity comes only from `auth.uid()`, which Supabase Auth sets from a verified token.

## 2. Technical Specification

**Versions.** No package or tool version changes. Supabase CLI 3.6.0 through the S1.2/S2.1 pin; pgTAP as enabled by `supabase test db`.

**Migration file.** `supabase/migrations/<UTC timestamp>_access_rules.sql` (14-digit version sorting after S2.3's, D-14). One-time DDL with no user input (Secure Coding obligation 1). Contents, in order:

1. Helpers in `private`, each `language sql stable security definer set search_path = ''`, every name schema-qualified:
   - `current_person() returns table (person_id uuid, household_id uuid, role public.person_role, is_owner boolean)`: `select p.id, p.household_id, p.role, h.owner_person_id = p.id from public.people p join public.households h on h.id = p.household_id where p.auth_user_id = auth.uid() and p.status = 'active' and p.deleted_at is null`.
   - `parent_can_edit_child(p_child_id uuid) returns boolean`: `coalesce((select p.role = 'child' and (private.is_minor(p.id) or p.first_signed_in_at is null) from public.people p where p.id = p_child_id), false)`.
   - `can_view_budget(p_budget_id uuid) returns boolean`: `coalesce((select case when b.kind = 'household' then me.role = 'parent' when b.owner_person_id = me.person_id then true when me.role <> 'parent' then false when o.role = 'child' then true when o.role = 'parent' then h.parent_visibility else false end from public.budgets b join private.current_person() me on me.household_id = b.household_id join public.households h on h.id = b.household_id left join public.people o on o.id = b.owner_person_id where b.id = p_budget_id), false)`.
   - `can_edit_budget(p_budget_id uuid) returns boolean`: `coalesce((select b.archived_at is null and case when b.kind = 'household' then me.role = 'parent' when b.owner_person_id = me.person_id then true when me.role = 'parent' and o.role = 'child' then private.parent_can_edit_child(o.id) else false end from public.budgets b join private.current_person() me on me.household_id = b.household_id left join public.people o on o.id = b.owner_person_id where b.id = p_budget_id), false)`.
   - `revoke all on function … from public, anon, authenticated;` for each; then `grant usage on schema private to authenticated;` and `grant execute` on `current_person()`, `can_view_budget(uuid)`, `can_edit_budget(uuid)` to `authenticated` (D-12).
2. Grants (D-4): `revoke all on table` the fourteen tables and `balance_record_totals` `from anon, authenticated`; `grant select` on all fifteen `to anon`; `grant select` on all but `people` `to authenticated`; `grant select (id, household_id, display_name, role, status, deleted_at, created_at) on public.people to authenticated`; then the column-level `insert`, `update` and table-level `delete` grants listed in D-4.
3. Policies (D-3), all `to authenticated`, named `<table>_<action>` with a role word where it narrows (`households_owner_update`, `categories_parent_insert`, `purchase_requests_child_insert`, `notices_recipient_read`, …). "Member" is `household_id = (select me.household_id from private.current_person() me)`; "parent" adds `where me.role = 'parent'`; "owner" adds `where me.is_owner`; "the child themself" is `child_person_id = (select me.person_id from private.current_person() me where me.role = 'child')`; "recipient" is `recipient_person_id = (select me.person_id from private.current_person() me)`. `budget_lines` policies use `exists (select 1 from public.periods p where p.id = budget_lines.period_id and private.can_view_budget(p.budget_id))` (or `can_edit_budget`). Each update policy repeats its rule in `USING` and `WITH CHECK`, except `households_owner_update` (D-7).

No table, column, trigger or earlier function changes.

**Error codes (the app's contract, §5).** Refused by a policy's `WITH CHECK` or by a missing grant: `42501`. A write into a budget of another household is refused first by S2.2's "added by" trigger with `person_required` (`P0001`), because that trigger runs before the policy and finds no person of that household; the result is the same refusal. An update or delete whose `USING` matches no row changes nothing and returns no error (PostgREST answers with an empty list). Existing codes are unchanged.

**Tests (pgTAP).** `supabase/tests/database/s2_4_access_rules.test.sql`, one transaction ending in `rollback`, invented names only. Rows are set up as the test owner (which bypasses row level security); each check then runs as a test person: the helper sets `request.jwt.claims` for that person's auth user, `set local role authenticated`, runs the query or statement, and `reset role` (an error rolls the role back with its sub-transaction and is reported as its SQLSTATE). `anon` checks use `set local role anon`. Two households in far-apart time zones (`Pacific/Kiritimati`, `Pacific/Pago_Pago`); children's ages are built from each household's own today. Household 1: the owner and a second parent, a child of 17, a child exactly 18 who has never signed in, an other adult, and a removed child of 15. Household 2: its owner, a child of 12, and a child of 19 with a username and PIN who has never signed in. One row of every kind in both households. The first sign-in is made by updating `auth.users.last_sign_in_at`, which fires S2.1's trigger. Cases in §6. The S2.1, S2.2 and S2.3 files pass with D-11's removals and nothing else changed.

**Generated types.** The `db-tests` job's generated-types check must show no difference (no column or type changes).

## 3. Implementation Instructions

1. **Standing Rule:** Implement only what is necessary to satisfy the Acceptance Criteria. Any implementation that goes beyond the ACs is out of scope for this story. If additional work appears needed beyond the ACs, surface it as a Blocking Question — do not silently expand scope. Do NOT add, remove, or modify any authorization rules, security constraints, or business logic that is not present in the original source code and not explicitly required by the Acceptance Criteria. Preserve existing behavior exactly. Any perceived gap or improvement must be raised as a Blocking Question — do not silently implement it. This rule governs security *policy*, not secure *implementation*: the Secure Coding Baseline below always applies and is never out of scope.

2. **Standing Rule scope clarification:** the Standing Rule forbids changing **security policy** - who may do what, which roles exist, which endpoints are protected, what an authorization check decides. It does **not** forbid, and never overrides, the **Secure Coding Baseline**: writing the authorized behavior safely. Parameterizing a query, validating input at a trust boundary, encoding output, keeping a secret out of source, and keeping sensitive data out of logs are *implementation obligations*, not scope additions. **If satisfying an Acceptance Criterion appears to require weakening the Secure Coding Baseline, that is a Blocking Question - never resolve it by writing the insecure version.**


3. **Do NOT implement:**
   - The functions of D-5 (`approve/decline/cancel` request, `mark_allowance_received`, `set_parent_visibility`, `hand_off_owner`, `remove_person`, `restore_*`) or any write path D-5 leaves closed; `household_is_active()` (S8.1); audit tables or their policies (S2.6); the S2.5 coverage suite.
   - A delete policy or grant on a table with `deleted_at` (D-6); an update or delete on `periods`; a `people` column beyond D-8's list.
   - Any change to a table, column, type, trigger or earlier function; editing an earlier migration, `reference/september-2026/`, or S1.2's scripts and workflows.
   - Any change to the S2.1, S2.2 and S2.3 test files beyond D-11's seven removals and their plan counts.
   - SQL run by hand or through a connector on any hosted project; any change to prod; any merge into `main`.
   - Real people or family data in tests or seeds.

4. **Pre-checks.** This DIP approved; the S2.3 branch's local checks green (DIP-S2.3 step 8). If the S2.3 pull request has merged, branch from `origin/dev`; if not, branch from `feature/S2.3-teaching-tables` and rebase onto `origin/dev` once it merges.
5. Branch `feature/S2.4-access-rules`. First commit: this DIP saved verbatim to `documentation/dips/DIP-S2.4.md` ("S2.4: Add DIP").
6. Tests first ("S2.4: Tests"): the pgTAP file per §6 and D-11's edits to the three earlier files. The new file fails with no migration.
7. The migration per §2 ("S2.4: Access rules migration").
8. Local runs before pushing, on the build machine's Postgres 16 with the S2.1–S2.3 stand-in for Supabase (not committed), which has `auth.uid()` reading `request.jwt.claims` and the `anon`, `authenticated` and `service_role` roles; for this story it also gives those roles `USAGE` on `auth` and `EXECUTE` on `auth.uid()`, as Supabase does: apply the S2.1, S2.2, S2.3 and this migration with `psql -v ON_ERROR_STOP=1`; run the four test files with the stand-in for the pgTAP functions (not committed; CI is the first real pgTAP run); run the race test; `pnpm run ci` and `pnpm run test:db`.
9. Negative runs, each reverted before commit, outcomes recorded for the pull request: (a) `can_view_budget` ignoring `parent_visibility` → the "visibility off" tests fail; (b) `parent_can_edit_child` written as ATD §3.4 has it (`sign_in_type = 'none'`) → the username-and-PIN test fails; (c) `households_owner_update`'s `WITH CHECK` without the owner test → the AC5 refusals fail; (d) the archived check removed from `can_edit_budget` → the "archived budget is read-only" test fails. Checked on the build machine while writing this DIP: (a) 2, (b) 1, (c) 4, (d) 1 failures.
10. Push. Take `database.types.ts` from the `generated-database-types` artifact only if the pull request's `db-tests` job reports a difference (none expected), and confirm every job is green.
11. Open the pull request into `dev` once the S2.3 pull request has merged (D-14). **Stop.**
12. After the owner's approving review, merge. Confirm the `db-dev` run on the merge commit: the dry run lists this migration, the push applied it, and the object listing shows the policies and the three helpers. Report the result.

## 4. Code Requirements

**Business logic:** every signed-in person reads only their own household, and nobody else's; budgets follow PIB §6.2: your own budget always; the household budget and every child's budget for a parent; the other parent's budget only while parent visibility is on; another adult's budget only for that adult; a child sees only their own. A parent changes a child's budget while the child is under 18 or has never signed in; nobody changes another parent's or another adult's budget, or an archived one; only the owner changes parent visibility; nobody changes roles or the owner directly yet.

**Data transformations:** none.

**Validation rules:** the policies and grants in §2 are authoritative; the earlier CHECK constraints, keys and triggers still apply to every write.

**Error handling:** refusals are `42501` (policy check or missing grant) or S2.2's `person_required`; an update or delete on rows the caller cannot reach changes nothing (§2, §5).

**Edge cases:** a caller with no person, a removed person, a deleted person, an auth user of no household (no row anywhere); `anon` (no rows); a child exactly 18 who never signed in (parent may write) and the same child after the first sign-in (parent refused, still reads); a 19-year-old with a username and PIN who never signed in (parent may write, D-2); visibility turned off and back on; the household budget with visibility off (still read and written by parents); an archived budget (read-only, also for its owner); an other adult (sees only their own budget and the household's categories, people and currency); a write naming another household's budget (refused, nothing written); a row moved into a budget the caller may not change (refused by `WITH CHECK`); a non-owner parent and a child changing visibility (`42501`); the owner of another household (no row reached); the owner changing a role or the owner flag (`42501`, D-5).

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

- **Obligation 1 (Injection):** one-time DDL with no user input. The helpers are static SQL with their argument as a bound parameter, never `execute` with built strings. Tests run user-like statements through `execute` only with fixed SQL text written in the test file.
- **Obligation 2 (Input validation):** unchanged from S2.1–S2.3; column grants now also refuse any column a client is not meant to send (D-4).
- **Obligation 3 (Output encoding):** no output change.
- **Obligation 4 (Secrets):** none; tests use invented auth ids and the local stack's fixed development login only.
- **Obligation 5 (Logs):** no new messages; refusals carry Postgres's standard text with no row data.
- **Obligation 6 (Authorization, fail closed):** identity only from `auth.uid()`; every helper returns false, and `current_person()` no row, for anything it cannot prove (no session, removed or deleted person, unknown budget), so each policy denies. Policies are `PERMISSIVE` and `TO authenticated` only; no table has a policy for `anon`. `WITH CHECK` repeats `USING` so no row moves into a budget the caller may not change.
- **Obligation 7 (Least privilege):** explicit column grants replace Supabase's default table grants (D-4); `TRUNCATE`, `REFERENCES` and `TRIGGER` removed; three of the private functions are executable by `authenticated` and none by `anon` (D-12); helpers are `SECURITY DEFINER` only because policies must read `people` and `households` past their own policies, each with `search_path = ''` and schema-qualified names.
- **Obligation 10 (Errors):** standard SQLSTATEs (§5); no SQL text or row data added to messages.
- **Obligation 11 (Dependencies):** none added.
- **Obligation 12 (Concurrency):** policies hold no state; each statement checks its own rows. The helpers are `STABLE` and read committed data, so a first sign-in or a visibility change applies from the next statement.
- Obligations 8 and 9: no cryptography or payload parsing in this story.

## 5. API Contract

No HTTP route. The database contract for later stories, as PostgREST returns it:

| Situation | SQLSTATE / result | Detail | App wording (later stories) |
|---|---|---|---|
| Read of rows the caller may not see | empty result | — | the screen shows nothing |
| Insert or update whose new row fails a policy | `42501` | new row violates row-level security policy | "You can't change this" |
| Write on a column or table with no grant (role, owner, status, a request's decision, `select *` on `people`) | `42501` | permission denied | not reachable from screens |
| Update or delete of rows the caller cannot reach | 0 rows, no error | — | the screen refreshes |
| Write into a budget of another household | `P0001` | `person_required` (S2.2) | not reachable from screens |
| Any call with no session (`anon`) | empty result, or `42501` on a write | — | "Sign in again" |

Earlier codes are unchanged. Generated TypeScript types do not change.

## 6. Acceptance Criteria

From Backlog S2.4, each mapped to its DVP test case. All tests use invented names. The cases below were run on the build machine while writing this DIP: 116 checks, all passing.

1. **AC1 (TC-2.4-1, pgTAP).** Tests: as household 1's owner, every one of the fourteen tables returns household 1's rows and none of household 2's (`people` 6 of 6, `households` 1); as household 2's owner, the same over the fourteen tables; with no session, as `anon`, and as the removed child, every table returns 0 rows; currencies are readable when signed in and not by `anon`; inserting a transaction into household 2's budget as household 1's owner is refused (`P0001`) and writes nothing.
2. **AC2 (TC-2.4-2, pgTAP).** Tests: with visibility on, each parent reads the other's budget, its accounts and its transactions; with visibility off, neither does (0 rows), and each still reads their own and the household budget; the household budget is read and written by both parents either way; turned back on, both read again; a parent's write into the other parent's budget is refused (`42501`) with visibility on and off.
3. **AC3 (TC-2.4-3, pgTAP, negative).** Tests: a parent inserts a transaction in the 17-year-old's budget and `created_by`/`updated_by` record the parent; a parent writes in the budget of the child who turned 18 today and never signed in, and in household 2's 19-year-old's (username and PIN, never signed in); after that 18-year-old's first sign-in (an update of `auth.users.last_sign_in_at`), the second parent's and the owner's inserts are refused (`42501`), an update of an existing row changes 0 rows, and both still read the budget; the 18-year-old writes in their own; an allowance schedule is accepted from a parent and refused (`42501`) from the child; a daily limit for a child of another household is refused (`42501`) and a parent's limit update is accepted; any write into the removed child's archived budget is refused (`42501`).
4. **AC4 (TC-2.4-4, pgTAP).** Tests: the other adult's budget, its accounts and its transactions return 0 rows to the owner, the second parent, the 17-year-old and the 18-year-old; the other adult reads their own budget and no one else's; the 17-year-old reads only their own budget (not the household's, a parent's, or another child's).
5. **AC5 (TC-2.4-5, pgTAP, negative).** Tests: the second parent and a child turning visibility off are refused (`42501`) and the value is unchanged; household 2's owner reaches no row of household 1 (0 rows); household 1's owner turns it off and one notice goes to the second parent; updates of `people.role` and `households.owner_person_id` are refused (`42501`) for the second parent, a child and the owner (D-5, D-7); `subscription_status` is refused (`42501`).
6. **Negative security criterion (obligations 6, 7).** Tests: row level security is on and has at least one policy on all fourteen tables; every policy is for `authenticated` only; `anon` has no insert, update or delete on any of them; `authenticated` has no `TRUNCATE`, `REFERENCES` or `TRIGGER`, no insert or delete on `people`, `budgets` or `allowance_entries`, and no update grant on `created_by`, `updated_by`, `approval_status`, `source`, `role`, `owner_person_id`, `subscription_status` or `login_code`; `authenticated` reads exactly D-8's `people` columns; exactly the three functions of D-12 are executable by `authenticated` in `private`, none by `anon`; the four helpers are `STABLE`, `SECURITY DEFINER` with an empty `search_path`. Also: a child's new request is saved `pending` and one that sends a status is refused (`42501`), a parent filing a request for a child is refused, a request's status or decision cannot be updated, an allowance entry and a transaction's `source` cannot be written, notices are read and marked read only by their recipient, and a transaction cannot be deleted. The S2.1, S2.2 and S2.3 test files pass with D-11's removals, and the race test passes.

## 7. Non-Functional Requirements

- **Performance (NFR-5):** each policy calls a `STABLE` helper keyed by the row's `budget_id` or `household_id`; `current_person()` uses the unique index on `people.auth_user_id`; `household_id` comparisons are written as scalar subqueries so they run once per statement. Volumes are a household's few people and a few thousand rows; S2.5 measures nothing here.
- **Reliability (NFR-7):** policies change no data; the earlier unique keys and triggers keep their guarantees under every role.
- **Time zones (TR-9):** "under 18" comes from S2.3's `is_minor()` in the household's time zone; tests use two households whose dates always differ.
- **Maintainability:** each rule is written once in a helper; policy names say table, role and action.
- **Data:** no real data; tests roll back.

### Security

- **ASVS Level 2 chapters in scope:** V1 Architecture (V1.4 access control enforced at a trusted layer), V4 Access control (V4.1 deny by default and fail closed, V4.2 operation-level checks, V4.3 no client-chosen identity), V8 Data protection (V8.2 personal fields such as birth dates not exposed to clients).
- **Trust boundaries crossed:** client roles through PostgREST → `public` tables (opened here row by row); Supabase Auth's `auth.uid()` → every policy.
- **Sensitive data handled:** each person's budgets, balances and spending; children's ages through `birth_date` (read only inside the helpers). Only invented values during this story.
- **Weaknesses this story must not introduce:** CWE-284 / CWE-285 improper access control; CWE-639 access through a client-supplied id (household or budget sent by a client is checked, never trusted); CWE-862 missing authorization on a table; CWE-863 incorrect authorization (the visibility, age and first-sign-in rules); CWE-250 / CWE-426 `SECURITY DEFINER` with a mutable search path; CWE-200 exposure of hidden `people` fields.

## 8. Deployment Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Feature branch:** `feature/S2.4-access-rules`
- **Deploy:** merging into `dev` triggers S1.2's `db-dev` workflow, which applies the migration to Supabase dev after its dry run and lists the objects. No prod change; no merge into `main`.
- **Owner steps:** approving review on GitHub.
- **Merge:** the owner approves on GitHub from the approver account; Claude merges after that review (Execution Manifest §3, §5.2). No direct push to `dev` or `main`.
- **Rollback:** forward-only. A fix is a new migration in a new pull request.

## 9. Observability

- The `db-tests` job log is the record for TC-2.4-1 to TC-2.4-5 and the negative criterion.
- The `db-dev` run after merge shows the dry run, the applied migration and the object listing.
- `42501` from PostgREST is the stable signal for "not allowed" in the app's error reporting in later stories.

## 10. Repository Integration Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Components to extend:** `supabase/migrations/` (one new file), `supabase/tests/database/` (one new file, three edited per D-11). `packages/shared/src/database.types.ts` is not expected to change.
- **Expected integration behavior:** every later screen story reads through these policies with the signed-in session; a screen names its `people` columns (D-8). Each later story that adds a table adds its own policies and grants, and each story of D-5 opens exactly its own write path; functions that must write a column clients cannot (S7.2's `source`, S7.4/S7.5's request status, S5.5's role and owner) are `SECURITY DEFINER` with an empty `search_path`. S2.5 extends the tests to every FC-04 combination; S2.6 adds audit history; S8.1 adds `household_is_active()` to the write policies (D-10).
- **Data flow impact:** the tables become readable and writable by signed-in members within these rules; nothing outside the database changes.
- **Dependencies to add:** none.
- **Constraints (must NOT be altered):** earlier migrations; `reference/september-2026/`; S1.1's `checks` job; S1.2's scripts and workflows; the S2.1, S2.2 and S2.3 test files beyond D-11; hosted Supabase, Vercel and GitHub settings (owner's).
- **DIP file:** `documentation/dips/DIP-S2.4.md`, saved verbatim as the first commit and not edited after approval.

**Pull request description (plain GitHub markdown):** Before / After paragraphs; How; Evidence (local runs from step 8, the `db-tests` job link, the negative runs); Deviations from this DIP with reasons, and the four deviations of D-2, D-5, D-10 and D-11; Not tested (the full FC-04 grid is S2.5's; only the post-merge `db-dev` run shows the policies on hosted dev; PostgREST's own behaviour is not run locally); ends with the attribution line required by the session.

**Stop points.** After opening the pull request; never merge without the owner's approving review; never merge before the S2.3 pull request has merged; never merge into `main`.

---

## Confidence Assessment

- **Confidence Score:** 78
- **Reasoning:** every AC maps onto one helper or policy that pgTAP can test as a real signed-in role, and the whole design was run on the build machine (116 checks) with four broken versions each caught. Held down by four deviations the reviewer must accept or change: D-2 (follow AC3 over ATD §3.4's sign-in-type clause), D-5 (the DVP row 9 functions stay with the stories that define them), D-10 (`household_is_active` with S8.1) and D-11 (seven earlier assertions removed), and by the choice to hide most `people` columns from clients (D-8), which later screens must respect.
- **Top Risk Areas:** (1) The local stand-in is not Supabase: role grants on `auth`, PostgREST and pgTAP itself are first exercised in CI; a difference shows as a failing `db-tests` job, never as an open table, because every default is deny. (2) A later story forgetting its own grants or policies: its tables stay closed (safe), and S2.5's coverage table catches gaps. (3) Policy cost on larger lists: helpers are called per row; acceptable at household volumes, revisited only if S2.5 or a screen story shows a slow query.
