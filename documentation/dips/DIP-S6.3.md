# DIP — S6.3 Add and edit transactions

| Field | Value |
|---|---|
| Story | S6.3 (Epic E6 Budgets, records and transactions), Backlog Rev 2 |
| DIP ID | DIP-S6.3 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-13 |
| Readiness | Approved by the reviewer Dec 13, 2026 with B-1 (a), B-2 (a), B-3 (a), B-4 (a) and one note, folded into D-8 (prove that an entry can't name another household's account or category, or an account from a budget the caller can't edit; a migration in this story if today's rules don't refuse it). Story 4 of 10 in the holding branch `stories/family-testing` (owner, Dec 13). Builds on S6.1 ("+" button and its address), S6.7 (accounts, `my_budgets()`), S6.5 and S6.2 (Home, `period_spending`, household time zone). Needs no Stripe. No migration expected. |
| Sources | BACKLOG.md S6.3 (ACs 1–5; out of scope: split transactions, extra 6; currency conversion); PIB O1, §6.1, §6.2; PSDD J5 ("tap +, amount, what it was, category, account; save; Home updates"), J11 ("a parent edits a child's entry; the child sees changed by Dad"), screen table AddSpending; ATD §3.1 (money `numeric(12,2)`, positive, with `direction`; soft delete), §3.2 (`can_edit_budget`; transactions insert/update `with check can_edit_budget(budget_id)`), limits (amount > 0 and ≤ 1,000,000.00; description 1–200); DVP row 20 ("Add/edit form with zod limits; expense or income; category optional; Added by / changed by from triggers, not client; edits in a child's budget allowed only while parent_can_edit_child"), TC-6.3-1 to TC-6.3-5; Execution Manifest §5.3; migrations 20261212062200 (`transactions`, checks, FKs), 20261212070500 (column grants, policies, `private.set_transaction_people`, `transactions_audit` → `audit_child_budget_edit`), 20261213140000 (`my_budgets()`, accounts); DIP-S6.1 D-5 ("+" carries the budget id), DIP-S6.7 D-7 (`parseAmount`, `pickableAccounts`), DIP-S6.2 D-3 (`todayIn`); mockup AddSpending (Evergreen) |

## What already exists
The database side of AC1–AC3 is already in place from S2.5 and S6.7:
- `transactions` holds household, budget, account (`balance_record_id`), optional category, `direction` (expense or income), `amount`, `description`, `occurred_on`, optional time and store, `created_by`, `updated_by`, timestamps and `deleted_at`.
- Checks: amount > 0 and ≤ 1,000,000; description 1–200 characters and not blank after trimming. FKs tie the account to the budget and the category to the household.
- Column grants: a client can insert only household, budget, account, category, direction, amount, description, date, time and store. It can update those minus household and budget, plus `deleted_at`. `created_by` and `updated_by` can't be written by any client.
- `private.set_transaction_people` sets "added by" on insert and "changed by" on every write from the signed-in person, and refuses with `person_required` when there is none.
- Read uses `can_view_budget`; insert and update use `can_edit_budget`, which is true for one's own budget, the household budget for a parent, and a child's budget for a parent only while `parent_can_edit_child` holds, and false on an archived budget.
- `transactions_audit` writes a `child_budget_edit` history row when a parent writes in a child's personal budget.
- On the phone: the "+" opens `/add-spending?budget=<id>` (S6.1, S6.2 passes the budget shown), `readBudgetParam`, `parseAmount` (comma or dot, 2 decimals, range), `pickableAccounts` (live accounts and savings only), `todayIn` (household time zone). `app/add-spending.tsx` is a placeholder that says "Adding spending comes in a later update."

What is missing: the form itself, the save, and tests that prove AC1–AC5 against the rules above.

## Blocking Questions / Decisions Required

No question for the owner. Four questions for the reviewer.

### B-1. Archived or deleted accounts and deleted categories (reviewer)
Nothing in the database stops a transaction from naming an archived or soft-deleted account, or a soft-deleted category. The ACs don't ask for it.
- **(a) Recommended:** the phone offers only live accounts and savings (`pickableAccounts`) and live categories, and an edit that finds its account or category gone asks to pick again. No database change (Standing Rule: only what the ACs need). If a later story needs the rule enforced, it adds the check.
- (b) Add a trigger now that refuses a new or changed transaction on an archived or deleted account or a deleted category. Safer against other clients, but it's a rule no AC asks for, and it would also refuse correcting an old entry whose account was archived since.

### B-2. How an entry gets edited (reviewer)
AC2 is about editing, but the list of entries is S6.4.
- **(a) Recommended:** one screen for both. `/add-spending?budget=<id>` adds; `/add-spending?entry=<id>` loads that entry and saves changes to it. S6.4's list opens the edit address. Until S6.4 merges, editing is proven by the database tests and the form's unit tests, not by a tap on the phone.
- (b) Also add a short "Recent" list to Home now so edits can be tried on the phone. That's part of S6.4's scope and would be built twice.

### B-3. Which budget the form writes to (reviewer)
- **(a) Recommended:** the budget from the address when the caller can edit it (`can_edit` from `my_budgets()`); otherwise the caller's own budget. A chip at the top (the mockup's "My budget · December") opens a list of the budgets the caller can edit, so a parent can add to the household budget or a child's. A budget the caller can only view never shows in that list. When an entry is edited, its budget is fixed (the column can't be updated) and the chip shows it without the list.
- (b) Only the budget from the address, no chip. Simpler, but a parent who opened "+" on their own budget would have to go back to Home and switch first.

### B-4. Dates in the future (reviewer)
- **(a) Recommended:** the date tile has ‹ and › to move a day at a time, starts on today in the household's time zone, and › stops at today. No database rule. A future-dated "planned" expense is S7 territory (scheduled entries), so the form doesn't offer it.
- (b) Allow any date. Then a typo'd future entry would count in a later month's spending without anyone seeing it this month.

### D-1. The form (AC1; pattern: mockup AddSpending)
Top row: Close (X) on the left, back to where it came from (fallback `/home`); in the middle the budget chip (B-3) "<budget> · <month>".
Then, in order, as the mockup:
1. Title "Add spending", or "Edit entry" when editing.
2. A two-part switch "Spent" / "Money in" (expense / income). Starts on Spent.
3. **Amount**: a big "$" (the budget's currency symbol) and a number box, decimal keypad. Read with `parseAmount`.
4. **What was it?**: a text box, at most 200 characters, required.
5. **Category**: chips for the household's live categories, sorted as on the Categories screen, plus "No category". Starts on "No category" (category is optional per DVP); an edit starts on the entry's category.
6. Two tiles: **Paid from** (for Money in: **Into**) listing the budget's live accounts and savings, starting on the main spending account, else the first by name; and **Date** with ‹ › (B-4), showing "Today, Dec 13" or "Fri, Dec 11".
7. A full-width **Save** button. While saving it reads "Saving…" and can't be pressed twice.

After a save the screen goes back, and Home reloads on focus (S6.2) so the new amount shows (PSDD J5). No time or store fields: the ACs don't ask for them and the mockup has none.

### D-2. Checks on the phone (AC4, AC5)
Before sending, the phone checks what the database will check, so the person gets a plain message without a round trip:
- Amount empty, not a number, with more than 2 decimals or a sign: "Enter an amount like 12.50."
- Amount 0: "The amount has to be more than $0."
- Over 1,000,000: "The amount can't be more than $1,000,000."
- What was it? empty or only spaces: "Say what it was." Over 200: the box stops at 200.
- No account in the budget: the form shows "This budget has no account yet." with a link to Accounts, and no Save.
The text is sent as typed (outer spaces trimmed) and shown with React Native `Text`, which never reads HTML (AC5). Nothing builds SQL from it: the client sends it as a value through PostgREST.

### D-3. Saving (AC1–AC3)
- Add: `insert` into `transactions` with household, budget, account, category or null, direction, amount, description, date. Nothing else; "added by" and "changed by" come from the trigger, never from the phone (DVP).
- Edit: `update` of account, category, direction, amount, description and date on that entry id, with `.select('id')` so a refused update (0 rows) shows as refused, not as saved.
- Errors to plain words: `42501` or 0 rows updated → "You can't change this budget."; `23514` → the amount or description message from D-2; `23503` → "That account or category was just removed. Pick again." and the lists reload; `person_required` → "Your profile isn't ready yet. Sign out and back in."; anything else → "Couldn't save. Check your connection and try again."

### D-4. Loading an entry to edit (AC2, AC3)
`/add-spending?entry=<id>` reads that entry with the rules of `can_view_budget`. If it doesn't come back (deleted, or not visible) the screen says "This entry isn't available." If it comes back but the caller can't edit its budget (`can_edit` false), the fields show read-only with "You can view this entry but not change it." and no Save. The entry's account or category no longer live (B-1): the tile says "Pick an account" and Save waits for a pick; the category falls back to "No category" with a note.

### D-5. Phone logic (`lib/transactions.ts`, new)
Pure functions with unit tests: `readForm` (D-2 checks to a typed draft or a message), `defaultAccount`, `editableBudgets`, `pickBudget` (B-3), `stepDate` (B-4, never past today), `dateLabel`, `messageFor` (D-3), `toInsert` and `toUpdate` (only the granted columns). A thin client wrapper does the load and save, as in `lib/accounts.ts`. `lib/add-spending.ts` gains `editEntryHref(id)` and `readEntryParam`, and loses the placeholder text.

### D-6. States
Loading; signed out (to sign-in); no budget the caller can edit ("You can't add to any budget yet."); no account (D-2); entry not available or read-only (D-4); saving; save refused with its message, form kept as typed.

### D-7. No database change
AC1–AC3 hold with today's triggers, grants and policies, and the tests in D-8 prove it. If a D-8 test fails, the fix goes in a migration in this story and is called out in the PR.

### D-8. Tests
pgTAP `supabase/tests/database/s6_3_transactions.test.sql` (TC-6.3-1 to TC-6.3-5):
- **AC1:** an adult adds an expense and an income in their own budget; `created_by` and `updated_by` are them. A client trying to set `created_by` or `updated_by` is refused by the column grant.
- **AC2:** a parent changes an entry in a child's budget while `parent_can_edit_child`: `updated_by` is the parent, `created_by` stays the child, and one `child_budget_edit` history row names the parent and the entry. The child can read the entry with "changed by" the parent.
- **AC3:** refused by any route: another adult into someone else's budget; a child into a parent's budget and into the household budget; a parent into a child's budget after `parent_can_edit_child` turns false (18+); anon; an archived budget; changing `budget_id`, `created_by` or `household_id` on update.
- **AC4:** amount 0, −1 and 1,000,000.01 refused with a check violation; 1,000,000.00 accepted; a non-numeric amount refused; blank and 201-character descriptions refused.
- **AC5:** a description of `<script>alert(1)</script>'); drop table transactions;--` is stored and read back exactly as written, and the table is still there.
- **Reviewer note:** an entry can't name another household's account or category, can't be filed under another household, and can't name (or be changed to) an account from a budget the caller can't edit. Today's foreign keys (account in the entry's budget, category in the entry's household) and the people trigger (no person in that household) already refuse these, so no migration.
- Each test is checked once by breaking the rule it guards (for example dropping the trigger or widening a grant) to see it fail, then restored.

Unit tests (Vitest) for every function in D-5, including the AC4 messages and AC5 text passing through unchanged. `pnpm run ci` green.

### D-9. No new build
No new native module: the switch, chips, tiles and day stepper are made from existing components, and there's no date picker package. The fingerprint stays Android 522c6149…, iOS cbb8d83b…, checked before the PR, so the change can reach phones as an update once the batch merges to dev.

### D-10. Not built here
Deleting an entry and the list of entries (S6.4); telling a child they went over their daily limit (the existing trigger marks such an entry `not_approved`; showing it is S7's); split transactions (extra 6); currency conversion; time of day and store; transfers between accounts (S6.8); purchase requests and approvals (S7); photos of receipts.

## Acceptance checks
| AC | How it's shown |
|---|---|
| 1 | pgTAP AC1; unit tests for `toInsert` (no people columns sent); on the phone, Save adds the entry and Home's spent goes up |
| 2 | pgTAP AC2 (changed by parent, history row); edit form unit tests; on the phone once S6.4 links to it |
| 3 | pgTAP AC3 for every route; form hides budgets the caller can't edit and shows read-only for entries it can only view |
| 4 | pgTAP AC4; `readForm` unit tests with the plain messages |
| 5 | pgTAP AC5; unit test that the text passes through unchanged; shown in `Text` |
