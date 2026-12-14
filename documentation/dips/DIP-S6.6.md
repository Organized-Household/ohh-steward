# DIP — S6.6 Household totals

| Field | Value |
|---|---|
| Story | S6.6 (Epic E6 Budgets, records and transactions), Backlog Rev 2 |
| DIP ID | DIP-S6.6 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-14 |
| Readiness | Approved by the reviewer Dec 14, 2026 with B-1 (a) and B-2 (a). Reviewer notes: the left-out function is security definer, returns only the owner's display name and the reason (no ids, amounts or typed budget names), answers active parents only and returns nothing to anyone else, pinned by pgTAP including its column list; `household_totals` equals the existing per-budget reads for the same month (one pgTAP comparison); turning privacy between parents on or off changes the totals and the left-out list at once (tested through S5.3's switch); the screen renders inside ShellPage and the PR lists the phone taps. Story 14 of family-testing batch 2. Read-only (Execution Safety "Safe, Idempotent: Yes"). Needs no Stripe, no new native module, no new environment variable. |
| Sources | BACKLOG.md S6.6 (ACs 1 to 3; "Intent: One combined view that never leaks a hidden budget"; Screen: Household); PIB O5, §6.4; PSDD FC-18 ("Per category across the budgets the parent can see, with a filter per person and a note for budgets left out"), E6, J6 ("Menu → Household totals; sees totals per category across the budgets this parent can see"), screen table (Household → FC-18); ATD §3.2 (`can_view_budget`, NFR-5 "totals computed in views; refetch on screen focus"); DVP row 28 ("Household totals per category across visible budgets only; filter per person; note for budgets left out; uses RLS-filtered view"), TC-6.6-1 to TC-6.6-3, TC-5.3-2 ("the other parent's budget is not offered or counted; the household budget is"); Execution Manifest §5.3; migrations 20261212062200 (`periods` monthly from day 1, `budget_lines.planned_amount`, `budgets.currency`), 20261212070500 (`can_view_budget`: household budget and children's budgets for a parent, the other parent's only while `parent_visibility`, never an other adult's), 20261213140000 (`my_budgets()`), 20261213180000 (`period_spending`, security invoker); DIP-S5.3 D-4 ("Household totals ... will read only budgets `can_view_budget` allows and say when one is left out"); DIP-S6.1 (menu row "Household totals", parents only); DIP-S6.2 B-1 (spent = expenses only), D-2 (budget labels); mockup "Household" on the Design canvas "OHh Steward mockups"; coordinator note Dec 13 (every new screen through the (app) shell; phone taps in the PR) |

## What already exists
- `private.can_view_budget` already decides which budgets a parent sees: their own, the household budget, every child's, the other parent's only while privacy between parents is off, and never an other adult's.
- `period_spending` (S6.2) already adds up expenses per period and category with the caller's rights, so a budget the caller can't view gives no row.
- `budget_lines` holds each period's planned amount per category, read under the same rule.
- The menu already lists "Household totals" for parents only (S6.1), as "Coming soon".

## Blocking Questions / Decisions Required

No question for the owner. Two for the reviewer.

### B-1. Which budgets the "left out" note counts (reviewer)
AC2 names budgets hidden by the privacy switch. The mockup's note reads "Grandpa's budget is private, so it isn't in these totals.", and Grandpa reads like an other adult, whose budget a parent never sees.
- **(a) Recommended:** count every active person's own budget in the household that this parent can't view: the other parent's while privacy between parents is on, and every other adult's. The note names whose budget it is and never any amount. It matches the mockup and keeps "Every budget you can see" honest.
- (b) Count only the other parent's budget while the switch is on. Matches AC2's words exactly; an other adult's budget is then left out without a word.

### B-2. What the per-person filter does (reviewer)
The mockup shows a row of budget chips (Mine, Mom, Household, Leo) above the totals.
- **(a) Recommended:** the chips are the filter (FC-18 "filter per person"). "All" is picked first; tapping a budget's chip shows only that budget's totals; tapping it again, or "All", goes back to everything. The hero line counts the budgets shown ("Spent so far, 4 budgets").
- (b) The chips open that budget's Home, as the mockup's links do, and the filter is a separate picker. One more control for the same job.

## Decisions (no question needed)

### D-1. One read function (new migration `20261214140000_household_totals.sql`)
`public.household_totals(p_month date)` returns one row per budget and category for that month: `budget_id`, `category_id` (null for no category), `planned`, `spent`.
- `language plpgsql stable security invoker set search_path = ''`. It runs with the caller's rights, so the read rules on `periods`, `budget_lines` and `period_spending` all apply: a budget the caller can't view gives no row by any route (AC1).
- It first checks the caller is an active parent (`private.current_person()` with role `parent`), else raises `not_allowed` with SQLSTATE 42501 (AC3). A `p_month` that isn't a first of the month raises 22023.
- Rows: the month's periods (`start_date = p_month`) of budgets that aren't archived or deleted; planned from `budget_lines`, spent from `period_spending`, joined in full on (period, category) so a category with only a plan or only spending still shows. Spent counts expenses only, as on Home (DIP-S6.2 B-1).
- Revoke from `public, anon`; grant execute to `authenticated`. No change to any table, policy, grant or trigger.

### D-2. The left-out note (B-1)
`public.household_budgets_left_out()` returns `owner_display_name` and `reason` (`privacy_between_parents` or `other_adult`) for each budget the note counts (B-1 a: every active person's own budget in the household, not archived or deleted, that `can_view_budget` refuses for the caller).
- `security definer` (it must see budgets the caller can't), `stable`, `set search_path = ''`. Active parents only; anyone else gets no rows (reviewer note 1). It returns the owner's name and the reason only, never an amount, id, category or typed budget name: the people list already shows these names to every member. A pgTAP check pins its column list.
- Same grants as D-1.

### D-3. The screen (Household, through ShellPage)
New `app/(app)/household.tsx`, opened from the menu (its row becomes ready, address `/household`). It renders inside `ShellPage` like every page. Layout follows the mockup:
- Title "Household totals"; under it "Every budget you can see, added up by category."
- The month: this month in the household's time zone, with ‹ and › to step back and forward between months that have a period on any visible budget (never past this month).
- Budget chips: "All", then each visible budget not archived, labelled as on Home's picker (DIP-S6.2 D-2: "My budget", the household budget's name, else the owner's name), in the same order (B-2 a filters).
- The hero card: "Spent so far, N budgets", the spent total, "of {planned} planned".
- The category card: one row per category with spending or a plan, sorted by spent (largest first), then name: the name, the budgets it came from ("Household, My budget"), and the spent total. Expenses with no category show as "No category".
- The note (D-2): one name "Grandpa's budget is private, so it isn't in these totals."; two names "Mom's and Grandpa's budgets are private, so they aren't in these totals."; more "3 budgets are private, so they aren't in these totals." No note when nothing is left out.
- Budgets in another currency are never added together: if the shown budgets use more than one currency, each currency gets its own hero card and category card. Today every budget is CAD.
- Empty: "Nothing planned or spent this month." Loading and error states as on Home, with "Try again".
- A child or other adult who reaches `/household` by any route sees "Only parents can see household totals." and the phone makes no call (AC3). The menu already hides the row from them (S6.1).
- Refetch when the screen comes into focus (NFR-5).

All adding up happens in `lib/household.ts` as pure functions (rows in, cards out), so it is tested without a phone.

### D-4. No new build
No new native module or dependency. Fingerprints stay the same; the phone gets this as an update.

### D-5. Not built here
Opening a budget's Home from a chip (B-2 b), planned-versus-spent per category on this screen (the mockup shows the total only), and any export or history view.

## Acceptance checks
- AC1: a parent's totals add up exactly the budgets `can_view_budget` allows them (own, household, children's, the other parent's while sharing is on), per category, for the chosen month; the filter shows one budget's totals.
- AC2: with privacy between parents on, the other parent's budget gives no row and the note names them; with it off, their budget is counted and the note is gone. (B-1 a: an other adult's budget is always in the note.) No amount from a left-out budget appears anywhere in either answer.
- AC3: a child and an other adult are refused `household_totals` (42501) and get no rows from the left-out list, and the screen shows the refusal without calling them; a removed person is refused; another household's parent sees nothing of this household.

## Tests
- pgTAP `s6_6_household_totals.test.sql` on invented households: the totals for an owner and a second parent with the switch on and off, against hand-counted sums and against the per-budget reads (`period_spending`, `budget_lines`) for the same month; the privacy switch used through S5.3's update changes the totals and the left-out list at once; the left-out function's exact column list; deleted transactions, income and archived budgets left out; plan-only and spend-only categories; another month; the left-out names with no amounts; every refusal in AC3; a bad `p_month`.
- Vitest for `lib/household.ts` (sums, filter, sort, "from" labels, currency groups, the note's three wordings, empty) and static checks that the screen renders inside ShellPage, refuses non-parents before any call, and that the menu row is ready for parents only.
- Break checks (each must fail a test, then be reverted): drop the parent check in D-1; make D-1 security definer; return an amount from D-2; let D-2 answer a child; count the left-out budget in the phone's total; show the screen's numbers to a child.

## Phone taps for Joseph (collected for the batch check)
1. Menu → Household totals. Check: the month is this month, the chips list the budgets you can see, and the totals look right against each budget's Home.
2. Tap one chip (for example "My budget"). Check: only that budget's totals show. Tap "All" to go back.
3. As the owner, People → Privacy between parents → turn sharing off. Back on Household totals (as the other parent, or with a test parent): their budget is gone from the chips and totals, and the note names it. Turn sharing back on afterwards.
4. Step ‹ to last month and › back.
Everything stays inside the app frame, with the family banner and footer in place.

## Owner steps
None.
