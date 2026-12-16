# DIP-STEW-167: Edit or delete money put into or taken out of a goal

| | |
|---|---|
| Story | STEW-167 (owner's ask, Dec 16, 2026: "Money you put in and take out in Goals needs to be editable as well") |
| Risk | Money and a migration. DIP needed. |
| Readiness | Approved Dec 16, 2026 by the reviewer: B-1 (a), B-2 (leftover moves stay fixed), B-3 (no period lock). |

## Business intent

A Put in or Take out on a goal is fixed today. A wrong amount or date can only be fixed by making
the opposite move, which leaves two wrong-looking entries. People who may move money on a goal
can now open one of its moves and change the amount, date or note, or delete it.

## How goal moves work today (what this builds on)

- `public.move_goal_money(goal, account, amount, 'in'|'out')` (S6.8, security definer) writes
  **two linked entries** with one `transfer_id`: an expense where the money leaves and income
  where it arrives. Descriptions are automatic ("Put into Bike" / "Put in from Wallet").
  `occurred_on` is always today.
- Who: `private.can_edit_budget(goal's budget)`, the same rule as the `transactions_update`
  policy for ordinary entries: the budget's owner, and a parent for a child under 18. A parent
  can't edit an 18+ child's budget; other adults and other households can't.
- Guards when making a move: amount above 0, up to 1,000,000, 2 decimals; a take-out can't be
  more than the goal holds (`goal_balance_too_low`); the goal row is locked so moves on one goal
  run one at a time. **No account cash check** on a put-in (only `move_leftover` has
  `not_enough_in_account`).
- `private.refuse_transfer_change()` raises `transfer_locked` on any client update to either
  half, soft delete included. Moves are left out of spending (`period_spending`) and the daily
  limit.
- `public.move_leftover` (STEW-120) also writes linked halves into a goal, and records the month in
  `leftover_moves` so it moves once.
- Periods have **no lock**: ordinary entries in ended months stay editable today.
- History: `transactions_audit` writes a `child_budget_edit` row when a parent changes a child's
  budget (any update, including from a definer function, because it reads the caller's claims).
  A person's own edits aren't recorded, as for every other entry.

## Decisions

- **D-1 Two functions, one migration.** Clients stay locked out of both halves (`transfer_locked`
  stays). New security definer functions, `authenticated` only:
  - `public.change_goal_move(p_transfer_id, p_amount, p_occurred_on, p_note)` updates both halves
    together.
  - `public.set_goal_move_deleted(p_transfer_id, p_deleted boolean)` sets or clears `deleted_at`
    on both halves together (delete, and Undo).
  The trigger lets them through because `current_user` inside a definer function is the owner,
  not `authenticated`.
- **D-2 Which moves.** Only moves made by Put in / Take out on a goal: the `transfer_id` must have
  exactly two live (or, for Undo, two deleted) halves in one budget, one on a goal and one on an
  account or savings record, and **no `leftover_moves` row**. Anything else raises `move_unavailable`.
- **D-3 Who.** Same as making a move: `can_view_budget` first (otherwise `not_allowed`, so another
  household learns nothing), then budget live (`budget_unavailable`), then `can_edit_budget`
  (`not_allowed`). The goal and the account must still be live (`goal_unavailable`,
  `account_unavailable`). The goal row is locked first, as in `move_goal_money`.
- **D-4 What can change.** Amount (same rule as making a move, `amount_invalid`), date
  (`occurred_on`: a real day, not after today in the household's time zone, not before the goal was
  created, else `date_invalid`), and the note. The account and the direction don't change; to move
  money from another account, delete and make a new move.
- **D-5 The note.** One note for the move. Empty or unchanged keeps the automatic descriptions.
  Otherwise both halves get the note as their description (trimmed, 1 to 120 characters,
  `note_invalid`), so the account's list and the goal's list read the same.
- **D-6 The goal can't go below zero.** After the change, the goal's balance (from
  `balance_record_totals`, worked out with the new amount or without the deleted halves) must be
  0 or more, else `goal_balance_too_low`. So: a put-in can only be lowered or deleted down to what
  the goal still holds; Undo of a take-out needs the money still in the goal.
- **D-7 Children's goals.** Covered by D-3: a child edits their own goal's moves; a parent edits an
  under-18 child's; nobody else. Moves stay out of spending and the daily limit, so an edit never
  marks anything over the limit. A parent's edit or delete in a child's budget writes two
  `child_budget_edit` history rows (one per half), which History already shows as changes to "an
  entry".
- **D-8 Phone.** On the Goal screen, each entry in the goal's list opens an Edit panel (amount,
  date with the STEW-162 calendar, max today, note), with Save, Delete and Cancel, for people who
  can edit. After Delete, a banner offers Undo. The Transactions screen keeps moves untappable.
- **D-9 Errors to messages.** Each raised code maps to a short message; anything else is "Couldn't
  save. Check your connection and try again." No new table, no change to who can read what.

## Choices for the reviewer

- **B-1 Account cash guard.** Making a put-in has no check that the account has the money.
  - (a) Keep it that way for edits too (the same as making a move). **Pick.** An account can
    already go below zero from ordinary spending; a new guard on edits only would refuse a fix
    that making the move again would allow.
  - (b) Add `not_enough_in_account` to edits that take more from the account (a bigger put-in, or
    deleting a take-out).
  - (c) Add it to both making and editing (changes today's Put in behaviour).
- **B-2 Leftover moves.** Keep them fixed (D-2). **Pick.** Changing one would break the "planned
  minus spent" check and the once-per-month record. Alternative: allow delete only, which frees the
  month to move again.
- **B-3 Period lock.** None today for any entry. **Pick: none for moves either**, so moves follow
  ordinary entries. Say if ended months should be read-only (that would be its own story for all
  entries).

## Tests

- pgTAP `stew167_goal_move_edit`: change amount, date and note on both halves together; delete and
  Undo both halves; who may (child own, parent under 18, not parent 18+, not other adult, not other
  household); `goal_balance_too_low` on lowering a put-in or deleting it, and on Undo of a take-out;
  `date_invalid` future and before the goal; `amount_invalid`; `move_unavailable` for a leftover
  move, an ordinary entry and an unknown id; `transfer_locked` still refuses a client update;
  history rows for a parent's edit in a child's budget; grants.
- Phone unit tests for the panel's form rules and the error messages.
- `database.types.ts` updated for the two functions.

## Reviewer conditions (Dec 16)

Both functions are security definer with an empty search_path, run by `authenticated` only; the
goal row and both halves are locked before the balance is read; both halves always keep one amount
and one date (pgTAP checks every goal move); deleted halves stay out of `balance_record_totals`, and
Undo is refused when either half is gone; every raised code maps to a plain message (D-9).

## Build notes

1. A transfer id that matches no entry the caller can see (an unknown id, or an ordinary entry's
   id, which has no transfer id) raises `not_allowed` (42501), not `move_unavailable`, so another
   household learns nothing either way (D-3). The pgTAP file checks the unknown id.
2. The note (D-5): a null `p_note` keeps both descriptions as they are; an empty or blank one puts
   back the automatic text with today's names; anything else goes on both halves. The phone sends
   null when the note is the entry's own text unchanged.
3. The phone reads `leftover_moves.transfer_id` (granted already) to leave leftover moves
   untappable; the b2 client-reads list has the new column.
4. The earliest day an entry can move to is the goal's `created_at` in the household's time zone,
   on the phone and in the database.
