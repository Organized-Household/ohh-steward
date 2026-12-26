# DIP — STEW-199: Members can delete a savings goal and choose where its money goes

| Field | Value |
|---|---|
| Story | STEW-199 (Dec 26). Joseph: "The family members should also be able to delete goals." On the money: "It should be a question when deleting the savings goal. Do you want to put the money from this goal account to the accounts it came from?"; the two choices and Cancel: "Yes, that works". Warnings: "can we please provide the user with warnings telling them what's happening before they give their confirmation". Go Dec 26 ("Go ahead."). Batch 7. |
| Author / date | BHong, 2026-12-26 |
| Readiness | **Approved** by the reviewer Dec 26 with B-1 (a), B-2 (a) and three conditions: (1) money in the goal but no live Spending or Holding account: no pickers, "Bike fund still has $15.00, and there's no account to move it to. Restore or add an account first." with only Close; (2) a parent deleting a child's goal sends the child a notice naming the parent, the goal and where the money went (not when the child deletes their own); (3) if the amounts changed since the preview, `delete_goal` refuses with `goal_changed` and the phone reloads the preview. **Money + data + migration.** |
| Sources | A goal is a `steward.balance_records` row of kind `goal`; money gets in and out only by moves: two linked `transactions` halves with one `transfer_id` (`move_money`, STEW-168; leftover moves, S5.x). A goal never goes below zero (`private.check_move_goals`). Who may change a budget: `private.can_edit_budget` (own budget; parents on children under 18 and the shared budget; 18+ read-only for parents). Today a goal can't be deleted by anyone. |

## Decisions
- **D-1. Who.** Anyone `can_edit_budget` allows on the goal's budget: members their own goals (children too), parents for children under 18 and the shared household budget. 18+ members' goals are theirs alone.
- **D-2. Read first: `steward.goal_delete_preview(p_goal uuid)`** (security definer, `can_view_budget` + `can_edit_budget`, read-only) answers the goal's name, its balance, and "back where it came from": one row per live Spending or Holding account of the same budget with its net amount moved in (moves in minus moves out, live entries only, leftover moves included), and a `rest` = balance minus those amounts. `rest` covers money with no live source: the goal's opening balance, or a source account that was archived. Net amounts are capped so they never add up to more than the balance (newest moves first).
- **D-3. Delete: `steward.delete_goal(p_goal uuid, p_mode text, p_to uuid default null)`**, one transaction, goal and every account it writes locked in id order:
  - `p_mode = 'sources'`: one move back to each source for its amount; `rest` (if any) goes to `p_to`, which is then required (`rest_needs_account`).
  - `p_mode = 'one'`: one move of the whole balance to `p_to`.
  - `p_to` must be a live Spending or Holding account of the same budget (`account_unavailable`). Moves use the move texts ("Taken out to Chequing" / "Taken out of Bike fund"), dated today in the household's time zone.
  - Then the goal is soft-deleted (`deleted_at = now()`), only when its balance is exactly 0 (`goal_not_empty` otherwise). Its history stays; it drops out of every list. Nothing is hard-deleted.
  - The amounts are worked out again inside the transaction, never taken from the phone.
  - Refusals: `not_allowed`, `budget_unavailable`, `goal_unavailable`, `account_unavailable`, `rest_needs_account`, `mode_invalid`.
  - Audit: the existing history triggers record the moves and the delete with who did it.
- **D-4. Phone (Goal screen):** a "Delete goal" button for whoever may (D-1). It opens:
  1. With money in the goal, the question: **"Where should the $15.00 in Bike fund go?"** Choices: **"Back where it came from"** (lists each account and amount, and the rest if any with an account picker: "$5.00 didn't come from an account. Put it in:") and **"All into one account"** (account picker). **Cancel** keeps the goal.
  2. The warning (Joseph, Dec 26), then the confirm. Wording:
     - Title: **"Delete Bike fund?"**
     - "Bike fund is in AJ's budget and has $15.00."
     - "The money moves first: $10.00 to Chequing and $5.00 to Allowance." (or "All $15.00 moves to Chequing.") With no money: "It has no money in it."
     - "Then the goal is deleted. Its past entries stay in History, and it can't be brought back."
     - Buttons: **"Delete Bike fund"** (danger) and **"Cancel"**.
  3. Done: "Bike fund deleted. $15.00 moved back." and back to Goals.
- **D-5. Accounts screen** shows the same button on a goal's card? No: delete lives on the Goal screen only.

## Choices
- **B-1. Money with no live source (opening balance, archived source).** (a) The person picks an account for it (D-2, D-3). (b) It goes to the budget's main spending account. **Default: (a)**: not every budget has a main spending account, and nothing moves where the person didn't say.
- **B-2. Can a deleted goal come back?** (a) No (soft-deleted, history kept). (b) Add Restore later. **Default: (a)**; the warning says so.

## Tests
- pgTAP: preview amounts with moves in/out, leftover move, archived source and opening balance (rest); sources mode makes one move per source + rest to `p_to`, goal balance 0 and deleted; one mode; rest without `p_to` refused; `p_to` in another budget / archived / a goal refused; child deletes own goal; parent deletes under-18 child's goal; parent refused on 18+ member's goal; other household refused; empty goal deletes with no moves; deleted goal can't be moved into.
- Phone unit: who sees the button; choice and warning texts for both modes, rest picker, zero balance; error messages.

## Smoke test for Joseph
1. As a parent, open AJ's Bike fund, tap Delete goal, pick "Back where it came from": read the warning, tap "Delete Bike fund".
2. The money shows back in the accounts it came from; Bike fund is gone from Goals and Accounts; History shows the moves with your name.

## Build notes
- Migrations `20261226020000_goal_deleted_kind.sql` (notice kind on its own) and `20261226020100_goal_delete.sql`: `private.goal_sources`, `private.goal_for_delete`, `private.goal_balance`, `private.goal_delete_view` (preview JSON with `has_account` and a `fingerprint` = md5 of balance and sources), `steward.goal_delete_preview`, `steward.delete_goal(p_goal, p_mode, p_to, p_fingerprint)`, `private.goal_delete_move`. `delete_goal` locks the goal and every account of the budget in id order, recomputes the view and refuses `goal_changed` when the fingerprint differs (condition 3).
- Notice `goal_deleted` payload: goal_name, budget_id, deleted_by, deleted_by_name, balance, moves [{name, amount}] (condition 2). Phone words: "Bike fund was deleted" / "Ana deleted your goal Bike fund on Dec 26. Its money moved to Chequing ($10.00) and Allowance ($5.00)."
- Phone: `lib/goal-delete.ts`, `components/GoalDeletePanel.tsx`, Delete goal on the Goal screen; after a delete the Goals list shows "Bike fund deleted. $15.00 moved back." The shared Button gets a `danger` style (warn background, card text; reviewer's ask), used on the confirm.
