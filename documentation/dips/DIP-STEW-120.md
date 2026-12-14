# DIP — STEW-120 (S11.4): Leftover to savings

| Field | Value |
|---|---|
| Story | STEW-120 / S11.4 Leftover to savings (E11). Batch 4. |
| DIP ID | DIP-STEW-120 |
| Author | Persona 5 (Forge v3) |
| Date | 2026-12-14 |
| Readiness | For the reviewer. **Money and data change**: one migration (a small table and one function), one Home card. Five choices with defaults. |
| Sources | Backlog S11.4; S6.5 periods; S6.8 `move_goal_money` and `transfer_id` (migration 20261213200000_goal_moves); S6.x main spending account (20261213140000_accounts); DIP-STEW-149 D-3 (Left to spend counts Money out only); `private.can_edit_budget`; mobile `lib/home.ts`, `components/BudgetHome.tsx` |

## Today
- Each budget has monthly periods (S6.5). My budget shows **Left to spend** = planned Money out − spent for the current period (DIP-STEW-149 D-3).
- A budget's money lives in balance records: accounts (one is the **main spending** account), savings and goals. `move_goal_money` moves money between an account and a goal as two linked entries sharing a `transfer_id`; a move is not spending, is not checked against a child's daily limit, and neither half can be changed by a client.
- Nothing offers to move what was left at the end of a month.

## Decisions
- **D-1. What "left" means (AC1, B-1).** For the period that ended most recently: planned Money out (budget lines in Money out categories) − spent (live expense entries in the period, moves left out). This is the same figure Left to spend showed on the period's last day. Only a positive amount counts.
- **D-2. When the card shows (AC1, B-4).** On My budget for a budget, during the current period, when all hold: the period just before it has money left (D-1); nothing has been moved for that period yet (D-4); the person can edit the budget; the budget has a main spending account and at least one live savings account or goal. Only the most recent ended period is offered; older ones are not.
- **D-3. The card.** Title "Last month left {amount}". One line: "Move it to savings so it keeps growing." A picker of the budget's savings accounts and goals (the first is chosen), an amount box filled with the full leftover (they may lower it), **Move** and **Not now**. After a move the card says "Moved {amount} to {name}" until the page is left, then stays gone for that period.
- **D-4. The move, once (AC2).** New function `move_leftover(p_period_id, p_to_id, p_amount)`, security definer, on the server:
  - money leaves the budget's **main spending account** and arrives in the chosen savings account or goal (B-2), as two entries sharing a new `transfer_id`, dated today in the household time zone, described "Leftover from {Month} to {name}" and "Leftover from {Month}". The existing rules then apply: not spending, no daily-limit check, neither half can be changed;
  - a new table `leftover_moves` (period_id **unique**, household_id, budget_id, transfer_id, amount, moved_by, created_at) records it in the same statement. A second tap, a retry or a second phone hits the unique key and gets `already_moved`, so the transfer is created once (B-3);
  - both balances update through the existing `balance_record_totals` view.
- **D-5. Refusals (AC3).** The function raises, and saves nothing, when: the caller can't see the budget (`not_allowed`, saying nothing of other households); the caller can see but not edit it (`not_allowed`), which covers a parent looking at another adult's budget, at an 18+ child's budget, or at a child's budget the parent can't edit; the period isn't the most recent ended one (`period_not_offered`); the amount is not positive or has more than 2 decimals (`amount_invalid`); it is **more than what is left** (`amount_too_large`, worked out again on the server, never taken from the phone); it is more than the main spending account holds (`not_enough_in_account`, D-9 3); the destination isn't a live savings account or goal in the same budget (`savings_unavailable`); there is no main spending account (`no_spending_account`); the budget is archived or deleted (`budget_unavailable`); it was already moved (`already_moved`).
- **D-6. Who reads `leftover_moves`.** Row security: select for anyone who can view the budget (`can_view_budget`), so the card knows a move was made. No insert, update or delete grant: only the function writes it. Columns read by the phone are added to the client-reads list.
- **D-7. Not now (B-5).** Hides the card on this phone for that period only, kept on the device (no data, no server call). It comes back on another phone.
- **D-8. History.** No new history kind: the two entries are normal entries, already visible in Entries and History's "entry" lines.
- **D-9. Reviewer conditions (approved with B-1 to B-5 all (a)).**
  1. `move_leftover` follows the definer rules: `search_path = ''`; the caller's person comes from `private.current_person()` inside the function (moved_by is never a parameter); the edit check is `private.can_edit_budget` on the period's own budget; execute is revoked from public and anon and granted to authenticated only.
  2. The leftover counts only live budget lines in Money out categories and live expense entries. Deleted lines and entries, transfers and Money in categories are left out.
  3. Cash guard: refuse with `not_enough_in_account` when the amount is more than the main spending account's current balance. pgTAP covers it.
  4. The `leftover_moves` row is inserted first, then the two entries, all in one transaction, so a unique-key failure saves nothing. The period row is locked (`for update`). pgTAP checks that a failed call leaves no half-made transfer.
  5. The phone shows each refusal in plain words, never the raw code.

## Scope
- Migration `20261215100000_leftover_moves.sql`: table, row security, `move_leftover`, grants. pgTAP `stew120_leftover.test.sql`.
- Shared generated types.
- Mobile: `lib/leftover.ts` (+ tests), a card in `components/BudgetHome.tsx`, Not now stored with the existing device storage helper. No web screen, no native module. **Fingerprint unchanged**; ships over the air once dev is merged.

## Tests
- pgTAP: owner moves part and all of the leftover, both balances change by the amount, one transfer pair with one `transfer_id`; second call `already_moved`; more than left refused; zero, negative, 3 decimals refused; a parent on another adult's budget, on an 18+ child's budget, or on a child's budget with no edit, refused; other household reads as `not_allowed`; current or older period refused; an account (not savings/goal) or a record in another budget refused; no main spending account refused; client can't insert into or update `leftover_moves`; the move is left out of period spending and the daily limit; a kid under 18 can move in their own budget.
- Unit: leftover figure (Money in left out, moves left out, negative gives none), when the card shows, amount checks, error words for each refusal, Not now per period.
- Phone tap (owner): with last month's plan above its spending, My budget shows the card; Move puts the amount in the savings goal and the card goes; Accounts shows the main account lower and the goal higher by the same amount.

## Choices for the reviewer
- **B-1. What counts as left.** (a) Planned Money out − spent, the month's Left to spend (D-1). (b) Money in − money out for the month (cash actually left). **Default: (a)**: it is the figure people already see, and it works for budgets with no income entered.
- **B-2. Where the money comes from.** (a) The budget's main spending account. (b) Let the person pick any account. **Default: (a)**, one less choice on a small card.
- **B-3. How many moves per month.** (a) One move per ended period, any amount up to what's left. (b) Several moves until the leftover is used up. **Default: (a)**: it makes "created once" a database rule.
- **B-4. How long it is offered.** (a) Through the whole current period. (b) The first 7 days only. **Default: (a).**
- **B-5. Not now.** (a) Hide on this phone for that period (D-7). (b) Store it on the server so it hides on every phone. **Default: (a)**, no new data.
