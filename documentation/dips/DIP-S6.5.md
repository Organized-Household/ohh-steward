# DIP — S6.5 Periods and first setup

| Field | Value |
|---|---|
| Story | S6.5 (Epic E6 Budgets, records and transactions), Backlog Rev 2 |
| DIP ID | DIP-S6.5 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-13 |
| Readiness | Approved by the reviewer Dec 13, 2026 with B-1 (a), B-2 (a), B-3 (a) and two notes, folded in below (D-1: history rows written by the copy still record the caller and don't fail in the definer function; the gap loop is capped). Next in the approved sequence (S6.1, S5.4, S6.7, S6.5, S6.2, S6.3); needs no Stripe. Code starts after PR 37 (S6.7) is merged, because first setup reuses `my_budgets()` and `addAccount` from S6.7. |
| Sources | BACKLOG.md S6.5 (and S6.2, S5.4, S6.7, S11.5); PIB O1, §6.3; PSDD FC-17, E6, J2 ("an empty home with a short setup list: categories, own accounts, this month's amounts"); ATD §2 (rule-heavy writes through `rpc()`, `SECURITY INVOKER` unless the function must write rows the caller can't; definer functions check first and pin `search_path`), table `periods` ("created by `ensure_period()` which copies the previous period's lines"), DD-06 (periods created on demand, household time zone); DVP row 18 (ensure_period monthly, copies last lines, idempotent; first setup; period picker), TC-6.5-1 to TC-6.5-4, VC-1–VC-9; Execution Manifest §5.3; migrations 20261212062200 (`periods` with `periods_budget_start_key` and `periods_monthly`; `budget_lines` with `planned_amount` 0 to 1,000,000 and `budget_lines_period_category_key`), 20261212061500 (`households.time_zone`), 20261212070500 (grants `periods insert (household_id, budget_id, start_date, end_date)`, `budget_lines insert (household_id, period_id, category_id, planned_amount)`, `update (category_id, planned_amount)`, delete; policies: read = `can_view_budget`, writes = `can_edit_budget`), 20261212073000 (`budget_lines_audit`), 20261213140000 (`my_budgets()`, S6.7); DIP-S5.4 (starter list, `addCategories`); DIP-S6.7 D-3 (add account form), D-6 (message wording); mockup Main (period picker), AddSpending (form pattern) |

## What already exists
The `periods` table (one row per budget and month, monthly check, unique start date), `budget_lines` (one planned amount per category and period, 0 to 1,000,000), the read rule (view rights) and write rules (edit rights), the column grants and the history trigger on `budget_lines` came with S2.2 to S2.6. The categories screen with the starter list is S5.4; adding an account is S6.7 (PR 37). What is missing for the ACs: a function that makes this month's period and copies last month's plan once, a way to save first setup and plan changes in one step, the first setup flow, the period picker and the plan view.

## Blocking Questions / Decisions Required

No question for the owner. Three questions for the reviewer.

### B-1. Where first setup and the period picker live (reviewer)
Home is still an empty placeholder; S6.2 (next story) fills it with left to spend, spent against planned and the budget picker. PSDD J2 puts the setup list on Home.
- **(a) Recommended:** S6.5 fills Home's body for the person's own budget (`is_mine` from `my_budgets()`): first setup when the budget has no period, otherwise the period picker and that period's plan (planned amount per category, and the total). S6.2 then adds the budget picker, spent and left to spend to the same screen. AC3 is met literally ("Home shows that period's figures"). Until S6.2 lands, the household budget and children's budgets have no picker on Home, so the owner sets up the household budget the day after; S6.2 is next in the sequence.
- (b) A separate screen `/plan?budget=…` opened from each budget's section on Accounts. Every budget is reachable now, but it adds a screen and a route that S6.2 would make redundant, and AC3's "Home" is only met when S6.2 moves the picker.

### B-2. Who makes the next month's period (reviewer)
The periods insert rule needs edit rights. Someone with view rights only (a parent looking at the other parent's budget with visibility on, or a parent looking at an adult child's budget) could open a budget in a new month before its owner does.
- **(a) Recommended:** `public.ensure_period(p_budget_id uuid)` is `security definer`, `search_path = ''`, executable by `authenticated` only. Its first check is `private.can_view_budget(p_budget_id)`; a caller who can't view gets no row and nothing is written. It only ever rolls forward from an existing period, copying that period's plan, so it makes no choice a viewer couldn't already see. It never makes a budget's first period: that is first setup, which needs edit rights (B-3). Archived or deleted budgets get nothing new. This is the "copy forward" the ATD names, done the same way for everyone who looks.
- (b) `security invoker`: only people with edit rights roll forward; a viewer sees "No plan for this month yet." until the owner opens it. No definer function, but the same month can look different to two parents.

### B-3. Months nobody opened (reviewer)
If nobody opens a budget for a while (a holiday), several months can pass between periods.
- **(a) Recommended:** `ensure_period` fills every missing month from the one after the latest period up to the current month, in order, each copying the one before it. The picker then has no holes and S6.2 can show spending in those months against a plan. The work is bounded by the months since the last period.
- (b) Make only the current month, copying from the latest earlier period. Fewer rows, but the months in between have no period, so spending dated in them has no plan to sit against.

### D-1. `ensure_period(p_budget_id uuid)` (AC2)
Returns `table (id uuid, start_date date, end_date date)`: the current month's period, or no row when the budget has no period yet (first setup needed) or the caller can't view it.
- "Current month" is the first day of the month of today's date in the household's time zone (`now() at time zone households.time_zone`), as DD-06 says.
- Before anything else it takes `pg_advisory_xact_lock(hashtextextended('ensure_period:' || budget_id, 0))`, so two people opening the budget at once can't both copy.
- Each new month: `insert into periods … on conflict (budget_id, start_date) do nothing returning id`. Lines are copied only when this call made the row, so the plan is copied once only, however many times the function runs.
- Copied lines: every line of the month before whose category is still live (`categories.deleted_at is null`). Lines of deleted categories stay in the old month and aren't carried forward.
- A line changed in the new month after the copy is never overwritten by a later call.
- History (reviewer note 1): copying into a child's budget when a parent opens it records "child budget edit" rows through the existing `budget_lines_audit` trigger. The actor is still the caller (the trigger reads the signed-in person from `auth.uid()`, which a definer function doesn't change), and the insert must not fail inside the definer function. pgTAP checks both. No change to the trigger.
- Gap loop cap (reviewer note 2): the loop runs from the month after the latest period up to the current month and stops there. It never starts before the month of the budget's `created_at`, and does nothing when the latest period is already the current month or later, so a wrong clock or time zone can't make it run on.

### D-2. `set_up_budget` and `save_plan` (AC1, AC4)
Two functions, both `security invoker`, `search_path = ''`, executable by `authenticated` only, so the existing insert and update rules (edit rights) decide. `p_lines` is a list of `{category_id, planned_amount}`. Both run the same line checks, written into each function, so no new private function needs a grant.
- `public.set_up_budget(p_budget_id uuid, p_lines jsonb)` (first setup): makes the current month's period (D-1's date rule) and its lines in one transaction. Refused with `already_set_up` (P0001) when the budget already has a period, so two parents can't both make the first month.
- `public.save_plan(p_period_id uuid, p_lines jsonb)` (a plan change): saves the lines into that period.
- Each line: `insert … on conflict (period_id, category_id) do update set planned_amount = excluded.planned_amount`. That stays inside today's grants (`update (planned_amount)` is granted).
- Refused, nothing saved:
  - no edit rights: 42501 from the insert or update rule (AC4);
  - a negative amount: the existing check (23514); a non-numeric amount: 22P02 from the cast (AC4);
  - a category that is deleted or from another household: `category_unavailable` (P0001).

### D-3. First setup on Home (AC1; pattern: AddSpending form)
Shown when `ensure_period` returns no row for the person's own budget and `can_edit` is true. A short list of three steps, each marked done when it is:
1. **Categories.** Done when the household has live categories. A parent who has none gets the S5.4 starter list ("Use these categories" and "Edit categories" to the Categories screen). Anyone else sees "Ask a parent to add categories first." and the next steps wait.
2. **Account.** Done when the budget has a live account or savings. Otherwise the S6.7 add-account form (name, type, opening balance) inline.
3. **This month's amounts.** One amount field per live category (number pad, the budget's currency beside it, empty counts as 0), the total under them, and "Start this month" (primary). It calls `set_up_budget`, then Home shows the new period.

Someone without edit rights whose budget has no period sees "This budget isn't set up yet." (a child under 18 can edit their own budget, so a child sees the steps for their own budget; step 1 sends them to a parent when the household has no categories).

### D-4. Period picker and plan (AC2, AC3; pattern: Main)
When the budget has a period:
- A picker row at the top of the body: "‹  December 2026  ›". The arrows step to the period before or after among the budget's existing periods; the right arrow stops at the current month. Pressing the month name lists all periods, newest first, to pick one.
- Under it, the chosen period's plan: each category with its planned amount and "Planned {total}". A category deleted later still shows under its name in the months that have a line for it.
- "Edit plan" where `can_edit`: the same amount fields as step 3, saved with `save_plan` for the chosen period. Past periods can be edited too; the database already allows it and no AC asks to stop it.
- The figures shown are that period's lines only. Spent, left to spend and the budget picker are S6.2.

### D-5. Messages (wording as DIP-S6.7 D-6)
- Amount: "Enter an amount like 25 or 25.50." Out of range: "Use an amount from 0 to 1,000,000."
- Refused (42501): "You can't change the plan for this budget."
- `already_set_up`: "This month was just set up by someone else." and the screen reloads.
- `category_unavailable`: "A category was just removed. The list was reloaded."
- Anything else: "Couldn't save. Check your connection and try again." Load failure: "Couldn't load your budget. Check your connection and try again." with "Try again".
- Saved: "This month is set up." and "Plan saved."

### D-6. Phone logic
- `lib/periods.ts` (new): `periodLabel(start)` ("December 2026", device locale), `stepPeriod(periods, current, dir)`, `planTotal(lines)`, `planRows(categories, lines)` (live categories with their amount or empty; deleted ones only where the month has a line), `setupSteps(state)`, `linesFrom(inputs)` (parse with `money.ts` `parseAmount`, empty as 0), `loadBudgetHome(client)` (own budget from `my_budgets()`, `ensure_period`, periods, lines, categories), `setUpBudget`, `savePlan`, `messageFor(error)`. The screens only render what these return; they carry the unit tests (as DIP-S6.1 D-9).
- `app/home.tsx`: the body (B-1). Title stays "Home" until S6.2 passes the budget's name.

### D-7. Database change (migration `2026121xxxxxxx_periods.sql`)
- `public.ensure_period(uuid)` as in B-2 and D-1; `revoke all … from public, anon, authenticated; grant execute … to authenticated`.
- `public.set_up_budget(uuid, jsonb)` and `public.save_plan(uuid, jsonb)` as in D-2, same revoke and grant.
- No change to tables, grants, policies or triggers. `database.types.ts` gets the three functions.

### D-8. Tests
- pgTAP `s6_5_periods.test.sql`:
  - AC1: an owner's `set_up_budget` makes the current month's period (household time zone) and one line per category sent; a second call gets `already_set_up`.
  - AC2: with a period last month, `ensure_period` makes this month and copies live lines; a second call makes nothing and copies nothing; a line changed after the copy stays; a deleted category's line isn't copied; two missing months are both filled, each copying the one before (B-3); no period at all returns no row and writes nothing; a viewer without edit rights rolls forward (B-2); someone who can't view gets no row and nothing is written; an archived budget gets nothing new.
  - AC3: each period's lines read back by period id; a viewer without rights reads none.
  - AC4: negative (23514) and non-numeric (22P02) amounts are refused and nothing is saved; a person without edit rights gets 42501 from `set_up_budget` and `save_plan`; a deleted category gets `category_unavailable`.
- Unit tests for `periods.ts` (labels, stepping, totals, rows, steps, parsing, messages).
- Break checks: turn off the view check, the "made by this call" guard, the deleted-category filter and the gap loop in turn and see the tests fail.
- `pnpm run ci`; fingerprint check.

### D-9. No new build
Home's body, a lib file and a migration. No app.json change and no new package, so the phone takes it by EAS Update; I check the runtime fingerprint before the PR.

### D-10. Not built here
Biweekly periods (S11.5, extra 5); left to spend, spent against planned and the budget picker (S6.2); leftover to savings (S11.4); deleting a period; copying from a month other than the one before.

## Acceptance checks
- AC1: the owner opening a budget with no period sees categories, account and amounts steps; "Start this month" makes the current monthly period with those amounts.
- AC2: the first open in a new month makes that month's period with last month's amounts, once only.
- AC3: picking a past month shows that month's planned amounts and total.
- AC4: a negative or non-numeric amount, or a person without edit rights, is refused by the database in first setup and in a plan change.
