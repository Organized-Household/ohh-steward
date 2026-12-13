# DIP — S6.2 Budget home

| Field | Value |
|---|---|
| Story | S6.2 (Epic E6 Budgets, records and transactions), Backlog Rev 2 |
| DIP ID | DIP-S6.2 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-13 |
| Readiness | Approved by the reviewer Dec 13, 2026 with B-1 (a), B-2 (a), B-3 (a) and three notes, folded in below (D-1: transfers never count as spent; the view leaves out deleted transactions and archived or deleted budgets. D-3: days to go uses the household's time zone, as `ensure_period` does). Story 3 of 10 in the holding branch `stories/family-testing` (owner, Dec 13). Builds on S6.5 (PR 38, merged there as 74beea1): Home already shows the person's own budget, first setup, the period picker and the plan. Needs no Stripe. |
| Sources | BACKLOG.md S6.2 (and S6.5, S6.3, S7.1, S7.5, Section 1.3 extra 3 "Pace colours"); PIB O1, O3, §6.1, §6.3; PSDD FC-14, E6, J5, screen table ("Home for one budget: left to spend, period, budget picker, request card, categories, \"+\"" → Main); ATD §3.2 (`can_view_budget`, policy pattern "SELECT using can_view_budget(budget_id)"), NFR-5 ("balance and totals computed in views; refetch on screen focus"), view `balance_record_totals` (security invoker); DVP row 19 ("left to spend, per-category spent vs planned, request card slot; pickers limited to budgets the user can see; empty, loading, error states; refetch on focus"), TC-6.2-1 to TC-6.2-4, VC-1–VC-9; Execution Manifest §5.3; migrations 20261212062200 (`transactions`: direction expense or income, amount > 0, `occurred_on`, `deleted_at`, index `(budget_id, occurred_on)`; `balance_record_totals`), 20261212070500 (grants pattern for views; `transactions_read` = `can_view_budget`), 20261213140000 (`my_budgets()`), 20261213160000 (`ensure_period`); DIP-S6.5 D-3, D-4; DIP-S6.1 D-5 ("+" takes the budget being looked at); DIP-UX4 and UX6 (the title row shows the screen's title; "S6.2 passes the budget's name"); mockup EverHome / Main (Evergreen) |

## What already exists
After S6.5, Home's body is the person's own budget: first setup when it has no period, otherwise the ‹ month › picker, that month's plan (planned per category and the total) and Edit plan. `my_budgets()` (S6.7) returns exactly the budgets the caller can view, not deleted, with `can_edit`. Transactions are readable under `can_view_budget`. The "+" button takes a budget id but Home doesn't pass one yet, and the title row says "Home". What is missing for the ACs: what was spent, left to spend, the budget picker, a request card slot, and states for every budget, not only the person's own.

## Blocking Questions / Decisions Required

No question for the owner. Three questions for the reviewer.

### B-1. What "spent" and "left to spend" count (reviewer)
The mockup shows "Left to spend $642 of $2,400 this month" and "Groceries $410 of $600". Transactions can be expenses or income.
- **(a) Recommended:** Spent = the period's expense transactions (dated from the period's first to last day, not deleted). Left to spend = the plan's total minus spent; it can go below zero and then reads "$40 over" in place of the amount. Income doesn't change left to spend: it shows in the accounts' balances (S6.7), not in the plan. Expenses with no category, or in a category with no line this month, count in spent and show as their own rows ("No category", or the category with "of $0").
- (b) Left to spend = planned + income − expenses. Closer to cash on hand, but an allowance or a pay cheque would make the month look under budget when nothing was planned for it, and the plan's total no longer explains the number.

### B-2. Where the totals are added up (reviewer)
- **(a) Recommended:** a new view `public.period_spending` with `security_invoker = true`, like `balance_record_totals`: one row per period and category (`period_id`, `budget_id`, `category_id` (null for no category), `spent`), summing expense transactions dated inside the period, deleted ones left out. Because it runs with the caller's rights, both `periods` and `transactions` rules apply, so a budget the caller can't view gives no row by any route (AC3). Grants follow the existing view pattern (select to `anon` and `authenticated`; `anon` gets no row because every policy is `to authenticated`). This is what NFR-5 asks ("totals computed in views").
- (b) Read the month's transactions on the phone and add them up there. No migration, but hundreds of rows a month go over the network for one number, and every later screen (S6.6 Household totals) would add them up again its own way.

### B-3. Who sees first setup for a budget that isn't their own (reviewer)
With the picker, a parent can open the household budget or a child's budget that has no period yet. S6.5 shows first setup only on the person's own budget and decides "parent" from the budget owner's role.
- **(a) Recommended:** first setup shows on any picked budget the caller can edit (`can_edit` from `my_budgets()`), and the categories step's "parent" test uses the caller's own role (`my_person()`, S6.1), not the owner's. Someone who can view but not edit sees "This budget isn't set up yet." So the owner can set up the household budget and each child's budget from Home.
- (b) First setup only on one's own budget; other budgets without a period always read "This budget isn't set up yet." The household budget then has no way to start until another story adds one.

### D-1. The view `public.period_spending` (AC1, AC3)
```
create view public.period_spending with (security_invoker = true) as
select p.id as period_id, p.budget_id, t.category_id, sum(t.amount) as spent
from public.periods p
join public.transactions t
  on t.budget_id = p.budget_id
 and t.occurred_on between p.start_date and p.end_date
 and t.direction = 'expense'
 and t.deleted_at is null
join public.budgets b
  on b.id = p.budget_id
 and b.archived_at is null
 and b.deleted_at is null
group by p.id, p.budget_id, t.category_id;
```
Reviewer notes: deleted transactions and archived or deleted budgets are left out. Transfers between accounts never count as spent: today there are none (transfers are extra S11.4, a table of their own per ATD §3.2), and the view counts only rows with `direction = 'expense'` in `transactions`, so a later transfers table can't reach it.
Uses the existing `(budget_id, occurred_on)` index. No function, no definer, no change to any rule or grant on existing tables. Revoke all from `anon, authenticated`, then grant select to both, as migration 20261212070500 does for `balance_record_totals`. `database.types.ts` gains the view.

### D-2. Budget picker (AC2; pattern: Main "My budget ⌄" chip)
- A chip under the title row with the picked budget's label and "⌄"; pressing it opens a list (same pattern as the S6.5 month list) of every budget `my_budgets()` returns that isn't archived. Nothing else is listed: `my_budgets()` already applies the visibility rules, so the list can't show a budget the caller can't see.
- Labels: own budget "My budget"; the household budget its name; anyone else's budget the owner's name (as on Accounts, S6.7).
- Order: My budget, the household budget, then others by name.
- Default: the caller's own budget (S6.5 B-1); with none, the first in the list. The pick lasts while the app is open; it isn't saved.
- The title row shows the picked budget's label in place of "Home" (DIP-UX6 left this to S6.2). "+" opens Add spending for the picked budget (DIP-S6.1 D-5).
- A child sees only their own budget, so the chip shows "My budget" with no list.

### D-3. Left to spend (AC1; pattern: Main header)
A `HeaderBlock` (dark, as in the mockup):
- "Left to spend" (small, soft); the amount (hero, on dark), or "$40 over" when below zero;
- "of $2,400 this month" for the current period, or "of $2,400 in November" for a past one; for the current period, "· 11 days to go" (days from today to the period's last day, counting today; "· last day" on the last day);
- "Today" is today's date in the household's time zone (`households.time_zone`, read with the budget), the same rule `ensure_period` uses for the current month (reviewer note); if the phone can't use that zone, its own date;
- a thin bar showing how much of the plan is used (spent ÷ planned, capped at full; empty when nothing is planned), in one colour.
- No "On pace" line and no colour change by pace: that is extra 3, out of scope.
- The month chip from the mockup is the S6.5 ‹ month › picker, moved into this block beside the budget chip.

### D-4. Categories (AC1)
A card titled "Categories", one row per plan row (S6.5 `planRows`) plus "No category" when there is spending without a category: name, "$410 of $600", and a thin bar (spent ÷ planned, capped, one colour). Rows with nothing planned and nothing spent are left out of this card (they still show in Edit plan). Edit plan stays under the card for anyone who can edit (S6.5 D-4).

### D-5. Request card slot (FC-14; DVP "request card slot")
A `RequestCard` component placed between the header block and Categories that renders nothing for now. S7.5 fills it (BACKLOG S7.5 AC1: "Home shows the request card"). No purchase request is read here.

### D-6. States (AC4)
Every state has words, none is blank: loading (the screen's loading state), error ("Couldn’t load this budget. Check your connection and try again." with Try again), no budgets ("You don’t have a budget yet."), not set up (S6.5 words), a set-up month with no plan and no spending ("Nothing planned for this month."). Home reads again each time it comes into view (already so) and after a pick.

### D-7. Phone logic (`lib/periods.ts`, extended; `lib/home.ts` new)
- `lib/home.ts`: `budgetLabel`, `sortBudgetsForPicker`, `pickDefault`, `spentByCategory(rows)`, `leftToSpend(planned, spent)` → `{ amount, over }`, `usedShare(spent, planned)`, `daysToGo(endDate, today)`, `categoryRows(planRows, spent)`, `loadSpending(client, periodId)` reading `period_spending`, and `HOME_TEXT`.
- `loadBudgetHome` takes the picked budget id (default own) and reads the caller's role with `my_person()` (B-3; this replaces S6.5's owner-role check, with a test), the household's time zone, and returns the budgets list for the picker with the rest.
- `components/BudgetHome.tsx` gains the header block, picker chips and categories card; `app/home.tsx` passes the label to the title row and the budget id to "+".

### D-8. Tests
- pgTAP `s6_2_home.test.sql`: sums by period and category for expenses only; income, deleted transactions and dates outside the period are left out; no-category spending is one row with a null category; an other adult, the other parent with visibility off and someone from another household get no row for a budget they can't view (AC3, TC-6.2-3); a parent sees a child's rows; an archived budget gives no row; the view has no write grant. Break checks for each filter.
- Unit tests for every function in D-7 (labels, order, default, left to spend and over, share capped, days to go at month end, rows with no category, loading with a fake client including errors).
- Repo check: the design checks already run on the new files.

### D-9. No new build
No native change; the app runtime fingerprints stay as they are (checked before the PR). Nothing reaches the phones until the holding branch goes to dev.

### D-10. Not built here
Pace colours and "On pace" (extra 3); the request card's content and the approvals badge (S7.5); child home (S7.1); adding or editing transactions (S6.3); the transactions list (S6.4); household totals (S6.6).

## Acceptance checks
| AC | How it's met | Test |
|---|---|---|
| AC1 Home matches Main: left to spend, spent against planned per category, the period | D-1, D-3, D-4 | unit (D-7) + pgTAP sums |
| AC2 Picker lists only visible budgets | D-2 (`my_budgets()`) | unit (order, labels) + existing pgTAP on `my_budgets()` |
| AC3 A budget they can't see returns nothing by any route | D-1 (security invoker view) | pgTAP s6_2 |
| AC4 Empty, loading and error states have words | D-6 | unit |
