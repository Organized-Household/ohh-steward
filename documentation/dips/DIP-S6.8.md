# DIP — S6.8 Savings goals

| Field | Value |
|---|---|
| Story | S6.8 (Epic E6 Budgets, records and transactions), Backlog Rev 2 |
| DIP ID | DIP-S6.8 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-13 |
| Readiness | Approved by the reviewer Dec 13, 2026 with B-1 (a), B-2 (a), B-3 (a), B-4 (a) and three additions, folded into B-1 (a) and D-9: (1) `move_goal_money` also refuses when the goal's budget is archived or deleted (`budget_unavailable`), with a pgTAP refusal and a break check; (2) both moves lock the goal row, and a take-out equal to the balance followed by a take-out of 0.01 is refused; (3) `transfer_locked` blocks every client update, a soft delete or restore included, while the function's own inserts work. Story 6 of 10 in the holding branch `stories/family-testing` (owner, Dec 13). Builds on S2.2 (`balance_records` kind `goal` with `target_amount`, `target_date`; `balance_record_totals`), S2.3 (daily limit in `set_transaction_approval`), S2.6 (history), S6.2 (`period_spending`), S6.3 (entry form, `todayIn`), S6.4 (Transactions list) and S6.7 (accounts, main spending account). Needs no Stripe. **One migration** (B-1). |
| Sources | BACKLOG.md S6.8 (ACs 1–4; out of scope: Leftover to savings, extra 4); PSDD FC-20 ("a savings account with target amount and optional date; progress ring or bar; put in and take out; history"), J12, §6 decision "Savings goal = its own account"; DVP row 22 (1. goal = savings record with target and optional date; 2. progress = balance ÷ target; 3. put in, take out, history), TC-6.8-1 to TC-6.8-4; ATD §3.2 (`balance_records`, `balance_record_totals`), §3 line 138 (`transfers` named for S11.4, "not built early"); Execution Manifest §1.1, §5.3; migrations 20261212062200 (`balance_records_goal_target`, `balance_record_totals`), 20261212064000 (`set_transaction_approval`, `transactions_source_rules`), 20261212070500 (grants: clients may insert `kind`, `target_amount`, `target_date` on `balance_records`; policies read `can_view_budget`, insert and update `can_edit_budget`), 20261212073000 (`transactions_audit`, `balance_records_audit`), 20261213180000 (`period_spending`); DIP-S6.1 D-2 (Menu row "Savings goals", everyone); DIP-S6.7 (goals left to S6.8; `pickableAccounts`); mockup Goal |

## What already exists
- `balance_records` already has kind `goal`, and a check that a goal has a `target_amount` (above 0, at most 1,000,000) and that only a goal has a `target_date`. Clients may insert all of these columns; insert needs `can_edit_budget`. So **AC1's "a savings account with that target is created" needs no database change**: the phone inserts a `goal` row.
- `balance_record_totals` gives each record's current balance (opening + income − expense, deleted rows left out), with the caller's rights.
- `transactions_audit` and `balance_records_audit` record a parent's writes in a child's budget.
- On the phone: `my_budgets()` with `can_edit`, `todayIn`, `formatSigned`, `pickableAccounts` (accounts and savings, not goals, so Add spending never offers a goal), the Transactions list, and a Menu row "Savings goals" that says "Coming soon". `react-native-svg` is already installed (lucide), so the ring needs no new native module.

What is missing: a way to move money between spending money and a goal (AC2, AC4), the Goals list, the New goal form, the Goal screen, and tests.

**The gap:** there is no transfer today. If a put-in were saved as an ordinary expense on spending money plus income on the goal, it would (1) count as spending on Home (`period_spending` counts every live expense) and (2) for a child, go through the daily limit and could be marked "Not approved". Neither is right for saving. B-1 asks how to fix that.

## Blocking Questions / Decisions Required

No question for the owner. Four questions for the reviewer.

### B-1. How a put-in and a take-out are saved (reviewer)
- **(a) Recommended:** one migration, `20261213200000_goal_moves.sql`:
  1. `transactions.transfer_id uuid` (nullable, indexed). **Not granted** to clients, so nobody can tag an ordinary expense as a move to dodge the daily limit or Home's spent.
  2. `public.move_goal_money(p_goal_id uuid, p_account_id uuid, p_amount numeric, p_direction text)` returns the new `transfer_id`. Security definer with `search_path = ''`, execute for `authenticated` only. It checks, and refuses with a named P0001 error: the caller can edit the goal's budget (`can_edit_budget`, so a viewer, another household and an 18+ child's budget seen by a parent are refused); the goal is kind `goal` and the account is kind `account` or `savings`, both in the same budget, live (not archived, not deleted); `p_direction` is `in` or `out`; the amount is above 0 and at most 1,000,000. It locks the goal row (`for update`) and, for `out`, refuses `goal_balance_too_low` when the amount is more than the goal's current balance (**AC4**; equal is allowed). Then it inserts two rows with the same `transfer_id`, dated today in the household time zone, source `manual`: an expense from where the money leaves and income where it arrives (**AC2**: both balances change). Descriptions: "Put in from {account}" / "Put into {goal}" and "Taken out to {account}" / "Taken out of {goal}". The existing triggers still set added by and changed by, and still record a parent's move in a child's budget.
  3. `period_spending` leaves out rows with a `transfer_id` (a move isn't spending), and `set_transaction_approval` skips the daily limit for them.
  4. A trigger refuses any client update to a row with a `transfer_id` (`transfer_locked`), so half of a move can't be changed or deleted alone. Undoing a move is not an AC (D-8).
  - The ATD names a `transfers` table for extra S11.4 ("not built early"). This adds only the link column; S11.4 can add its table and point the same column at it.
- (b) Build S11.4's `transfers` table now (from, to, amount, date) with the two rows pointing at it. Same behaviour, more schema than the ACs need, and it pulls part of an extra forward.
- (c) No migration: save two ordinary entries. Home's spent would rise when a child saves, and a put-in over the daily limit would show "Not approved". Not recommended.

### B-2. Where the money comes from and goes to (reviewer)
AC2 says "from spending money".
- **(a) Recommended:** the budget's live main spending account is chosen first. When the budget has more than one live account or savings, chips let the person pick another one in the same budget. A goal never moves money to another budget (same currency, same rules).
- (b) The main spending account only. A parent's or an other adult's budget may have no main spending account, and then they couldn't put in at all.

### B-3. A put-in larger than the spending money balance (reviewer)
- **(a) Recommended:** allowed. No AC asks for a limit, and Add spending already lets an account go below zero (Standing Rule). The Goal screen shows the account's balance beside its chip, so the child can see it.
- (b) Refuse it too, like AC4. It adds a rule the ACs don't ask for.

### B-4. Where goals are listed and created (reviewer)
- **(a) Recommended:** the Menu row "Savings goals" (already in the mockup Menu, for everyone) opens a **Goals** screen: budget chips (as on Transactions, only budgets the person can view, their own first), then each goal as a card with its name, "$86 of $150", a thin bar and "Reached" when done; "New goal" for people who can edit that budget. A tap opens the Goal screen.
- (b) Show goals inside Accounts. S6.7 kept Accounts to accounts and savings, and the Menu already has a Savings goals row.

### D-1. The Goals list (B-4)
Live goals only (not archived or deleted), sorted: not reached first, then by name. Empty: "No savings goals yet." plus "New goal" for editors. Read-only for people who can only view.

### D-2. New goal (AC1)
A form with Name (1–60 characters, as accounts), Target (above 0, at most 1,000,000, in the budget's currency) and an optional "By" date: "Add a date" starts one month from today, and ‹ › move it one month at a time (no date in the past). Save inserts a `balance_records` row: kind `goal`, opening balance 0, `target_amount`, `target_date` or null. Then it opens the new Goal screen. The database refusal messages are the ones S6.7 uses.

### D-3. The Goal screen (AC1, AC2, AC3; mockup Goal)
- Back button and "Savings goal" app bar.
- A card with a progress ring (`react-native-svg`, theme colours only) of balance ÷ target, capped at full; the saved amount large in the centre with "of $150" under it; the goal's name; then "$64 to go" or, when the balance is at or over the target, **"You reached your goal!" (AC3)**; then "By March 13, 2027" when there is a date.
- Two buttons for editors: "Put in money" (primary) and "Take money out" (secondary). Each opens a panel on the screen: amount, the account chips (B-2) with each balance, Save and Cancel. "Take money out" refuses on the phone first when the amount is more than the goal's balance ("You can't take out more than this goal has: $86.00."), and the database refuses it anyway (AC4).
- The mockup's line "This goal is its own savings account. Money here isn't part of your spending money."
- History: the goal's entries, newest first, at most 20: what ("Put in from Spending money"), date and signed amount; then "Started this goal" with the date it was made.
- Read-only for viewers: no buttons, the rest the same.

### D-4. Moves elsewhere in the app
- Transactions (S6.4) lists both halves of a move like other entries, but a move is not tappable and has no Delete, because it can't be edited (B-1 (a) 4). Its middle line reads "Savings goal move · {account}".
- Home's spent doesn't change after a move (B-1 (a) 3). Account balances on Accounts do change.

### D-5. Menu
"Savings goals" gets its address (`/goals`). No other Menu change.

### D-6. Phone logic (`lib/goals.ts`, new)
Text, validation (`goalNameError`, `targetFrom`, `amountFrom`), `progress` (ratio, saved, left, reached), `stepTargetDate`, `loadGoals`, `loadGoal` (goal, balance, history, accounts with balances, `canEdit`), `addGoal`, `moveMoney` (calls the function; maps `goal_balance_too_low` to the AC4 message, a refusal to "You can't change this goal.", other errors to "Couldn't save. Try again."). Screens `app/goals.tsx`, `app/goal.tsx`, `app/new-goal.tsx`.

### D-7. States
Loading, failed with Try again, not found or not allowed ("This goal isn't available."), saving (buttons disabled), and the same signed-out handling as other screens.

### D-8. The database change (B-1 (a))
As B-1 (a), nothing else. `database.types.ts` gains the column and the function. No change to who can read or edit what: the function only does, in one step, what an editor of that budget can already do with two entries, and adds the AC4 refusal.

### D-9. Tests
- pgTAP `s6_8_goals.test.sql`:
  - AC1: an editor (the child in their own budget, a parent in the household budget, a parent in an under-18 child's budget) can insert a goal with a target and optional date; a viewer, another household's parent and anon can't; a goal without a target is refused (existing check).
  - AC2: a put-in from spending money lowers its balance and raises the goal's by the amount; both rows share one `transfer_id`; Home's `period_spending` is unchanged; a child's put-in over their daily limit stays `not_needed`; a parent's move in a child's budget leaves history rows naming the parent.
  - AC3: a balance at the target shows as reached (balance ≥ target from `balance_record_totals`).
  - AC4: a take-out larger than the goal's balance is refused with `goal_balance_too_low` and nothing changes; an equal take-out is allowed.
  - Refusals: a viewer, another household, anon (no execute), a goal in another budget, an archived account, a non-goal as the goal, a goal as the account, a bad direction, amounts 0 and over 1,000,000; a client can't set `transfer_id` on insert or update, and can't change or delete either half of a move.
  - Break checks: each rule is broken on purpose once and the tests must fail.
- Vitest: `lib/goals.test.ts` (validation, progress and reached, date steps, loading, the function call and its error mapping); Transactions shows moves as not tappable; Menu row address.

### D-10. No new build
JavaScript and database only. `react-native-svg` is already in the app, so the fingerprint stays Android 522c6149… and iOS cbb8d83b…. Phones get nothing until the holding branch goes to dev.

### D-11. Not built here
The mockup's estimate line ("At $8 a week, you'll get there around early February", needs allowance, S7.2) and the "Put in $8" amount (the same); the goal card on the child's home (S7.1); renaming, archiving or deleting a goal and changing its target (no AC); undoing a move; moves between ordinary accounts and Leftover to savings (extra S11.4); the History viewer (extra S11.2).

## Acceptance checks
| AC | How it's shown |
|---|---|
| 1 | pgTAP AC1; `goalNameError` and `targetFrom` unit tests; on the phone, Menu → Savings goals → New goal opens the Goal screen |
| 2 | pgTAP AC2 (both balances, Home's spent unchanged, no daily-limit flag, history); `progress` unit tests; on the phone, Put in money moves the ring and the "to go" line |
| 3 | pgTAP AC3; `progress` reached tests; the Goal screen shows "You reached your goal!" |
| 4 | pgTAP AC4 (refused, nothing changes); `moveMoney` error mapping; the phone refuses first and shows the message |
