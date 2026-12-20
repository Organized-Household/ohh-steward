# DIP-STEW-168: Holding accounts and moving money between any two accounts

| | |
|---|---|
| Story | STEW-168 (owner, Dec 18: Wardrobe, Auto Maintenance, Celebration accounts that money is moved into regularly and spent from when the time comes) |
| Risk | Money and a migration. DIP needed. |
| Readiness | Approved Dec 20, 2026 by the reviewer: B-1 (a), B-2 (a), B-3 (a). Reviewer addition: a test that spending paid from a Holding account still counts toward a child's daily limit. |

## Business intent

A family sets money aside in named places (Wardrobe, Auto Maintenance, Celebration), moves money
into them from the Spending account during the year, and pays from them when the time comes.
Moving money between two of a budget's own accounts is not spending.

## What exists today

- `balance_records.kind` is `account` (shown as "Spending"), `savings` or `goal`. Add spending can
  already pay from a savings record, so paying from Wardrobe works today.
- The only moves are goal moves (`move_goal_money`, an account or savings record and a goal) and
  leftover moves (`move_leftover`, month's leftover into savings or a goal). Both write two linked
  entries sharing a `transfer_id`; neither half is spending (`period_spending` and the daily limit
  leave them out), and clients can't change either half (`transfer_locked`).
- STEW-167 lets goal moves be changed or deleted (`change_goal_move`, `set_goal_move_deleted`).

So the gap is a way to move money between two non-goal accounts, and calling the savings kind a
holding account on screen.

## Decisions

- **D-1 Holding accounts are the savings kind.** No new kind and no data change. On screen the
  kind's label becomes "Holding" with the hint "Money set aside for something that comes up, like
  Wardrobe or car maintenance." Existing savings records become holding accounts as they are.
- **D-2 One move between any two accounts.** New `public.move_money(p_from uuid, p_to uuid,
  p_amount numeric)`, security definer, empty search_path, `authenticated` only. Both records live,
  in the same live budget, different, each `account`, `savings` or `goal`. Who: `can_edit_budget`,
  checked as in `move_goal_money` (`can_view_budget` first, so another household learns nothing).
  Writes two linked entries with one `transfer_id`, dated today in the household's time zone:
  the expense on `p_from` ("Moved to <to>"), the income on `p_to` ("Moved from <from>"). Same
  amount rule as goal moves (`amount_invalid`). Errors: `not_allowed`, `budget_unavailable`,
  `account_unavailable`, `move_same_account`, `amount_invalid`, `goal_balance_too_low`.
- **D-3 Goals never go below zero; accounts follow today's rule.** A move out of a goal can't be
  more than it holds (as Take out). Moves out of a Spending or Holding account aren't checked
  against its balance, the same as Put in and ordinary spending today (B-1).
- **D-4 Not spending.** The halves carry `transfer_id`, so the month's plan, spending totals and
  the daily limit leave them out with no change to those functions. Locks: the goal row (if any)
  first, then both records by id order, so two moves can't race a goal below zero.
- **D-5 Change or delete a move.** STEW-167's functions widen to every move made by Put in, Take
  out or Move money: `private.lock_goal_move` becomes `private.lock_move` (either side may be any
  of the three kinds; a leftover move stays fixed), and the goal-below-zero check applies to
  whichever side is a goal. `change_goal_move` and `set_goal_move_deleted` keep their names and
  behaviour for goals (the phone already calls them), and the same rules now cover account moves.
  New descriptions on an empty note follow the move's kind ("Moved to/from" for account moves).
- **D-6 Phone.** Accounts screen: a "Move money" button on each budget the person can edit opens a
  panel (From, To as chips of the budget's live accounts, holding accounts and goals; amount).
  Transactions: a move's entry opens the same change/delete panel as on a goal (amount, date,
  note, Delete with Undo); leftover moves stay untappable. The Goal screen keeps Put in / Take out.
- **D-7 History.** A parent's move or change in a child's budget writes `child_budget_edit` rows,
  as for goal moves today. No new history kind.

## Choices for the reviewer

- **B-1 Balance check on Spending and Holding accounts.**
  - (a) None, as today for Put in and spending. **Pick.** A check only on moves would refuse a move
    that spending the same money would allow.
  - (b) Refuse a move that takes an account below zero (`not_enough_in_account`).
- **B-2 The kind's label.**
  - (a) "Holding". **Pick.** The owner's word in STEW-168 and STEW-172.
  - (b) Keep "Savings".
- **B-3 Change and delete for account moves.**
  - (a) In this story (D-5, D-6). **Pick.** Otherwise a wrong move can only be fixed by moving it
    back, which the owner asked to avoid for goals in STEW-167.
  - (b) A later story.

Not in this story: a regular set-aside ("move $50 to Wardrobe every month"), which can build on
`move_money` later, and moves between two different budgets.

## Tests

- pgTAP `stew168_move_money`: move between Spending and Holding both ways; to and from a goal (goal
  never below zero); refusals (same record, other budget, archived record or budget, goal or
  account of another household, amount rule); who (owner, parent for under 18, not 18+ signed-in
  child's parent, not other adult, not another household); halves left out of `period_spending`
  and the daily limit; change and delete of an account move with STEW-167's functions; leftover
  moves still fixed; every move's halves match; grants and security definer.
- Phone unit tests for the Move money panel, the label, and the Transactions edit panel.
  `database.types.ts` updated.

## Build notes

1. `private.lock_goal_move` is replaced by `private.lock_move` (either side may be any of the three
   kinds); `private.check_move_goals` and `private.move_texts` hold the goal check and the automatic
   words. The STEW-167 pgTAP now names `lock_move` in its grant and owner checks.
2. A move's earliest day: the goal's first day when one side is a goal (as STEW-167), otherwise the
   newer account's. The phone's calendar on Transactions stops only at today; the database answers
   `date_invalid` for an earlier day.
3. Transactions reads `leftover_moves.transfer_id` (already granted, STEW-167) so leftover moves
   stay untappable; a deleted move shows Restore there, which is the Undo.
4. Reviewer addition: pgTAP shows a child's spending paid from a Holding account is marked over the
   daily limit, while the moves into it are not.
