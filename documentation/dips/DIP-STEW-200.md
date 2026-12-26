# DIP — STEW-200: Reset one member's budget (archive every entry at once) with undo

| Field | Value |
|---|---|
| Story | STEW-200 (Dec 26). Joseph: "I need the users to be able to reset on their own if they want to. Perhaps on the Parents level."; "I'm okay with giving the parents access to archive their child's transactions all at once."; on adults: "parents have to ask the 18+ to archive their own account"; undo "until any of what was deleted have been created" (agreed: until a person adds a new entry; automatic entries don't count); "I agree with 'what stays'"; warnings: "can we please provide the user with warnings telling them what's happening before they give their confirmation". Go Dec 26 ("Go ahead."). Batch 7. |
| Author / date | BHong, 2026-12-26 |
| Readiness | Draft, waiting on review. **Money + data + migration.** |
| Sources | Entries are `steward.transactions` (soft delete `deleted_at`; S6.4 deletes and restores one entry). Balances: `balance_records.opening_balance` + live entries (`balance_record_totals`). Moves: two halves with one `transfer_id`, always inside one budget. `transactions.source` is `manual`, `allowance`, `request` or `system`. `private.is_minor(person)`. Notices: `steward.notices` + `notice_kind`. History: `audit_events` (append-only); parent changes in a child's budget already write one `child_budget_edit` per row. |

## Decisions
- **D-1. Who may reset a personal budget.** The budget's own person when they are an adult (parent, other adult, or a child who is 18+). A parent for a child under 18 (`is_minor`). Nobody else: a parent can't reset another adult's budget (they ask that person), and a child under 18 can't reset their own (their parents do it). The shared Household budget is not reset here; that is the owner's last-but-one step in STEW-201.
- **D-2. What a reset does, in one transaction** (`steward.reset_budget(p_budget uuid, p_fingerprint text)`):
  - Every live entry of that budget (spending, money in, moves into and out of goals, allowance received, approved requests) gets `deleted_at = now()` and `reset_id`. Entries already deleted before stay as they were.
  - Every account, holding account and goal of the budget gets `opening_balance = 0`; the old value is kept in `private.budget_reset_openings`. So every balance is 0.
  - What stays (Joseph's "what stays"): the budget, its accounts, holding accounts and goals (now at 0), categories, planned amounts, allowance setup and the allowance list, daily limit, favourites, settings.
  - One row in `private.budget_resets` (budget, who, when, counts) and one `budget_reset` history event naming who. A parent's reset also writes the existing per-row `child_budget_edit` history.
  - A child gets a `budget_reset` notice when a parent resets their budget.
  - The same fingerprint check as STEW-199 (`goal_changed` there, `budget_changed` here): the counts the warning showed must still be true, else refuse and reload.
- **D-3. Undo** (`steward.undo_budget_reset(p_budget uuid)`): only the latest reset of that budget, by anyone who may reset it (D-1), and only while nobody has added an entry to that budget since: a live entry with `source` `manual` or `request` created after the reset ends undo. Automatic entries (`allowance`, `system`, like an expected allowance turning up) don't. Undo clears `deleted_at` and `reset_id` on that reset's entries, puts the opening balances back, marks the reset undone, writes a `budget_reset_undone` history event and, for a child reset by a parent, a `budget_reset_undone` notice. Automatic entries added since stay.
- **D-4. Single entries.** An entry archived by a reset can't be restored on its own (S6.4 restore refuses `reset_entry`); Undo brings back the whole reset.
- **D-5. Read: `steward.budget_reset_preview(p_budget uuid)`** answers who it belongs to, the counts (entries, goal moves, accounts and goals whose balance goes to 0, with the total of their balances), whether undo is available for the latest reset, and the fingerprint.
- **D-6. Phone.** On the budget's screen (My budget for your own, the child's budget for a parent), a "Reset budget" button for whoever may (D-1). The warning, then the confirm (danger button):
  - Title: **"Reset AJ's budget?"** (own: "Reset your budget?")
  - "This archives all 42 entries in AJ's budget, including 6 goal moves, and sets 5 accounts and goals to $0. Their balances now add up to $312.40."
  - "What stays: the budget, its accounts and goals, categories, planned amounts and allowance setup."
  - "AJ will get a notice that you reset their budget." (only for a parent resetting a child's)
  - "You can undo this until someone adds a new entry to this budget. Automatic entries, like an expected allowance, don't count."
  - Buttons: **"Reset AJ's budget"** (danger) and **"Cancel"**.
  - After: "AJ's budget is reset." with **"Undo reset"** shown on that screen while undo is available.

## Choices
- **B-1. A child under 18 resetting their own budget.** (a) Not allowed; parents do it. (b) Allowed. **Default: (a)**, from "on the Parents level" and parents having the child's notice.
- **B-2. What counts as "a person adds an entry".** (a) New live entries with source `manual` or `request` (spending, money in, moves, imports, approved requests). (b) Also a received allowance. **Default: (a)**, from his agreed rule that automatic entries don't count.
- **B-3. History noise.** (a) Keep the per-row `child_budget_edit` history plus one `budget_reset` event. (b) Only the one event. **Default: (a)**: history stays complete; History groups by day.

## Tests
- pgTAP: parent resets a minor's budget (all entries archived with reset_id, openings 0, balances 0, notice, history event); adult resets own; parent refused on an 18+ member and on another adult; minor refused on own; other household refused; household budget refused; already-deleted entries untouched; fingerprint mismatch refused; undo restores entries and openings exactly; undo refused after a manual entry, allowed after an allowance/system entry; only the latest reset undoes; single restore of a reset entry refused.
- Phone unit: who sees the button; warning lines for own/child/adult; undo button state; error messages.

## Smoke test for Joseph
1. As a parent, open AJ's budget, tap Reset budget, read the warning, tap "Reset AJ's budget": entries gone, balances $0, accounts and goals still there.
2. Tap Undo reset: everything is back.
3. Reset again, add one spending entry: Undo reset is gone. AJ's phone shows the notice.

## Review (coordinator, Dec 26)
OK to build with B-1 (a), B-2 (a), B-3 (a), plus three conditions:
1. Cross-budget pairs: archive only this budget's half and leave the other budget untouched; a test proves the other budget's balance doesn't move, on reset and on undo.
2. Undo also ends if anyone edits an opening balance, or adds or edits an account or goal in that budget after the reset, so undo never overwrites a later change. Tested.
3. Undo restores only entries that the reset archived (by `reset_id`), never ones deleted before it.

## Build notes
1. **Where the buttons are.** "Reset budget" and "Undo reset" sit at the end of the Transactions list for the budget on screen (after the Deleted section), not on My budget: that list already picks any budget the person can see and is where entries are deleted and restored. They show only when `budget_reset_preview` says `can_reset`; Reset hides when the budget has nothing to reset.
2. **Warning wording.** "including 6 moves" (a move between two accounts counts, not only goal moves). The undo line also says that changing an account or goal ends undo (condition 2): "You can undo this until someone adds a new entry or changes an account or goal in this budget. Automatic entries, like an expected allowance, don't count." The $0 follows the budget's currency.
3. **Reset entries in the list.** An entry a reset archived shows under Deleted with "Archived when <name> reset the budget" and no Restore button; the database refuses any client change to it (`reset_entry`).
4. **Who gets the notice.** Anyone who resets a budget that isn't their own, which is only a parent resetting a child under 18. Undo sends a `budget_reset_undone` notice the same way.
5. **History.** One `budget_reset` / `budget_reset_undone` event (table `budgets`, the budget's id) plus, for a parent in a child's budget, the per-row `child_budget_edit` rows (B-3 (a)). History words: "Reset Lina's budget", "Undid the reset of Lina's budget".
6. **Empty budget.** `reset_budget` refuses `budget_empty` when there are no live entries and every opening balance is 0.
