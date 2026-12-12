# DIP — S2.3 Allowance, daily limit, purchase request and notice tables

| Field | Value |
|---|---|
| Story | S2.3 (Epic E2 Data model, access rules and history), Backlog Rev 2 |
| DIP ID | DIP-S2.3 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-12 |
| Readiness | L3 Approved (reviewer, Dec 12, 2026, 06:37 UTC), as written with decisions D-1 to D-14, D-7, D-9 and D-10 accepted; with the reviewer's one check on D-8 applied: S2.2 does not refuse a future `occurred_on`, so a future-dated expense counts against the household's today (D-8). No owner Blocking Questions. Execution Readiness Validator: PASS (Dec 12, 2026), confidence 79. Frozen. |
| Sources | BACKLOG.md S2.3 (and S2.4, S5.3, S5.6, S7.2, S7.3, S7.4, S7.5, S7.6, S11.7 for scope edges); PIB Rev 3 O3, O4, §6.1 Allowance schedule, Daily limit, Purchase request, Visibility notice, §6.2 (limits stop at 18), A12; PSDD Rev 3 FC-11, FC-21, FC-22, FC-23, E2; ATD Rev 2 §1.3, §3.1, §3.2 (`transactions`, `allowance_schedules`, `allowance_entries`, `daily_limits`, `purchase_requests`, `notices`), §3.3, §3.4 (`is_minor`, "limits stop at 18"), §3.5 (daily limit, approve request, visibility switch), §3.6, NFR-5, NFR-7, TR-9, DD-06; DVP Rev 2 §2 row 8, TC-2.3-1 to TC-2.3-5; Execution Manifest Rev 2 §1.1, §1.2, §3, §5; DIP-S2.2 (approved Dec 12, 06:21 UTC, with the reviewer's note on a named system write path); DIP-S2.1; branch `feature/S2.2-budgets-money` at 5bf42b1 |

## Blocking Questions / Decisions Required

No question that stops the build. Every decision follows the ATD, PIB, Backlog and DVP, or the reviewer's note on DIP-S2.2, and is listed so the reviewer can change it before code is written. None changes what a person can see or do; access rules stay with S2.4.

### D-1. "A child's budget" is that child's personal budget (AC1, AC3)
`allowance_schedules` and `purchase_requests` carry both `budget_id` and `child_person_id` (ATD §3.2). A trigger checks they agree: the budget is a personal budget, its owner is `child_person_id`, and that person's role is `child`. Otherwise `child_budget_required`. An allowance does not require the child to be under 18 (no source says it stops); a purchase request does (D-6).

### D-2. What "day" means on an allowance schedule (AC1)
`day smallint not null`. For `weekly` and `every_two_weeks` it is the ISO weekday, 1 (Monday) to 7 (Sunday). For `monthly` it is the day of the month, 1 to 31. A check refuses anything else (`allowance_schedules_day_range`). How due dates are worked out from it (every two weeks counts from the first matching weekday on or after `start_date`; a monthly day past the month's end falls on the month's last day) is written here as the rule for S7.6's job, which creates the entries; S2.3 stores the fields only. A schedule has `active boolean not null default true` (ATD §3.2) so a parent can stop it without losing its history.

### D-3. Expected entries never touch a balance (AC1; PIB §6.1; NFR-7)
`allowance_entries` has one row per due date: `unique (schedule_id, due_date)`. Status is `expected` or `received`. An entry is not a transaction, and `balance_record_totals` sums transactions only, so an expected entry counts in no balance by construction. `received` requires `received_transaction_id`, and `expected` requires it empty (`allowance_entries_received_state`). The transaction must be in the same budget (composite key). `received_by` is the person who marked it, kept as empty if that person is later deleted. The entry has no amount of its own (ATD §3.2); a screen shows the schedule's amount. Creating entries is S7.6 (`create_due_allowance_entries`, hourly, DD-06); marking one received and writing its income in one step is S7.2 (`mark_allowance_received`).

### D-4. `is_minor()` is defined here (AC2; ATD §3.4; TR-9)
`private.is_minor(person_id)` is true when the person is a child and today, in the household's time zone, is before their 18th birthday (`birth_date + interval '18 years'`). Anyone else, an unknown id, or a missing birth date gives false, so every check that uses it fails closed. A February 29 birthday turns 18 on February 28 in a non-leap year (Postgres date arithmetic). ATD §3.4 lists it among S2.4's helpers; S2.3 needs it first for the daily limit and requests, so it is created here and S2.4 reuses it unchanged.

### D-5. A daily limit is only for a child under 18 (AC2; ATD §3.4, §3.6)
`daily_limits` has one row per child (`unique (child_person_id)`, ATD "0..1"), amount greater than 0 and at most 10,000.00. A `BEFORE INSERT OR UPDATE` trigger refuses a limit for anyone for whom `is_minor()` is false (`minor_required`), so a parent, an other adult or a child aged 18 or over cannot have one saved or changed. A limit saved before the 18th birthday stays stored but stops applying, because the daily-limit trigger checks `is_minor()` each time (D-8; S7.3 AC3).

### D-6. Purchase requests (AC3, AC5; ATD §3.2, §3.4, §3.6)
- Columns as ATD §3.2. Amount greater than 0 and at most 1,000,000.00 (ATD §3.6 "any amount"; requests have no child-sized limit there). Description 1 to 200 characters, not blank. Reason optional, 1 to 200 characters, not blank. Category optional, from the same household.
- Account: when none is sent, a `BEFORE INSERT OR UPDATE` trigger sets the budget's live main spending account. If the budget has none, `account_required`. A sent account must be in the same budget (composite key).
- A request can only be created for a child under 18 (`minor_required`), checked on insert (ATD §3.4 "inserts require `is_minor(child)`").
- Status `pending`, `approved`, `declined`, `cancelled`, default `pending`. A pending request has no `decided_by` and no `decided_at`; any other status has `decided_at` (`purchase_requests_decided_state`). For `cancelled`, `decided_by` and `decided_at` hold the child and the time they cancelled. `decided_by` is kept as empty if that person is later deleted.
- Who may move a request from one status to another, and refusing a second answer, are S7.4 and S7.5's functions (`cancel_purchase_request`, `approve_purchase_request`, `decline_purchase_request`), not table rules here.

### D-7. `source`, `approval_status` and `purchase_request_id` on transactions (ATD §3.2, §3.5; DIP-S2.2 D-9)
- `source` (`manual`, `allowance`, `request`, `system`; default `manual`) and `approval_status` (`not_needed`, `not_approved`, `approved`; default `not_needed`) are enums; `purchase_request_id` is nullable.
- A check ties them together (`transactions_source_rules`): `request` if and only if a purchase request is linked, and then the direction is `expense`; `allowance` is always `income`. So an expense can never be filed as allowance or request to get around the daily limit.
- `approval_status` is set by the trigger and never taken from the client, the same way S2.2 treats `created_by`: `approved` for a request expense, `not_approved` when the daily limit says so (D-8), otherwise `not_needed`.
- A request expense must link an `approved` request in the same budget (`request_not_approved`), and each request can have at most one transaction (unique index), so "an approved request becomes the expense" happens once. S7.5's function must set the request to approved before it inserts the expense, in the same database transaction.
- `source` and `purchase_request_id` cannot change after the row is written (`source_change_not_allowed`).

### D-8. The daily-limit trigger (ATD §3.5; S7.3 AC2, AC3)
`BEFORE INSERT OR UPDATE` on `transactions`. It applies when all of these hold: the source is `manual`, the direction is `expense`, the row is not deleted, the budget is a personal budget whose owner is a child under 18 with a daily limit, and the caller is that child (`current_person_id()` from S2.2 equals the owner). Then it adds up that budget's live expenses on the same `occurred_on` date, of every source, plus this one; if the total is over the limit it sets `approval_status = 'not_approved'`. The row is saved either way.
- Which day: `least(occurred_on, today)`, with today in the household's time zone, as ATD says. A back-dated expense counts against its own past day, so back-dating does not avoid the limit. S2.2 does not refuse a future `occurred_on` (checked against its migration, reviewer's check on D-8), so a future-dated expense counts against today, and today's total includes every live expense dated today or later. A future-dated expense is therefore counted on today and again on its own date when that day comes; that only makes the limit stricter, never looser.
- Two inserts at once: the trigger locks the child's `daily_limits` row (`FOR UPDATE`) before adding up, so a second insert waits and then counts the first (Secure Coding obligation 12). Nothing else references that row, so the lock blocks nothing else.
- On update: `approval_status` keeps its stored value, except that when the child changes the amount, direction or date of their own manual expense, or restores a deleted one, the check runs again and can only move the mark to `not_approved`, never back. A parent's edit never changes the mark. Clearing a mark is not in any AC and is not built.

### D-9. The named system write path (reviewer's note on DIP-S2.2)
S2.2's `person_required` refuses any transaction write with no signed-in person. The one way past it is named here: `source = 'system'`, allowed only when the database role is `service_role` (`current_setting('role') = 'service_role'`, which Supabase sets for server code using the service key; it is unchanged inside `SECURITY DEFINER` functions). Such a row may have `created_by` and `updated_by` empty; its `approval_status` is `not_needed`. Any other caller that sends `source = 'system'` is refused with `system_source_not_allowed`, and a service-role write with any other source and no signed-in person still gets `person_required`. The migration replaces S2.2's `private.set_transaction_people()` (`create or replace`, same name, same trigger) to add this one branch; every other path behaves exactly as approved in S2.2. No core story writes `system` rows: allowance received (S7.2) and request approval (S7.5) are done by signed-in people and carry their names. The first user would be CSV import (S11.7, an extra).

### D-10. The visibility notice is written by a trigger (AC4; ATD §3.5 deviation)
An `AFTER UPDATE OF parent_visibility` trigger on `households`, when the value really changes, writes one `notices` row for every active, not deleted parent of that household other than the person who made the change. `kind = 'visibility_changed'`, `payload = {"changed_by": <person id or null>, "old": <bool>, "new": <bool>}`, `created_at` is when, `recipient_person_id` is which parent it is for. A check holds the payload to exactly those three keys and types (`notices_visibility_payload`). ATD §3.5 has `set_parent_visibility()` write the notices; doing it in a trigger makes AC4 true however the change is saved, and S5.3's function then only updates the household and writes its history entry. Recorded as a deviation from ATD §3.5's wording, with the same result. Who may change the setting stays S2.4 AC5.

### D-11. Every new table carries `household_id`, tied by composite keys (ATD §3.1; DIP-S2.2 D-5)
Each related id is checked against its own household or budget: schedule and request accounts must be in the same budget; entry transactions must be in the schedule's budget; categories, children, deciders and recipients must be in the same household. New unique keys added for this: `transactions (budget_id, id)`, `allowance_schedules (budget_id, id)`, `purchase_requests (budget_id, id)`. Deleting a person deletes their limit, schedules, entries, requests and notices (cascade, ATD §3.8); deciders and receivers in other rows become empty.

### D-12. Access stays closed until S2.4 (same as DIP-S2.1 D-5 and DIP-S2.2 D-11)
Row level security is on for the five new tables with no policies. New trigger and helper functions that must read past row level security are `SECURITY DEFINER` with `search_path = ''`; `EXECUTE` on every new `private` function is revoked from `public`, `anon` and `authenticated`.

### D-13. Not built here
The hourly job and `create_due_allowance_entries()` (S7.6); `mark_allowance_received()` (S7.2); `cancel_purchase_request()`, `approve_purchase_request()`, `decline_purchase_request()` (S7.4, S7.5); `set_parent_visibility()` (S5.3); marking notices read and who reads them (S2.4, S5.6); audit history (S2.6); push notifications (extra); rewards and streaks (Day 2); other notice kinds (a later story adds a label when it needs one).

### D-14. When the pull request opens and merges
The branch starts from `feature/S2.2-budgets-money`. The pull request opens into `dev` after the S2.2 pull request has merged and merges after the owner's approving review. The migration's timestamp must sort after S2.2's final migration name; take a fresh UTC timestamp when the branch is rebased onto `dev`.

## 1. Overview

**Business intent.** The teaching features (allowance, daily limit, ask to buy, and the visibility notice) need tables with clear states, so they behave the same every day and the database, not a screen, keeps the age and money rules (Backlog S2.3; PIB O3, O4).

**What this story delivers.**
- One forward-only migration with: enum types for allowance frequency, allowance entry status, purchase request status, notice kind, transaction source and approval status; tables `allowance_schedules`, `allowance_entries`, `daily_limits`, `purchase_requests`, `notices` with CHECK constraints and composite keys; three new columns on `transactions` with their rules (D-7); `private.is_minor()` (D-4); the child-budget, daily-limit, purchase-request, approval and visibility-notice triggers (D-1, D-5, D-6, D-8, D-10); the system write path in S2.2's "added by" trigger (D-9); indexes per NFR-5; row level security on with no policies (D-12).
- pgTAP tests for TC-2.3-1 to TC-2.3-5 and the negative security criterion, in the S2.1 `db-tests` job.
- Regenerated database types in `packages/shared`.

**Out of this story:** see D-13.

**Trust boundary.** Untrusted inputs: rows written by client roles through PostgREST once S2.4 opens access (amounts, descriptions, reasons, days, dates, statuses, sources, ids of related rows, any `approval_status`, `created_by` or `updated_by` a client tries to send); the caller's identity comes only from `auth.uid()`, and the system path only from the database role.

## 2. Technical Specification

**Versions.** No package or tool version changes. Supabase CLI 3.6.0 through the S1.2/S2.1 pin; pgTAP as enabled by `supabase test db`.

**Migration file.** `supabase/migrations/<UTC timestamp>_teaching_tables.sql` (14-digit version sorting after S2.2's, D-14). One-time DDL with no user input (Secure Coding obligation 1). Contents, in order:

1. Types in `public`: `allowance_frequency` (`weekly`, `every_two_weeks`, `monthly`); `allowance_entry_status` (`expected`, `received`); `purchase_request_status` (`pending`, `approved`, `declined`, `cancelled`); `notice_kind` (`visibility_changed`); `transaction_source` (`manual`, `allowance`, `request`, `system`); `approval_status` (`not_needed`, `not_approved`, `approved`).
2. `private.is_minor(p_person_id uuid) returns boolean`, `SECURITY DEFINER`, `STABLE`, language sql (D-4): `coalesce((select p.role = 'child' and p.birth_date is not null and (p.birth_date + interval '18 years')::date > (now() at time zone h.time_zone)::date from public.people p join public.households h on h.id = p.household_id where p.id = p_person_id), false)`.
3. `public.allowance_schedules`:
   - `id uuid primary key default gen_random_uuid()`, `household_id uuid not null`, `budget_id uuid not null`, `child_person_id uuid not null`
   - `amount numeric(12,2) not null`, `constraint allowance_schedules_amount_range check (amount > 0 and amount <= 10000)`
   - `frequency public.allowance_frequency not null`, `day smallint not null`, `constraint allowance_schedules_day_range check ((frequency = 'monthly' and day between 1 and 31) or (frequency <> 'monthly' and day between 1 and 7))`
   - `start_date date not null`, `destination_record_id uuid not null`, `active boolean not null default true`, `created_at timestamptz not null default now()`
   - `foreign key (household_id, budget_id) references public.budgets (household_id, id) on delete cascade`
   - `constraint allowance_schedules_child_in_household foreign key (household_id, child_person_id) references public.people (household_id, id) on delete cascade`
   - `constraint allowance_schedules_record_in_budget foreign key (budget_id, destination_record_id) references public.balance_records (budget_id, id)` (no action)
   - `constraint allowance_schedules_budget_id_id_key unique (budget_id, id)`
   - indexes on `child_person_id`, `destination_record_id`
4. `public.allowance_entries`:
   - `id`, `household_id uuid not null`, `budget_id uuid not null`, `schedule_id uuid not null`, `due_date date not null`
   - `status public.allowance_entry_status not null default 'expected'`, `received_transaction_id uuid`, `received_by uuid`, `created_at timestamptz not null default now()`
   - `foreign key (household_id, budget_id) references public.budgets (household_id, id) on delete cascade`
   - `foreign key (budget_id, schedule_id) references public.allowance_schedules (budget_id, id) on delete cascade`
   - `constraint allowance_entries_transaction_in_budget foreign key (budget_id, received_transaction_id) references public.transactions (budget_id, id)` (no action)
   - `constraint allowance_entries_received_by foreign key (household_id, received_by) references public.people (household_id, id) on delete set null (received_by)`
   - `constraint allowance_entries_schedule_due_date_key unique (schedule_id, due_date)`
   - `constraint allowance_entries_received_state check ((status = 'received') = (received_transaction_id is not null))`
   - indexes on `received_transaction_id`, `budget_id`
5. `public.daily_limits`: `id`, `household_id uuid not null`, `child_person_id uuid not null`, `amount numeric(12,2) not null`, `constraint daily_limits_amount_range check (amount > 0 and amount <= 10000)`, `created_at`, `constraint daily_limits_child_person_id_key unique (child_person_id)`, `foreign key (household_id, child_person_id) references public.people (household_id, id) on delete cascade`.
6. `public.purchase_requests`:
   - `id`, `household_id uuid not null`, `budget_id uuid not null`, `child_person_id uuid not null`
   - `amount numeric(12,2) not null`, `constraint purchase_requests_amount_range check (amount > 0 and amount <= 1000000)`
   - `description text not null`, `constraint purchase_requests_description_length check (char_length(description) between 1 and 200 and char_length(btrim(description)) >= 1)`
   - `category_id uuid`, `balance_record_id uuid not null`, `reason text`, `constraint purchase_requests_reason_length check (reason is null or (char_length(reason) between 1 and 200 and char_length(btrim(reason)) >= 1))`
   - `status public.purchase_request_status not null default 'pending'`, `decided_by uuid`, `decided_at timestamptz`, `created_at timestamptz not null default now()`
   - `constraint purchase_requests_decided_state check ((status = 'pending') = (decided_at is null) and (status <> 'pending' or decided_by is null))`
   - `foreign key (household_id, budget_id) references public.budgets (household_id, id) on delete cascade`
   - `constraint purchase_requests_child_in_household foreign key (household_id, child_person_id) references public.people (household_id, id) on delete cascade`
   - `constraint purchase_requests_record_in_budget foreign key (budget_id, balance_record_id) references public.balance_records (budget_id, id)` (no action)
   - `constraint purchase_requests_category_in_household foreign key (household_id, category_id) references public.categories (household_id, id)` (no action)
   - `constraint purchase_requests_decided_by foreign key (household_id, decided_by) references public.people (household_id, id) on delete set null (decided_by)`
   - `constraint purchase_requests_budget_id_id_key unique (budget_id, id)`
   - indexes on `(budget_id, status)`, `child_person_id`, `balance_record_id`, `category_id`, `household_id`
7. `public.notices`: `id`, `household_id uuid not null references public.households (id) on delete cascade`, `recipient_person_id uuid not null`, `kind public.notice_kind not null`, `payload jsonb not null`, `read_at timestamptz`, `created_at timestamptz not null default now()`; `constraint notices_recipient_in_household foreign key (household_id, recipient_person_id) references public.people (household_id, id) on delete cascade`; `constraint notices_visibility_payload check (kind <> 'visibility_changed' or (jsonb_typeof(payload) = 'object' and coalesce(jsonb_typeof(payload -> 'old'), '') = 'boolean' and coalesce(jsonb_typeof(payload -> 'new'), '') = 'boolean' and coalesce(jsonb_typeof(payload -> 'changed_by'), '') in ('string', 'null') and (payload - array['changed_by', 'old', 'new']) = '{}'::jsonb))`; index on `(recipient_person_id, created_at)`.
8. `public.transactions` (D-7):
   - `add column source public.transaction_source not null default 'manual'`, `add column approval_status public.approval_status not null default 'not_needed'`, `add column purchase_request_id uuid`
   - `add constraint transactions_budget_id_id_key unique (budget_id, id)`
   - `add constraint transactions_source_rules check ((source = 'request') = (purchase_request_id is not null) and (source <> 'request' or direction = 'expense') and (source <> 'allowance' or direction = 'income'))`
   - `add constraint transactions_request_in_budget foreign key (budget_id, purchase_request_id) references public.purchase_requests (budget_id, id)` (no action)
   - `create unique index transactions_one_per_request on public.transactions (purchase_request_id) where purchase_request_id is not null;`
9. Functions, all in `private`, `set search_path = ''`, every name schema-qualified, static SQL only:
   - `require_child_budget(p_household_id uuid, p_budget_id uuid, p_child_person_id uuid) returns void`, `SECURITY DEFINER`: raises `child_budget_required` unless the budget is in that household, is personal, is owned by that person, and the person's role is `child` (D-1).
   - `check_allowance_schedule()`, `SECURITY DEFINER`, trigger `allowance_schedules_child_budget` `BEFORE INSERT OR UPDATE OF household_id, budget_id, child_person_id ON public.allowance_schedules`: calls `require_child_budget`.
   - `check_daily_limit()`, `SECURITY DEFINER`, trigger `daily_limits_minor` `BEFORE INSERT OR UPDATE ON public.daily_limits`: `minor_required` unless `is_minor(new.child_person_id)` and the person is in `new.household_id` (D-5).
   - `check_purchase_request()`, `SECURITY DEFINER`, trigger `purchase_requests_rules` `BEFORE INSERT OR UPDATE OF household_id, budget_id, child_person_id, balance_record_id ON public.purchase_requests`: calls `require_child_budget`; on insert, `minor_required` unless `is_minor(new.child_person_id)`; when `balance_record_id` is null, sets the budget's live main spending account or raises `account_required` (D-6).
   - `set_transaction_approval()`, `SECURITY DEFINER`, trigger `transactions_approval` `BEFORE INSERT OR UPDATE ON public.transactions` (its name sorts before S2.2's `transactions_people`, so it runs first): on update, `source_change_not_allowed` if `source` or `purchase_request_id` changed, and `approval_status` keeps the old value; on insert, `system_source_not_allowed` for `system` from a role other than `service_role`, `request_not_approved` for a `request` row whose request is not `approved` in the same budget, otherwise `approval_status` is `approved` for `request` and `not_needed` for the rest; then the daily-limit check of D-8, which locks the limit row `FOR UPDATE`, takes the day `d = least(new.occurred_on, today in the household's time zone)`, sums the budget's live expenses other than this row (`id <> new.id`) dated `d` (or, when `d` is today, dated today or later), and sets `not_approved` when the sum plus `new.amount` is over the limit. On update the check runs only when the caller is the child and `amount`, `direction`, `occurred_on` or a cleared `deleted_at` changed, and only from `not_needed`.
   - `set_transaction_people()` replaced with `create or replace` (D-9): identical to S2.2 except that when `current_person_id()` is null, a row with `source = 'system'` and `current_setting('role', true) = 'service_role'` is allowed with `created_by` (on insert) and `updated_by` set to null; every other case still raises `person_required`.
   - `notify_visibility_change()`, `SECURITY DEFINER`, trigger `households_visibility_notice` `AFTER UPDATE OF parent_visibility ON public.households FOR EACH ROW WHEN (old.parent_visibility IS DISTINCT FROM new.parent_visibility)`: inserts the notices of D-10 with `changed_by = current_person_id(new.id)`.
   - `revoke all on function … from public, anon, authenticated;` for each new function, and again for the replaced one.
10. `alter table … enable row level security;` on the five new tables. No policies.

**Error codes (the app's contract, §5).** `P0001` with fixed messages: `child_budget_required`, `minor_required`, `account_required`, `request_not_approved`, `source_change_not_allowed`, `system_source_not_allowed`; S2.2's `person_required` unchanged. Constraint failures keep Postgres codes and names: `23514` (checks), `23505` (unique keys), `23503` (composite keys), `23502`, `22P02`.

**Tests (pgTAP).** `supabase/tests/database/s2_3_teaching_tables.test.sql`, one transaction ending in `rollback`, invented names only, the S2.2 helpers' pattern for making a test person the caller (`set local request.jwt.claims`). Children's ages are built from the household's own today, so the tests do not depend on the day they run: a child born 17 years before today is under 18; a child born exactly 18 years before today is not. Two households in time zones far apart (`Pacific/Kiritimati` and `Pacific/Pago_Pago`, whose dates always differ) show that "today" is the household's (TR-9). The service-role cases use `set local role service_role` in the test transaction. Cases in §6. The S2.1 and S2.2 test files must keep passing unchanged.

**Generated types.** Regenerated through the `db-tests` artifact as in S2.1 (DIP-S2.1 D-7).

## 3. Implementation Instructions

1. **Standing Rule:** Implement only what is necessary to satisfy the Acceptance Criteria. Any implementation that goes beyond the ACs is out of scope for this story. If additional work appears needed beyond the ACs, surface it as a Blocking Question — do not silently expand scope. Do NOT add, remove, or modify any authorization rules, security constraints, or business logic that is not present in the original source code and not explicitly required by the Acceptance Criteria. Preserve existing behavior exactly. Any perceived gap or improvement must be raised as a Blocking Question — do not silently implement it. This rule governs security *policy*, not secure *implementation*: the Secure Coding Baseline below always applies and is never out of scope.

2. **Standing Rule scope clarification:** the Standing Rule forbids changing **security policy** - who may do what, which roles exist, which endpoints are protected, what an authorization check decides. It does **not** forbid, and never overrides, the **Secure Coding Baseline**: writing the authorized behavior safely. Parameterizing a query, validating input at a trust boundary, encoding output, keeping a secret out of source, and keeping sensitive data out of logs are *implementation obligations*, not scope additions. **If satisfying an Acceptance Criterion appears to require weakening the Secure Coding Baseline, that is a Blocking Question - never resolve it by writing the insecure version.**

3. **Do NOT implement:**
   - Access policies on any table (S2.4); grants beyond Supabase's defaults; `current_person()`, `parent_can_edit_child()`, `can_view_budget()`, `can_edit_budget()` (S2.4).
   - Push notifications (extra); rewards or streaks (Day 2).
   - The functions and job listed in D-13; who may change a request's or entry's status; clearing a "not approved" mark.
   - An amount on allowance entries, or any due-date calculation (S7.6).
   - SQL run by hand or through a connector on any hosted project; any change to prod; any merge into `main`.
   - Editing an earlier migration, `reference/september-2026/`, S1.2's scripts and workflows, or the S2.1 and S2.2 test files. The one earlier function this migration replaces is `private.set_transaction_people()` (D-9), and only to add the system branch.
   - Real people or family data in tests or seeds.

4. **Pre-checks.** This DIP approved; the S2.2 branch's local checks green (DIP-S2.2 step 8). If the S2.2 pull request has merged, branch from `origin/dev`; if not, branch from `feature/S2.2-budgets-money` and rebase onto `origin/dev` once it merges.
5. Branch `feature/S2.3-teaching-tables`. First commit: this DIP saved verbatim to `documentation/dips/DIP-S2.3.md` ("S2.3: Add DIP").
6. Tests first ("S2.3: Tests"): the pgTAP file per §6. They fail with no migration.
7. The migration per §2 ("S2.3: Teaching tables migration").
8. Local runs before pushing, on the build machine's Postgres 16 with the S2.1/S2.2 stand-in for Supabase (not committed), which already has `auth.uid()` reading `request.jwt.claims`, plus a `service_role` role: apply the S2.1, S2.2 and this migration with `psql -v ON_ERROR_STOP=1`; run the S2.1, S2.2 and S2.3 test files with the stand-in for the pgTAP functions (not committed; CI is the first real pgTAP run); run the race test; `pnpm run ci` and `pnpm run test:db`.
9. Negative runs, each reverted before commit, outcomes recorded for the pull request: (a) `is_minor` changed to compare with 19 years → the "child born 18 years ago today" limit and request tests fail; (b) the `approval_status` reset removed from the trigger → the "client sends approved" test fails; (c) the visibility trigger removed → the notice tests fail; (d) the `transactions_source_rules` check removed → the "expense filed as allowance" test fails. The concurrent daily-limit case has no test (the race test covers the people limit only); it is listed under Not tested.
10. Push. Take `database.types.ts` from the `generated-database-types` artifact when the pull request's `db-tests` job reports a difference, commit it ("S2.3: Generated database types"), push again, and confirm every job is green.
11. Open the pull request into `dev` once the S2.2 pull request has merged (D-14). **Stop.**
12. After the owner's approving review, merge. Confirm the `db-dev` run on the merge commit: the dry run lists this migration, the push applied it, and the object listing shows the five tables, the six types, the new columns and the triggers. Report the result.

## 4. Code Requirements

**Business logic:** allowance schedules and requests belong to a child's own personal budget; a schedule's day fits its frequency; each due date has at most one entry, and an entry counts in no balance until a real income transaction is linked; a daily limit and a new request exist only for a child under 18 in the household's time zone; a request's account defaults to the child's main spending account; a decided request records when (and normally who); a transaction's source matches its direction and its request link; the database, not the client, decides `approval_status`; a child's own manual expense over the day's limit is saved and marked `not_approved`; a change to parent visibility leaves one notice for each other parent.

**Data transformations:** none on input except the request's default account and the trigger-set `approval_status`, `created_by` and `updated_by`.

**Validation rules:** the CHECK constraints, enums, composite keys and triggers in §2 are authoritative (zod in `packages/shared` comes with the screen stories). Every closed set is an enum.

**Error handling:** each rule raises a fixed code (§2, §5) with no row data in the message; the statement or transaction rolls back.

**Edge cases:** an allowance for an 18-year-old child (allowed, D-1); a schedule in a parent's or the household budget (refused); `day` 0, 8 for weekly, 32 for monthly (refused); a second entry for the same due date (refused); an entry marked received with no transaction, or with a transaction of another budget (refused); a child born exactly 18 years before the household's today (not a minor), and the same birth date in a household whose today is earlier (a minor); a limit saved while a minor, then the birth date changed so the child is 18 (the limit stays, no longer applies); a request with no main spending account and no account sent (refused); an expense at exactly the limit (`not_needed`) and one cent over (`not_approved`); a parent's expense in the child's budget (never marked); income (never marked); a soft-deleted earlier expense (not counted); a back-dated expense (counted against its own day); a future-dated expense (counted against today); a child editing an expense upward (marked) and back down (mark stays); a client sending `approval_status = 'approved'` (overwritten); an expense filed as allowance (refused); a second expense for the same request (refused); a request expense for a pending request (refused); changing a row's source (refused); a system row from a signed-in client (refused) and from the service role (saved with no person); a visibility change to the same value (no notice); a visibility change by the owner with two other parents, one removed (one notice); a change with no signed-in person, such as support SQL (every active parent gets a notice, `changed_by` null).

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

- **Obligation 1 (Injection):** one-time DDL with no user input. Functions use static SQL with `new.`/`old.` values as bound parameters, never `execute` with built strings; the notice payload is built with `jsonb_build_object`, never by joining strings. Tests insert user-like values through prepared statements.
- **Obligation 2 (Input validation):** amount ranges, text lengths, non-blank text, the day range per frequency, enums for every closed set, the payload shape check, composite keys for every related id, and the child and age rules. They hold for every route, including the service role.
- **Obligation 3 (Output encoding):** descriptions and reasons are stored and returned unchanged; encoding belongs to each screen.
- **Obligation 4 (Secrets):** none; tests use the local stack's fixed development login only, as in S2.1.
- **Obligation 5 (Logs):** error messages carry codes only, never names, amounts or ids. The notice payload holds a person id and two booleans, no names.
- **Obligation 6 (Authorization, fail closed):** the caller's identity comes only from `auth.uid()`; the system path only from the database role. `approval_status`, `created_by` and `updated_by` sent by a client are overwritten. `is_minor()` returns false for anything it cannot prove, so limits and requests are refused rather than allowed. An expense cannot be relabelled as allowance or request to skip the limit, and a request can become an expense once. Row level security is on with no policies until S2.4.
- **Obligation 7 (Least privilege):** new `private` functions, and the replaced one, are closed to `public`, `anon` and `authenticated`; `SECURITY DEFINER` only where a trigger or helper must read past row level security, each with `search_path = ''`. The system path is limited to `service_role`, which already bypasses row level security on Supabase; it adds no new reach, only a way to write a transaction without a person.
- **Obligation 10 (Errors):** fixed codes; no SQL text or row data in messages.
- **Obligation 11 (Dependencies):** none added.
- **Obligation 12 (Concurrency):** the daily-limit check locks the child's limit row before adding up the day, so two expenses saved at once are counted one after the other. One entry per due date and one expense per request are unique keys, which hold under concurrency and make S7.6's job and S7.5's approval safe to repeat (NFR-7).
- Obligations 8 and 9: no cryptography or payload parsing in this story.

## 5. API Contract

No HTTP route. The database contract for later stories:

| Situation | SQLSTATE | Message or constraint | App wording (later stories) |
|---|---|---|---|
| Schedule or request not in that child's own personal budget | `P0001` | `child_budget_required` | not reachable from screens |
| Limit or new request for someone who is not a child under 18 | `P0001` | `minor_required` | "Limits and requests stop at 18" |
| Request with no account and no main spending account | `P0001` | `account_required` | "Choose an account" |
| Request expense whose request is not approved | `P0001` | `request_not_approved` | not reachable (S7.5 writes it) |
| Source or request link changed on an existing transaction | `P0001` | `source_change_not_allowed` | not reachable from screens |
| `system` source from anything but the service role | `P0001` | `system_source_not_allowed` | not reachable from screens |
| Transaction with no active person, outside the system path | `P0001` | `person_required` (S2.2) | "Sign in again" |
| Second entry for a due date, second limit for a child, second expense for a request | `23505` | `allowance_entries_schedule_due_date_key`, `daily_limits_child_person_id_key`, `transactions_one_per_request` | not reachable from screens |
| Account, transaction, category or person from another budget or household | `23503` | the named composite key | not reachable from screens |
| Amount, day, text, decided state, source rule or payload outside the rules | `23514` | the named check | field message from zod |
| Amount not a number | `22P02` | — | field message from zod |

Generated TypeScript types: `Database` from `@ohh/shared`, now with the five tables, the new transaction columns and the six enums.

## 6. Acceptance Criteria

From Backlog S2.3, each mapped to its DVP test case. All tests use invented names.

1. **AC1 (TC-2.3-1, pgTAP).** Tests: the schedule columns exist and are `NOT NULL`; `allowance_frequency` has exactly `weekly`, `every_two_weeks`, `monthly`; a weekly schedule on day 3 and a monthly one on day 31 are accepted; day 0, day 8 weekly and day 32 monthly raise `23514`; amount 0 and 10000.01 raise `23514`; a schedule in a parent's budget, in the household budget, and naming a child who does not own the budget each raise `child_budget_required`; a destination account of another budget raises `23503`; an expected entry for a due date is accepted and a second one for the same date raises `23505`; with an expected entry the account's `current_balance` is unchanged; `received` with no transaction raises `23514`; `received` linked to an income transaction in the same budget is accepted and the balance then includes that transaction once; a transaction of another budget raises `23503`.
2. **AC2 (TC-2.3-2, pgTAP, negative).** Tests: a limit of 5.00 for a child born 17 years before the household's today is accepted; a second limit for the same child raises `23505`; a limit for a parent, an other adult, and a child born exactly 18 years before today each raise `minor_required`; a child with the same birth date in the household whose today is earlier is under 18 and the limit is accepted; amount 0, -1 and 10000.01 raise `23514`; after the birth date is changed so the child is 18, the stored limit stays but a new expense over it is `not_needed`; `is_minor()` of an unknown id is false.
3. **AC3 (TC-2.3-3, pgTAP).** Tests: `purchase_request_status` has exactly `pending`, `approved`, `declined`, `cancelled`; a request with no account gets the child's main spending account and status `pending`; with no main spending account and none sent it raises `account_required`; a request with an account and a category of the same household is accepted, with a category of another household raises `23503`; a request for a child born 18 years ago today raises `minor_required`; a pending request with `decided_at`, and an approved one without it, raise `23514`; an approved request with `decided_by` and `decided_at` is accepted. Daily-limit tests: with a limit of 10.00 and the child signed in, an expense of 6.00 today is `not_needed`, then 4.00 is `not_needed` (exactly at the limit), then 0.01 is `not_approved`; a soft-deleted expense is not counted; an expense dated yesterday is counted against yesterday only; with 9.00 spent today, an expense of 2.00 dated tomorrow is `not_approved` (counted against today); with 9.00 dated tomorrow, an expense of 2.00 today is `not_approved`; a parent's 50.00 expense in the child's budget and the child's income are `not_needed`; a client sending `approval_status = 'approved'` gets the computed value; the child editing an expense upward over the limit marks it and editing it back keeps the mark; an expense with source `allowance` raises `23514`; a `request` expense linking a pending request raises `request_not_approved`, linking an approved one is saved `approved`, and a second one for the same request raises `23505`; changing a transaction's source raises `source_change_not_allowed`. System path: a signed-in person sending source `system` raises `system_source_not_allowed`; under `service_role` with no person, a `system` transaction is saved with empty `created_by` and `updated_by`, and a `manual` one still raises `person_required`.
4. **AC4 (TC-2.3-4, pgTAP).** Tests: with the owner signed in and two other active parents (plus one removed parent and one child), turning parent visibility off writes exactly two notices, one for each other active parent, each with `kind = 'visibility_changed'`, `payload ->> 'changed_by'` = the owner's person id, `old` true, `new` false, and `created_at` set; setting it to the same value writes none; a change with no signed-in person writes notices for every active parent with `changed_by` null; a notice payload with an extra key, or with `old` as text, raises `23514`.
5. **AC5 (TC-2.3-5, pgTAP, negative).** Tests on requests: amount null raises `23502`; `0`, `-5` and `1000000.01` raise `23514`; `'abc'` raises `22P02`; description null raises `23502`; `''`, `'   '` and 201 characters raise `23514`; a reason of `''` or 201 characters raises `23514`; 200 characters and a two-decimal amount are accepted.
6. **Negative security criterion (obligations 6, 7).** Tests: row level security is on and has no policies on all five new tables; as `anon` and as `authenticated`, selecting from each returns no rows and inserting into `purchase_requests` and `daily_limits` is refused; `anon` and `authenticated` have no `EXECUTE` on the new `private` functions or on the replaced `set_transaction_people()`; each new `SECURITY DEFINER` function has `search_path` set to empty. The S2.1 and S2.2 test files still pass unchanged and the race test passes.

## 7. Non-Functional Requirements

- **Performance (NFR-5):** indexes on every new foreign key column and on `purchase_requests (budget_id, status)` for the parents' pending list; the daily-limit sum uses S2.2's `transactions (budget_id, occurred_on)` index. Volumes are a few children and a handful of rows a day.
- **Reliability (NFR-7):** one entry per due date and one expense per request are unique keys, so a rerun of the job or a retried approval cannot double money; every rule applies to the service role too.
- **Time zones (TR-9):** "today" for age and the limit comes from `households.time_zone` in SQL only; tests use two households whose dates always differ.
- **Maintainability:** one migration, commented rules, generated types checked in CI.
- **Data:** no real data; tests roll back.

### Security

- **ASVS Level 2 chapters in scope:** V1 Architecture (V1.4 deny by default until S2.4), V4 Access control (V4.1 fail closed; identity from the platform), V5 Validation (V5.1 input validation, V5.3 injection prevention), V7 Error handling (fixed codes), V8 Data protection (V8.1 no personal data in errors or notices).
- **Trust boundaries crossed:** client roles through PostgREST → `public` tables (closed now, opened by S2.4); Supabase Auth's `auth.uid()` → the approval, "added by" and notice triggers; the database role → the system path.
- **Sensitive data handled:** children's money and spending (amounts, descriptions, reasons), children's ages through `birth_date`. Only invented values during this story; never logged.
- **Weaknesses this story must not introduce:** CWE-89 SQL injection; CWE-20 improper input validation; CWE-284 / CWE-862 access without policies; CWE-639 authorization through a client-supplied value (`approval_status` and `created_by` overwritten, source tied to direction and request); CWE-841 workflow bypass (an expense relabelled to skip the limit; a request spent twice); CWE-250 / CWE-426 `SECURITY DEFINER` with a mutable search path; CWE-362 race on the daily sum; CWE-209 data in error messages.

## 8. Deployment Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Feature branch:** `feature/S2.3-teaching-tables`
- **Deploy:** merging into `dev` triggers S1.2's `db-dev` workflow, which applies the migration to Supabase dev after its dry run and lists the objects. No prod change; no merge into `main`.
- **Owner steps:** approving review on GitHub.
- **Merge:** the owner approves on GitHub from the approver account; Claude merges after that review (Execution Manifest §3, §5.2). No direct push to `dev` or `main`.
- **Rollback:** forward-only. A fix is a new migration in a new pull request.

## 9. Observability

- The `db-tests` job log is the record for TC-2.3-1 to TC-2.3-5 and the negative criterion.
- The `db-dev` run after merge shows the dry run, the applied migration and the object listing.
- Error codes are stable strings for the app's error reporting in later stories.

## 10. Repository Integration Instructions

- **GitHub Repository:** https://github.com/Organized-Household/ohh-steward
- **Base Branch:** dev
- **Components to extend:** `supabase/migrations/` (one new file), `supabase/tests/database/` (one new file), `packages/shared/src/database.types.ts` (regenerated).
- **Expected integration behavior:** S2.4 adds policies and reuses `is_minor()` and `current_person_id()`; S5.3's `set_parent_visibility()` updates the household and the trigger writes the notices (D-10); S5.6 reads notices; S7.2 writes received entries and their income (`source = 'allowance'`); S7.3 shows the remaining limit and the `not_approved` mark; S7.4 creates and cancels requests; S7.5 approves (request first, then the `request` expense) and declines; S7.6 creates expected entries by the D-2 rule; S11.7 (extra) is the first user of the system path.
- **Data flow impact:** first teaching tables; nothing reads them yet.
- **Dependencies to add:** none.
- **Constraints (must NOT be altered):** earlier migrations; `reference/september-2026/`; S1.1's `checks` job; S1.2's scripts and workflows; the S2.1 and S2.2 test files; hosted Supabase, Vercel and GitHub settings (owner's).
- **DIP file:** `documentation/dips/DIP-S2.3.md`, saved verbatim as the first commit and not edited after approval.

**Pull request description (plain GitHub markdown):** Before / After paragraphs; How; Evidence (local runs from step 8, the `db-tests` job link, the negative runs); Deviations from this DIP with reasons, and D-10's move of the notice from the function to a trigger; Not tested (the concurrent daily-limit case, and only the post-merge `db-dev` run shows the migration on hosted dev); ends with the attribution line required by the session.

**Stop points.** After opening the pull request; never merge without the owner's approving review; never merge before the S2.2 pull request has merged; never merge into `main`.

---

## Confidence Assessment

- **Confidence Score:** 79
- **Reasoning:** every AC maps onto table rules pgTAP can test directly, the age rule is one helper the later stories reuse, and access stays closed until S2.4. Held down by three things beyond the AC fields that the design needs to stay safe: tying `source` to direction and request so the daily limit cannot be skipped (D-7), the system path the reviewer asked for (D-9), and moving the notice into a trigger (D-10, a deviation from ATD §3.5's wording). The concurrent daily-limit case relies on the row lock and is not tested.
- **Top Risk Areas:** (1) trigger order on `transactions`: `transactions_approval` must run before S2.2's `transactions_people` (names sort that way) and the `source` checks must hold for updates S2.2's tests make; covered by the S2.2 tests still passing. (2) Age at the edges of the day: tests build birth dates from the household's own today in two far-apart time zones. (3) `current_setting('role')` as the system test: confirmed locally that it stays `service_role` inside a `SECURITY DEFINER` function; CI confirms on the Supabase stack.
