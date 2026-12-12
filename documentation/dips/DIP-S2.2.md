# DIP — S2.2 Budgets, periods, categories, accounts, goals and transactions tables

| Field | Value |
|---|---|
| Story | S2.2 (Epic E2 Data model, access rules and history), Backlog Rev 2 |
| DIP ID | DIP-S2.2 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-12 |
| Readiness | L3 Approved (reviewer, Dec 12, 2026, 06:21 UTC), as written with decisions D-1 to D-12; D-1 confirmed by the reviewer as CAD (PSDD A9). No owner Blocking Questions. Execution Readiness Validator: PASS (Dec 12, 2026), confidence 80. Frozen. |
| Sources | BACKLOG.md S2.2 (and S2.3, S5.2, S5.4, S5.5, S6.5, S6.6, S6.7 for scope edges); PIB Rev 3 O2, O4, O5, C4, C8, §6.1 Budget, Balance records, Category, Transaction, §6.2; PSDD Rev 3 FC-01, FC-12, FC-15, FC-17, FC-18, FC-19, FC-20, E2, assumption A9; ATD Rev 2 §3.1, §3.2 (`budgets`, `periods`, `budget_lines`, `categories`, `balance_records`, `transactions`), §3.3, §3.4 (fixed limits), §3.5 ("added by"), §3.6 (limits), §3.8, NFR-5; DVP Rev 2 §2 row 7, TC-2.2-1 to TC-2.2-5; Execution Manifest Rev 2 §1.1, §1.2, §3, §5; DIP-S2.1 (approved Dec 12, 06:04 UTC; branch `feature/S2.1-households-people` at d6607ce); September reference migrations (`reference/september-2026/`, ideas only: first account set the budget currency) |

## Blocking Questions / Decisions Required

No question that stops the build. D-1 is a product choice with a recommended default; if the owner wants a different starting currency, only the default value changes. Every other decision follows the ATD, PIB and DVP and is listed so the reviewer can change it before code is written.

### D-1. A budget's currency: CAD to start, fixed once it has accounts (PIB §6.1, C4; AC2, AC5)
AC1 creates budgets automatically when a person or household is added, so the budget's currency must be known without asking. S2.1's `households` has no currency. Options: (A) `budgets.currency char(3) not null default 'CAD'` referencing `currency(code)`; (B) a nullable currency set by the first account (September's approach); (C) a new household currency column. **Recommended: A.** The family is in Canada and prices are in CAD (PSDD A9). A budget's currency can still be changed while it has no balance records (D-6 makes that automatic), so a later screen can offer another currency without a new rule. B leaves AC2's "the budget's one currency" undefined until the first account; C adds a column no source names.

### D-2. Budgets are created by the database (AC1)
An `AFTER INSERT` trigger on `people` creates that person's personal budget, named with the person's display name; an `AFTER INSERT` trigger on `households` creates the household budget, named `Household`. Both are `SECURITY DEFINER` with `search_path = ''`. A person inserted as `removed` or `archived`, or already soft deleted, gets their budget archived from the start. Renaming a person does not rename their budget.

### D-3. A personal budget follows its person in and out of the 6 places (AC1; PIB §6.2; ATD §3.4, §3.8)
With 5 active people and the household budget, a household has exactly 6 live budgets. S2.1 lets a new person join after someone is removed; without this rule the new person's budget would be the 7th and the join would fail. So when a person stops being active (status `removed` or `archived`, or soft deleted), an `AFTER UPDATE` trigger on `people` sets their personal budget's `archived_at`; when they become active again it clears it, which runs the 6-budget check. Deleting a person row deletes their personal budget and everything in it (ATD §3.8, cascade). S5.5 still owns the screen, the Auth ban and the audit entry; the database part of "personal budget archived read-only" is done here so the two limits never disagree.

### D-4. The 6-budget limit and the "exactly one" rules (AC1)
- `BEFORE INSERT OR UPDATE` trigger on `budgets` with the S2.1 pattern: lock the household row `FOR UPDATE`, count live budgets (`archived_at IS NULL AND deleted_at IS NULL`) other than this one, refuse a 7th with `limit_reached` (detail `budgets`, hint "All 6 budgets are used"). It runs when a row becomes live: insert as live, or update that clears `archived_at` or `deleted_at`.
- Exactly one personal budget per person: partial unique index on `owner_person_id` where `kind = 'personal'`, and a check that a personal budget has an owner and a household budget has none.
- Exactly one household budget per household: partial unique index on `household_id` where `kind = 'household'`.
- A budget's `household_id`, `kind` and `owner_person_id` cannot change (`budget_change_not_allowed`); otherwise an update could leave a person with no budget.
- A budget row cannot be deleted on its own (`budget_delete_not_allowed`); it goes only when its person or its household is deleted (cascade). The guard lets the delete through when the owner person or the household row is already gone.

### D-5. Every new table carries `household_id`, tied by composite keys (ATD §3.1)
ATD §3.1 says every app table carries `household_id`. Each child table repeats its parent's key in a composite foreign key, so the database refuses a transaction whose account belongs to another budget, a category from another household, or a period of another budget (`23503`). This also gives S2.4's policies one column to start from.

### D-6. Currency on balance records (AC2, AC5)
`balance_records.currency` is `NOT NULL` and has a composite foreign key `(budget_id, currency) → budgets(id, currency)` with `ON UPDATE RESTRICT`. A record in another currency is refused (`23503`, AC5), and a budget's currency cannot change while it has records. Transactions have no currency of their own: they are in their account's currency (PIB §6.1 Transaction lists none).

### D-7. Money and length rules (AC5; ATD §3.6)
Amounts are `numeric(12,2)`. Transaction amounts and goal targets are greater than 0 and at most 1,000,000.00; opening balances and planned amounts are 0 to 1,000,000.00 (a new, empty account and a zero plan are normal). The direction column carries income or expense, so no stored amount is negative. Current balance is computed (D-10) and may go below zero. Non-numeric input is refused by the type (`22P02`). A value with more than 2 decimals is rounded by `numeric(12,2)`; refusing it is the screens' zod schema (ATD §3.6: "enforced twice"). Names 1 to 60 characters, descriptions and store 1 to 200, none blank.

### D-8. "Added by" and "changed by" from the caller (AC3; ATD §3.5)
A `BEFORE INSERT OR UPDATE` trigger on `transactions` sets `created_by`, `updated_by`, `created_at` and `updated_at`; values sent by the client are ignored. The person is found by a new helper `private.current_person_id(household_id)`: the active, not deleted person in that household whose `auth_user_id = auth.uid()`. If there is none (no signed-in person, or one from another household), the write is refused with `person_required`. The two columns are nullable with `ON DELETE SET NULL (created_by)` / `(updated_by)` only so that deleting one member's account (S3.4) keeps the transactions they touched in others' budgets; the trigger means they are never empty when written. S2.4 builds `current_person()` on the same lookup.

### D-9. Columns left to the stories that use them
- `transactions.source`, `approval_status` and `purchase_request_id` (ATD §3.2) are added by S2.3, which creates `purchase_requests` and the daily-limit trigger that sets `approval_status` (DVP row 8). AC3's field list does not include them.
- `balance_records.is_main_spending` is added here (ATD §3.2) as a plain column, default false, at most one per budget among live accounts, only on accounts. Which account becomes the main one is S5.2 and S6.7.
- Periods are a table only. Creating the current period and copying planned amounts forward (`ensure_period()`) is S6.5's AC2.
- Duplicate category names are refused by S5.4 AC4, not here.
- Credit cards, splits, transfers and biweekly periods are E11 extras and not built.

### D-10. Views: `balance_record_totals` only (DVP row 7 item 4)
`public.balance_record_totals` gives each balance record's opening and current balance (opening + income − expense over transactions not deleted), created `WITH (security_invoker = true)` so it shows only what the caller's row level security allows (none until S2.4). The DVP also names "household category totals". That view adds up across budgets, which needs S2.4's `can_view_budget()` to know which budgets a parent may count, and the Backlog's "Do NOT implement" excludes totals between budgets in tables. It moves to S6.6 (Household totals), which builds it on S2.4's helpers. Recorded as a deviation from DVP row 7.

### D-11. Access stays closed until S2.4 (same as DIP-S2.1 D-5)
Row level security is switched on for all six new tables with no policies. The view is `security_invoker`, so client roles see nothing through it. Trigger functions that must read past row level security are `SECURITY DEFINER` with `search_path = ''`; `EXECUTE` on every new `private` function is revoked from `public`, `anon` and `authenticated`.

### D-12. When the pull request opens and merges
The branch starts from `feature/S2.1-households-people`. The pull request opens into `dev` after the S2.1 pull request has merged (so S2.1's migration is on `dev`), and merges after the owner's approving review. The migration's timestamp must sort after S2.1's final migration name (S2.1 will be renamed after S1.2 part B's baseline, per the S2.1 notes); take a fresh UTC timestamp when the branch is rebased onto `dev`.

## 1. Overview

**Business intent.** Each person's money lives in their own budget, the household has one budget for parents, and nothing is mixed between budgets; the category list is the one shared piece. The database itself keeps the 6-budget limit, the one-currency rule and the "added by / changed by" tags, so no screen or route can break them (Backlog S2.2; PIB O2, O4, O5, C4, C8).

**What this story delivers.**
- One forward-only migration with: enum types for budget kind, balance record kind and transaction direction; tables `budgets`, `categories`, `periods`, `budget_lines`, `balance_records`, `transactions` with CHECK constraints and composite foreign keys; automatic personal and household budgets (D-2, D-3); the 6-budget limit and the "exactly one" rules (D-4); the "added by / changed by" trigger (D-8); the view `balance_record_totals` (D-10); indexes per NFR-5; row level security on with no policies (D-11).
- pgTAP tests for TC-2.2-1 to TC-2.2-5 and the negative security criterion, in the S2.1 `db-tests` job; one more assertion in the S2.1 race test (live budgets stay at 6).
- Regenerated database types in `packages/shared`.

**Out of this story:** access policies and the `current_person()` family (S2.4); `source`, `approval_status`, `purchase_request_id` and the teaching tables (S2.3); period creation and copy-forward (S6.5); household category totals (S6.6, D-10); duplicate category names (S5.4); choosing the main spending account (S5.2, S6.7); audit history (S2.6); extras (E11).

**Trust boundary.** Untrusted inputs: rows written by client roles through PostgREST once S2.4 opens access (names, amounts, dates, directions, currency codes, ids of related rows, and any `created_by` / `updated_by` values a client tries to send); the caller's identity comes only from `auth.uid()`.

## 2. Technical Specification

**Versions.** No package or tool version changes. Supabase CLI 3.6.0 through the S1.2/S2.1 pin; pgTAP as enabled by `supabase test db`.

**Migration file.** `supabase/migrations/<UTC timestamp>_budgets_and_money.sql` (14-digit version sorting after S2.1's, D-12). One-time DDL with no user input (Secure Coding obligation 1). Contents, in order:

1. Types in `public`: `budget_kind` (`personal`, `household`); `balance_record_kind` (`account`, `savings`, `goal`); `transaction_direction` (`expense`, `income`).
2. `public.budgets`:
   - `id uuid primary key default gen_random_uuid()`
   - `household_id uuid not null references public.households(id) on delete cascade`
   - `kind public.budget_kind not null`
   - `owner_person_id uuid` (null for the household budget)
   - `name text not null`, `check (char_length(name) between 1 and 60 and char_length(btrim(name)) >= 1)`
   - `currency char(3) not null default 'CAD' references public.currency(code)` (D-1)
   - `archived_at timestamptz`, `deleted_at timestamptz`, `created_at timestamptz not null default now()`
   - `constraint budgets_kind_owner check ((kind = 'personal') = (owner_person_id is not null))`
   - `constraint budgets_owner_in_household foreign key (household_id, owner_person_id) references public.people(household_id, id) on delete cascade`
   - `unique (household_id, id)`, `unique (id, currency)`
   - `create unique index budgets_one_personal_per_person on public.budgets (owner_person_id) where kind = 'personal';`
   - `create unique index budgets_one_household_budget on public.budgets (household_id) where kind = 'household';`
3. `public.categories`: `id uuid primary key default gen_random_uuid()`, `household_id uuid not null references public.households(id) on delete cascade`, `name text not null` (1 to 60, not blank), `deleted_at timestamptz`, `created_at timestamptz not null default now()`, `unique (household_id, id)`.
4. `public.periods`: `id`, `household_id uuid not null`, `budget_id uuid not null`, `start_date date not null`, `end_date date not null`; `foreign key (household_id, budget_id) references public.budgets(household_id, id) on delete cascade`; `unique (budget_id, start_date)`; `unique (household_id, id)`; `constraint periods_monthly check (extract(day from start_date) = 1 and end_date = (start_date + interval '1 month' - interval '1 day')::date)`.
5. `public.budget_lines`: `id`, `household_id uuid not null`, `period_id uuid not null`, `category_id uuid not null`, `planned_amount numeric(12,2) not null check (planned_amount >= 0 and planned_amount <= 1000000)`; `foreign key (household_id, period_id) references public.periods(household_id, id) on delete cascade`; `foreign key (household_id, category_id) references public.categories(household_id, id)` (no action: a used category cannot be hard deleted); `unique (period_id, category_id)`; index on `category_id`.
6. `public.balance_records`:
   - `id`, `household_id uuid not null`, `budget_id uuid not null`, `kind public.balance_record_kind not null`, `name text not null` (1 to 60, not blank), `currency char(3) not null`
   - `opening_balance numeric(12,2) not null default 0 check (opening_balance >= 0 and opening_balance <= 1000000)`
   - `target_amount numeric(12,2) check (target_amount > 0 and target_amount <= 1000000)`, `target_date date`
   - `is_main_spending boolean not null default false`
   - `archived_at timestamptz`, `deleted_at timestamptz`, `created_at timestamptz not null default now()`
   - `foreign key (household_id, budget_id) references public.budgets(household_id, id) on delete cascade`
   - `constraint balance_records_budget_currency foreign key (budget_id, currency) references public.budgets(id, currency) on update restrict on delete cascade` (D-6)
   - `constraint balance_records_goal_target check ((kind = 'goal') = (target_amount is not null) and (target_date is null or kind = 'goal'))`
   - `constraint balance_records_main_is_account check (not is_main_spending or kind = 'account')`
   - `unique (budget_id, id)`
   - `create unique index balance_records_one_main_spending on public.balance_records (budget_id) where is_main_spending and archived_at is null and deleted_at is null;`
7. `public.transactions`:
   - `id`, `household_id uuid not null`, `budget_id uuid not null`, `balance_record_id uuid not null`, `category_id uuid`
   - `direction public.transaction_direction not null default 'expense'`
   - `amount numeric(12,2) not null check (amount > 0 and amount <= 1000000)`
   - `description text not null` (1 to 200, not blank), `occurred_on date not null`, `occurred_at_time time`, `store text` (null, or 1 to 200 and not blank)
   - `created_by uuid`, `updated_by uuid`, `created_at timestamptz not null default now()`, `updated_at timestamptz not null default now()`, `deleted_at timestamptz`
   - `foreign key (household_id, budget_id) references public.budgets(household_id, id) on delete cascade`
   - `constraint transactions_record_in_budget foreign key (budget_id, balance_record_id) references public.balance_records(budget_id, id) on delete cascade`
   - `constraint transactions_category_in_household foreign key (household_id, category_id) references public.categories(household_id, id)` (no action)
   - `foreign key (household_id, created_by) references public.people(household_id, id) on delete set null (created_by)`, same for `updated_by` (D-8)
   - indexes: `(budget_id, occurred_on)`, `(balance_record_id)`, `(category_id)`, `(household_id)` (NFR-5)
8. Functions, all in `private`, `set search_path = ''`, every name schema-qualified, static SQL only:
   - `current_person_id(p_household_id uuid) returns uuid`, `SECURITY DEFINER`, `STABLE`: the `people.id` with `auth_user_id = auth.uid()`, `household_id = p_household_id`, `status = 'active'`, `deleted_at is null`; null otherwise.
   - `create_personal_budget()`, `SECURITY DEFINER`, trigger `people_personal_budget` `AFTER INSERT ON public.people`: inserts the personal budget (D-2), archived when the person is not active or is deleted.
   - `create_household_budget()`, `SECURITY DEFINER`, trigger `households_household_budget` `AFTER INSERT ON public.households`.
   - `follow_person_status()`, `SECURITY DEFINER`, trigger `people_budget_follows_status` `AFTER UPDATE OF status, deleted_at ON public.people`: when the person's active state changes, sets or clears the personal budget's `archived_at` (D-3).
   - `check_budget_rules()`, `SECURITY DEFINER`, trigger `budgets_rules` `BEFORE INSERT OR UPDATE ON public.budgets`: refuses changes to `household_id`, `kind`, `owner_person_id` (`budget_change_not_allowed`); when the row becomes live, locks the household `FOR UPDATE`, counts other live budgets and refuses past 6 (`limit_reached`, detail `budgets`, hint `All 6 budgets are used`) (D-4).
   - `guard_budget_delete()`, `SECURITY DEFINER`, trigger `budgets_delete_guard` `BEFORE DELETE ON public.budgets`: refuses (`budget_delete_not_allowed`) unless the household row is gone or, for a personal budget, the owner person row is gone (D-4).
   - `set_transaction_people()`, `SECURITY DEFINER`, trigger `transactions_people` `BEFORE INSERT OR UPDATE ON public.transactions`: as D-8. On insert sets all four columns; on update keeps `created_by` and `created_at` from the old row and sets `updated_by`, `updated_at`. Raises `person_required` when `current_person_id` is null.
   - `revoke all on function … from public, anon, authenticated;` for each.
9. View `public.balance_record_totals with (security_invoker = true)`: `balance_record_id`, `household_id`, `budget_id`, `opening_balance`, `current_balance` = `opening_balance + coalesce(sum(case direction when 'income' then amount else -amount end) filter (where t.deleted_at is null), 0)`, from `balance_records` left join `transactions` on `balance_record_id`, grouped by record.
10. `alter table … enable row level security;` on the six tables. No policies.

**Error codes (the app's contract, §5).** `P0001` with fixed messages: `limit_reached` (detail `budgets`), `budget_change_not_allowed`, `budget_delete_not_allowed`, `person_required`. Constraint failures keep Postgres codes and names: `23514` (checks), `23505` (the unique indexes), `23503` (composite keys, including `balance_records_budget_currency`), `23502`, `22P02` (non-numeric amount).

**Tests (pgTAP).** `supabase/tests/database/s2_2_budgets_money.test.sql`, one transaction ending in `rollback`, invented names only. A test person is made the caller with `set local request.jwt.claims = '{"sub":"<invented auth user id>"}'` after inserting an invented `auth.users` row and linking it, which is how `auth.uid()` reads the caller on Supabase. Cases in §6. The S2.1 test file must keep passing unchanged.

**Race test.** In `tooling/db-tests/people-limit-race.test.ts`, after the existing expectations, add: the household has exactly 6 live budgets. No other change to the S2.1 test.

**Generated types.** Regenerated through the `db-tests` artifact as in S2.1 (DIP-S2.1 D-7).

## 3. Implementation Instructions

1. **Standing Rule:** Implement only what is necessary to satisfy the Acceptance Criteria. Any implementation that goes beyond the ACs is out of scope for this story. If additional work appears needed beyond the ACs, surface it as a Blocking Question — do not silently expand scope. Do NOT add, remove, or modify any authorization rules, security constraints, or business logic that is not present in the original source code and not explicitly required by the Acceptance Criteria. Preserve existing behavior exactly. Any perceived gap or improvement must be raised as a Blocking Question — do not silently implement it. This rule governs security *policy*, not secure *implementation*: the Secure Coding Baseline below always applies and is never out of scope.

2. **Standing Rule scope clarification:** the Standing Rule forbids changing **security policy** - who may do what, which roles exist, which endpoints are protected, what an authorization check decides. It does **not** forbid, and never overrides, the **Secure Coding Baseline**: writing the authorized behavior safely. Parameterizing a query, validating input at a trust boundary, encoding output, keeping a secret out of source, and keeping sensitive data out of logs are *implementation obligations*, not scope additions. **If satisfying an Acceptance Criterion appears to require weakening the Secure Coding Baseline, that is a Blocking Question - never resolve it by writing the insecure version.**

3. **Do NOT implement:**
   - Access policies on any table (S2.4); grants beyond Supabase's defaults.
   - Credit cards, splits, transfers, biweekly periods (extras).
   - Links or totals between budgets in tables or views (household category totals are S6.6, D-10).
   - Currency conversion of any kind.
   - `source`, `approval_status`, `purchase_request_id`, allowance, limit, request or notice tables (S2.3).
   - `ensure_period()` or copying planned amounts (S6.5); a starter category list or duplicate-name rule (S5.4); choosing the main spending account (S5.2, S6.7); audit history (S2.6).
   - SQL run by hand or through a connector on any hosted project; any change to prod; any merge into `main`.
   - Editing an earlier migration, `reference/september-2026/`, S1.2's scripts and workflows, or the S2.1 test file except the one race-test assertion in §2.
   - Real people or family data in tests or seeds.

4. **Pre-checks.** This DIP approved; the S2.1 branch's local checks green (DIP-S2.1 step 8). If the S2.1 pull request has merged, branch from `origin/dev`; if not, branch from `feature/S2.1-households-people` and rebase onto `origin/dev` once it merges.
5. Branch `feature/S2.2-budgets-money`. First commit: this DIP saved verbatim to `documentation/dips/DIP-S2.2.md` ("S2.2: Add DIP").
6. Tests first ("S2.2: Tests"): the pgTAP file per §6 and the race-test assertion. They fail with no migration.
7. The migration per §2 ("S2.2: Budgets and money migration").
8. Local runs before pushing, on the build machine's Postgres 16 with the S2.1 stand-in for Supabase (not committed), extended with `auth.uid()` reading `request.jwt.claims` the way Supabase's does: apply S2.1's and this migration with `psql -v ON_ERROR_STOP=1`; run the S2.1 and S2.2 test files with the same small stand-in for the pgTAP functions used for S2.1 (not committed; CI is the first real pgTAP run); run the race test; `pnpm run ci` and `pnpm run test:db`.
9. Negative runs, each reverted before commit, outcomes recorded for the pull request: (a) the budget limit raised to 7 → the 7th-budget test fails; (b) the person-status trigger removed → the S2.1 "removal frees a place" test fails on `limit_reached`; (c) the currency foreign key removed → the mismatched-currency test fails.
10. Push. Take `database.types.ts` from the `generated-database-types` artifact when the pull request's `db-tests` job reports a difference, commit it ("S2.2: Generated database types"), push again, and confirm every job is green.
11. Open the pull request into `dev` once the S2.1 pull request has merged (D-12). **Stop.**
12. After the owner's approving review, merge. Confirm the `db-dev` run on the merge commit: the dry run lists this migration, the push applied it, and the object listing shows the six tables, the view, the three types and the triggers. Report the result.

## 4. Code Requirements

**Business logic:** exactly one personal budget per person and one household budget per household, created by the database; at most 6 live budgets; a personal budget is archived while its person is not active; one currency per budget, shared by its balance records; a goal has a target, other records do not; at most one main spending account per budget; every transaction belongs to one account in its budget and carries who added and last changed it; categories are soft deleted and keep their label.

**Data transformations:** none on input. `current_balance` is computed in the view; nothing stores it.

**Validation rules:** the CHECK constraints, enums, composite keys and triggers in §2 are authoritative (zod in `packages/shared` comes with the screen stories). Every closed set is an enum.

**Error handling:** each rule raises a fixed code (§2, §5) with no row data in the message; the statement or transaction rolls back.

**Edge cases:** a household created with its owner in one transaction (household budget first, then the owner's personal budget); a person inserted as removed (budget archived, not counted); removing, archiving or soft deleting a person (budget archived) and bringing them back (budget unarchived, 6-budget check); bringing back a person when 6 budgets are live (refused by the S2.1 people limit first, or by `limit_reached` with detail `budgets` if only the budget is unarchived); deleting a person (their budget, records and transactions go; transactions they added in other budgets keep the row with `created_by` empty); deleting a household (everything goes; the delete guard lets cascades through); changing a budget's currency with and without records; a soft-deleted transaction left out of the current balance; a transaction written by the service role with no signed-in person (refused, `person_required`); a client sending its own `created_by` (overwritten); a category used by a budget line and a transaction then hard deleted (refused); a period that does not start on the 1st or ends on the wrong day (refused).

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

- **Obligation 1 (Injection):** one-time DDL with no user input. Functions use static SQL with `new.`/`old.` values as bound parameters, never `execute` with built strings. Tests insert user-like values through prepared statements.
- **Obligation 2 (Input validation):** amount ranges, name and description lengths, non-blank text, enums for kind and direction, monthly period shape, goal target rules, the currency foreign key and composite keys for every related id. They hold for every route, including the service role.
- **Obligation 3 (Output encoding):** names and descriptions are stored and returned unchanged; encoding belongs to each screen.
- **Obligation 4 (Secrets):** none; tests use the local stack's fixed development login only, as in S2.1.
- **Obligation 5 (Logs):** error messages carry codes only, never names, amounts or ids.
- **Obligation 6 (Authorization, fail closed):** the caller's identity comes only from `auth.uid()` through Supabase Auth; client-sent `created_by` / `updated_by` are overwritten; no person, no write (`person_required`). Row level security is on with no policies until S2.4; the view runs with the caller's rights.
- **Obligation 7 (Least privilege):** new `private` functions are closed to `public`, `anon` and `authenticated`; `SECURITY DEFINER` only where a trigger must read or write past row level security, each with `search_path = ''`.
- **Obligation 10 (Errors):** fixed codes; no SQL text or row data in messages.
- **Obligation 11 (Dependencies):** none added.
- **Obligation 12 (Concurrency):** the 6-budget check locks the household row first, the same lock as S2.1's people limit, so parallel inserts, restores and unarchives are checked one after the other; the race test also asserts 6 live budgets. "Exactly one" rules are unique indexes, which hold under concurrency by themselves.
- Obligations 8 and 9: no cryptography or payload parsing in this story.

## 5. API Contract

No HTTP route. The database contract for later stories:

| Situation | SQLSTATE | Message or constraint | App wording (later stories) |
|---|---|---|---|
| A 7th live budget | `P0001` | `limit_reached`, detail `budgets` | "All 6 budgets are used" |
| Budget moved, re-owned or changed in kind | `P0001` | `budget_change_not_allowed` | not reachable from screens |
| Budget deleted on its own | `P0001` | `budget_delete_not_allowed` | not reachable from screens |
| Transaction written with no active person in that household | `P0001` | `person_required` | "Sign in again" |
| Second personal budget for a person, or second household budget | `23505` | `budgets_one_personal_per_person`, `budgets_one_household_budget` | not reachable from screens |
| Second main spending account in a budget | `23505` | `balance_records_one_main_spending` | handled by S5.2 / S6.7 |
| Account in another currency, or budget currency changed while it has accounts | `23503` | `balance_records_budget_currency` | "Accounts in a budget use the budget's currency" |
| Account from another budget, category from another household | `23503` | `transactions_record_in_budget`, `transactions_category_in_household` | not reachable from screens |
| Used category hard deleted | `23503` | the category foreign key | not reachable (screens soft delete) |
| Amount, name, description, goal or period outside the rules | `23514` | the named check | field message from zod |
| Amount not a number | `22P02` | — | field message from zod |

Generated TypeScript types: `Database` from `@ohh/shared`, now with the six tables, the view and the three enums.

## 6. Acceptance Criteria

From Backlog S2.2, each mapped to its DVP test case. All tests use invented names.

1. **AC1 (TC-2.2-1, pgTAP, negative).** Tests: adding a person creates exactly one personal budget owned by them, named with their display name, in currency CAD; creating a household creates exactly one household budget with no owner; a second personal budget for the same person and a second household budget each raise `23505`; a personal budget with no owner and a household budget with one each raise `23514`; with 5 active people the household has 6 live budgets; unarchiving a removed person's budget directly raises `limit_reached` with detail `budgets`; removing, archiving and soft deleting a person each archive their budget, and bringing them back clears it; after a removal a new person can be added (6 live budgets); changing a budget's household, kind or owner raises `budget_change_not_allowed`; deleting a budget row directly raises `budget_delete_not_allowed`; deleting the person deletes their budget; deleting the household deletes all its budgets.
2. **AC2 (TC-2.2-2, pgTAP).** Tests: `balance_record_kind` has exactly `account`, `savings`, `goal`; a goal without a target, an account with a target and a savings record with a target date each raise `23514`; a goal with a target and no date is accepted; a new account with opening balance 0 is accepted; `balance_record_totals.current_balance` equals opening + income − expense and leaves out a soft-deleted transaction; a record with no currency raises `23502`; a record in a currency other than its budget's raises `23503`; changing a budget's currency while it has a record raises `23503` and is accepted when it has none; a second live main spending account raises `23505`; `is_main_spending` on a savings record raises `23514`.
3. **AC3 (TC-2.2-3, pgTAP).** Tests: the columns exist with `description`, `amount`, `direction`, `occurred_on`, `balance_record_id` `NOT NULL` and `category_id` nullable; `direction` defaults to `expense`; as a signed-in person, an insert that sends someone else's `created_by` is saved with the caller in `created_by` and `updated_by`; an update by another parent of the same household sets `updated_by` to them and keeps `created_by`; an insert with no signed-in person, and one by a person of another household, each raise `person_required`; setting `deleted_at` keeps the row, sets `updated_by` and the row still counts in `count(*)`; an account of another budget raises `23503`; a blank and a 201-character description each raise `23514`.
4. **AC4 (TC-2.2-4, pgTAP).** Tests: setting a category's `deleted_at` keeps the row; a transaction that used it still joins to its name; hard deleting a category used by a transaction or a budget line raises `23503`; a category of another household on a transaction raises `23503`.
5. **AC5 (TC-2.2-5, pgTAP, negative).** Tests: transaction amounts `0`, `-5` and `1000000.01` raise `23514`; `'abc'` as an amount raises `22P02`; an opening balance of `-1`, a planned amount of `-1` and a goal target of `0` raise `23514`; the mismatched-currency case from AC2 raises `23503`; a period starting on the 2nd, a period ending on the wrong day and a second period with the same start each raise (`23514`, `23514`, `23505`).
6. **Negative security criterion (obligations 6, 7).** Tests: row level security is on and has no policies on all six tables; as `anon` and as `authenticated`, selecting from each table and from `balance_record_totals` returns no rows and inserting into `transactions` is refused; the view's options include `security_invoker=true`; `anon` and `authenticated` have no `EXECUTE` on the new `private` functions; each new `SECURITY DEFINER` function has `search_path` set to empty. The S2.1 test file still passes and the race test ends with 6 live budgets.

## 7. Non-Functional Requirements

- **Performance (NFR-5):** indexes on `transactions (budget_id, occurred_on)`, `(balance_record_id)`, `(category_id)`, `(household_id)`, `budget_lines (category_id)`; periods and records are reached through their unique keys. Volumes are a few budgets and hundreds of transactions a month; the totals view reads one budget's rows.
- **Reliability:** every rule is in the database and applies to the service role too; the people and budget limits share one lock and cannot disagree.
- **Maintainability:** one migration, commented rules, generated types checked in CI.
- **Data:** no real data; tests roll back.

### Security

- **ASVS Level 2 chapters in scope:** V1 Architecture (V1.4 deny by default until S2.4), V4 Access control (V4.1 fail closed; identity from the platform), V5 Validation (V5.1 input validation, V5.3 injection prevention), V7 Error handling (fixed codes), V8 Data protection (V8.1 no personal data in errors).
- **Trust boundaries crossed:** client roles through PostgREST → `public` tables and the view (closed now, opened by S2.4); Supabase Auth's `auth.uid()` → the "added by" trigger.
- **Sensitive data handled:** family financial records (amounts, account names, spending descriptions), including children's. Only invented values during this story; never logged.
- **Weaknesses this story must not introduce:** CWE-89 SQL injection; CWE-20 improper input validation; CWE-284 / CWE-862 access without policies (RLS on, no policies; view as invoker); CWE-639 authorization through a client-supplied key (`created_by` overwritten; composite keys stop cross-household references); CWE-250 / CWE-426 `SECURITY DEFINER` with a mutable search path; CWE-362 race on the 6-budget limit; CWE-209 data in error messages.

## 8. Deployment Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Feature branch:** `feature/S2.2-budgets-money`
- **Deploy:** merging into `dev` triggers S1.2's `db-dev` workflow, which applies the migration to Supabase dev after its dry run and lists the objects. No prod change; no merge into `main`.
- **Owner steps:** approving review on GitHub.
- **Merge:** the owner approves on GitHub from the approver account; Claude merges after that review (Execution Manifest §3, §5.2). No direct push to `dev` or `main`.
- **Rollback:** forward-only. A fix is a new migration in a new pull request.

## 9. Observability

- The `db-tests` job log is the record for TC-2.2-1 to TC-2.2-5 and the negative criterion.
- The `db-dev` run after merge shows the dry run, the applied migration and the object listing.
- Error codes are stable strings for the app's error reporting in later stories.

## 10. Repository Integration Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Components to extend:** `supabase/migrations/` (one new file), `supabase/tests/database/` (one new file), `tooling/db-tests/people-limit-race.test.ts` (one assertion), `packages/shared/src/database.types.ts` (regenerated).
- **Expected integration behavior:** S2.3 adds `source`, `approval_status` and `purchase_request_id` to `transactions` and the teaching tables, using `current_person_id()` and the same composite-key pattern; S2.4 adds policies and `current_person()` built on `current_person_id()`; S5.5's removal sets the person's status and the budget follows (D-3); S6.5 creates periods; S6.6 builds household totals on S2.4's helpers; S6.7 reads `balance_record_totals`.
- **Data flow impact:** first money tables; nothing reads them yet.
- **Dependencies to add:** none.
- **Constraints (must NOT be altered):** earlier migrations; `reference/september-2026/`; S1.1's `checks` job; S1.2's scripts and workflows; the S2.1 test file except the one race assertion; hosted Supabase, Vercel and GitHub settings (owner's).
- **DIP file:** `documentation/dips/DIP-S2.2.md`, saved verbatim as the first commit and not edited after approval.

**Pull request description (plain GitHub markdown):** Before / After paragraphs; How; Evidence (local runs from step 8, the `db-tests` job link, the three negative runs); Deviations from this DIP with reasons, and D-10's move of household category totals to S6.6; Not tested (only the post-merge `db-dev` run shows the migration on hosted dev); ends with the attribution line required by the session.

**Stop points.** After opening the pull request; never merge without the owner's approving review; never merge before the S2.1 pull request has merged; never merge into `main`.

---

## Confidence Assessment

- **Confidence Score:** 80
- **Reasoning:** every AC maps onto database rules pgTAP can test directly, the one shared-state rule (6 budgets) reuses S2.1's lock and race test, and access stays closed until S2.4. Held down by the starting-currency choice (D-1) being a product call, the extra rule that keeps personal budgets in step with people (D-3), which S5.5 must build on rather than repeat, one DVP item moved to S6.6 (D-10), and checks only CI can run (real pgTAP and type generation).
- **Top Risk Areas:** (1) trigger order between S2.1's deferred owner check, the people limit and the new budget triggers when a household and its owner are created in one transaction; covered by the S2.1 tests still passing and the AC1 tests. (2) The delete guard seeing cascades correctly when a household is deleted; covered by the AC1 household-delete test and the race test's cleanup. (3) `ON DELETE SET NULL (column)` on a composite key needs Postgres 15 or later; dev runs 17.6 and the local stack runs 17.
