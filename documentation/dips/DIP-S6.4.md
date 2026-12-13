# DIP — S6.4 Transactions list

| Field | Value |
|---|---|
| Story | S6.4 (Epic E6 Budgets, records and transactions), Backlog Rev 2 |
| DIP ID | DIP-S6.4 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-13 |
| Readiness | Approved by the reviewer Dec 13, 2026 with B-1 (a), B-2 (a), B-3 (a), B-4 (a) and one note, folded into D-9 (a delete and a restore each change Home's spent, and each is recorded naming who did it, including a parent in a child's budget). Story 5 of 10 in the holding branch `stories/family-testing` (owner, Dec 13). Builds on S2.5 (transactions, soft delete), S2.6 (history), S6.2 (`period_spending`, household time zone) and S6.3 (the add and edit screen, `editEntryHref`). Needs no Stripe. No migration expected. |
| Sources | BACKLOG.md S6.4 (ACs 1–3; out of scope: History viewer, extra 2); PSDD FC-16 ("by record and period; added by and changed by tags; soft delete"), J11 (the child sees "changed by Dad"); DVP row 21 (1. list by record and period with tags; 2. soft delete and restore; 3. not approved mark shown), TC-6.4-1 to TC-6.4-3; ATD §3.1 (soft delete via `deleted_at`), §3.2 (`can_view_budget`, `can_edit_budget`), §3.7 (history); Execution Manifest §5.3; migrations 20261212062200 (`transactions`, `balance_record_totals` leaves out deleted rows), 20261212064000 (`approval_status`), 20261212070500 (grants: clients may update `deleted_at`; policies: read `can_view_budget`, update `can_edit_budget`; `people_read` same household), 20261212073000 (`transactions_audit`, `audit_events_read` parents only and only for budgets they can view), 20261213140000 (`my_budgets()`), 20261213180000 (`period_spending` leaves out deleted rows); DIP-S6.3 B-2 (a) (the list opens `/add-spending?entry=<id>`), D-10 |

## What already exists
The database side of all three ACs is already in place:
- `transactions` has `created_by`, `updated_by` (set by trigger, never by a client), `deleted_at`, and `approval_status` (`not_approved` when a child's own expense goes over the daily limit).
- Read is `can_view_budget(budget_id)`; update is `can_edit_budget(budget_id)` in both `using` and `with check`. A client may update `deleted_at` (column grant). So anyone who can edit a budget can soft-delete an entry in it (set `deleted_at`) and restore it (set it back to null). A parent can do both in a child's budget while `parent_can_edit_child` holds, and each write leaves a `child_budget_edit` history row naming the parent.
- `balance_record_totals` and `period_spending` already leave out rows with `deleted_at` set, so a deleted entry drops out of Home's spent and the account balances.
- `people_read` lets anyone in the household read people, so names for the tags can be looked up.
- `audit_events_read` shows history about a budget only to parents who can view that budget, so history is not a side route to entries.
- On the phone: the edit screen from S6.3 (`/add-spending?entry=<id>`), with read-only view for someone who can only view; `my_budgets()` with `can_edit`; `todayIn` (household time zone). The Menu has no Transactions item yet.

What is missing: the list screen, delete and restore on the phone, the Menu item, and tests that prove the three ACs.

## Blocking Questions / Decisions Required

No question for the owner. Four questions for the reviewer.

### B-1. Who can restore (reviewer)
AC2 says "a parent can restore it". Today's rules let anyone who can edit the budget restore.
- **(a) Recommended:** keep today's rules. Whoever can edit the budget can delete and restore in it: the owner of a personal budget, parents on the household budget, and a parent in a child's budget while `parent_can_edit_child`. That includes the AC's case (a parent restoring in a child's budget) and lets a child undo their own mistake. No database change (Standing Rule).
- (b) Restore for parents only. Needs a trigger that refuses `deleted_at` going back to null for anyone who isn't a parent; it is a rule the ACs don't need, and a child couldn't undo a wrong tap.

### B-2. What "period" means in the list (reviewer)
- **(a) Recommended:** calendar months, matching the budget's monthly periods (S6.5 makes one per month in the household time zone). A header "December 2026" with ‹ and ›; › stops at the current month. Entries are picked by `occurred_on` inside that month.
- (b) A list of the budget's saved periods. Same months today, but more reads and no gain until periods can be other lengths.

### B-3. "By record": the account filter (reviewer)
- **(a) Recommended:** a row of chips under the month: "All accounts" (the default) and one chip per account and savings in the budget, including archived ones (marked "archived") so old entries can still be found. The AC's "chosen account" is one chip; "All" saves a tap for the common case.
- (b) One account at a time, starting on the main spending account.

### B-4. Where delete and restore live (reviewer)
- **(a) Recommended:** delete on the S6.3 edit screen: a "Delete entry" button under Save, which turns into an in-place confirm ("Delete this entry? It stops counting in totals. You can bring it back from the list." with Delete and Keep). Restore in the list: deleted entries of the shown month sit in a "Deleted" section at the bottom, greyed, each with a Restore button. The Deleted section shows only to people who can edit the budget, since only they can restore.
- (b) Swipe to delete in the list. Easy to do by accident, and a swipe gesture is harder to reach with a screen reader.

### D-1. The list (AC1; pattern: Main categories list)
Route `/transactions?budget=<id>`. Top row: Menu button and title "Transactions". Then:
1. The budget chip, as on Home and the add screen: lists the budgets the caller can view (`my_budgets()`), starting on the budget from the address, else the caller's own.
2. The month header (B-2) and the account chips (B-3).
3. Entries, newest first (`occurred_on` desc, then `created_at` desc), grouped under day headings ("Today", "Fri, Dec 11"). Each row: what it was, the amount (an expense as "−$12.50", money in as "+$40.00"), the category name or "No category", the account name when "All accounts" is chosen, and the tags (D-2). A tap opens `/add-spending?entry=<id>`, which already shows read-only when the caller can only view.
4. Empty month: "No entries in December." with, for an editor, an "Add spending" button to the "+" address.
At most 500 entries are read for one month; if 500 come back, a line under the list says "Showing the latest 500 entries." A household of five won't reach it in a month, but the read stays bounded.

### D-2. Tags (AC1; PSDD J11)
- "Added by <name>" on every entry, from `created_by`.
- "Changed by <name>" when `updated_by` differs from `created_by`.
- In the Deleted section, "Deleted by <name>" from `updated_by` (the last writer is who set `deleted_at`).
- Names come from one read of the household's people (`people_read`), using the name on the person's profile. A person the reader can't find (removed) shows as "someone who left".
- The caller's own name shows as "you" ("Added by you").

### D-3. The not approved mark (DVP 3)
An entry with `approval_status` `not_approved` shows a small Badge "Not approved" in the warn tone next to its amount. Nothing else changes; what the child is told and what a parent does about it are S7's.

### D-4. Delete and restore (AC2)
- Delete: `update transactions set deleted_at = now()` for that id, with `.select('id')` so a refused update (0 rows) shows as refused. On success the edit screen goes back to the list, which reloads on focus, and Home's spent drops on its next focus.
- Restore: the same update with `deleted_at = null`.
- Errors in plain words: 0 rows or `42501` → "You can't change this budget."; anything else → "Couldn't save. Check your connection and try again."
- The delete button shows only when the caller can edit the budget and the entry isn't deleted. A deleted entry opened by address says "This entry was deleted." (S6.3's loader already treats it as not available; it gains this wording).

### D-5. Menu and links
A Menu item "Transactions" after "Add spending", opening `/transactions` with the budget shown on Home. No other entry point: the ACs ask for none.

### D-6. Phone logic (`lib/entries.ts`, new)
Pure functions with unit tests: `monthRange`, `stepMonth` (never past the current month), `monthLabel`, `filterByAccount`, `groupByDay`, `amountLabel`, `tagsFor` (added, changed, deleted, "you", someone who left), `isNotApproved`, `splitDeleted` (live and deleted, deleted shown only to editors), `messageFor`. A thin client wrapper loads entries, people and accounts, and does delete and restore, as `lib/transactions.ts` does. `lib/menu.ts` gains the item.

### D-7. States
Loading; signed out (to sign-in); no budget the caller can view ("There's no budget to show yet."); empty month (D-1); load failed ("Couldn't load entries. Pull down to try again."); delete or restore refused with its message, the list unchanged.

### D-8. No database change
All three ACs hold with today's policies, grants, views and triggers, and the tests in D-9 prove it. If a D-9 test fails, the fix goes in a migration in this story and is called out in the PR.

### D-9. Tests
pgTAP `supabase/tests/database/s6_4_entries.test.sql` (TC-6.4-1 to TC-6.4-3):
- **AC1:** the owner of a budget, and a parent who can view a child's budget, read its entries for a month with `created_by` and `updated_by`. After a parent edits a child's entry, the child reads it with `updated_by` the parent and `created_by` themself, and can read that parent's name from people.
- **AC2 (reviewer note):** each delete and restore changes `period_spending` (Home's spent) and names who did it in `updated_by`; in a child's budget the parent's delete and restore also each leave a `child_budget_edit` history row naming the parent. History rows are written only for a parent in a child's budget (S2.6); for one's own budget `updated_by` is the record.
- **AC2:** the owner soft-deletes an entry: it still reads back with `deleted_at` set, and its amount drops out of `balance_record_totals` and `period_spending`. A parent restores an entry in a child's budget (while `parent_can_edit_child`): it counts again, `updated_by` is the parent, and the delete and the restore each leave one `child_budget_edit` history row. Refused: a viewer who can't edit deleting or restoring (0 rows); a parent restoring in a child's budget after the child turns 18 and has signed in; anon.
- **AC3:** someone without view rights gets nothing by any route: no rows from `transactions`, `balance_record_totals` or `period_spending`, and no history rows about that budget. Covered for another adult, a child reading a parent's budget, a parent whose view of the other parent's budget is off, someone from another household, and anon.
- **Not approved:** a child's own expense over the daily limit reads back as `not_approved` to the child and to a parent who can view.
- Each test is checked once by breaking the rule it guards (for example opening the read policy, or dropping `deleted_at` from the views' filter) to see it fail, then restored.

Unit tests (Vitest) for every function in D-6. `pnpm run ci` green.

### D-10. No new build
No new native module: the list, chips, badge and month stepper use existing components. The fingerprint stays Android 522c6149…, iOS cbb8d83b…, checked before the PR, so the change can reach phones as an update once the batch merges to dev.

### D-11. Not built here
The History viewer (extra 2, and S11.2); search and filters by category or person; editing many entries at once; permanent delete (the 7-year purge is Day-2); exporting; telling a child they went over the daily limit and approving it (S7); transfers between accounts (S6.8).

## Acceptance checks
| AC | How it's shown |
|---|---|
| 1 | pgTAP AC1; `tagsFor`, `groupByDay` and `filterByAccount` unit tests; on the phone, Menu → Transactions shows the month's entries with added by and changed by |
| 2 | pgTAP AC2 (totals drop and return, history rows, refusals); `splitDeleted` unit tests; on the phone, Delete on the edit screen and Restore in the list |
| 3 | pgTAP AC3 for every route; the budget chip lists only budgets the caller can view |
