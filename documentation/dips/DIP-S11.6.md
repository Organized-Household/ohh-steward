# DIP — S11.6 Split transactions

| Field | Value |
|---|---|
| Story | S11.6, E11 Extras (OWNER_CHANGES.md OC-11; Jira STEW-122). Batch 3, seventh story (holding branch `stories/family-testing-3`). |
| DIP ID | DIP-S11.6 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-14 |
| Readiness | Approved by the reviewer (coordinator), Dec 14: B-1 (a), B-2 (a), B-3 (a), B-4 (a), with seven build notes. Built; see As built. |
| Sources | BACKLOG.md S11.6 (AC1 to AC3; screen AddSpending); DVP TC-11.6-1 to TC-11.6-3; ATD §3 (`transaction_splits` named as S11.6's own table), DD-12; OC-11 (owner, Dec 14: "let's add split transactions, csv import and face id"); DIP-S6.3 (add and edit an entry), DIP-S6.4 (entries list), DIP-S6.5/S6.6 (`period_spending`, `household_totals`), DIP-S6.8 (goal moves), DIP-S2.6 (history of a parent's edits in a child's budget) |

## What is already there
- An entry is one `public.transactions` row with one `category_id` (or none). Add spending and Edit entry (`apps/mobile/app/(app)/add-spending.tsx`, `lib/transactions.ts`) write it straight to the table; the access rules let anyone who can edit the budget (`private.can_edit_budget`) add or change it.
- Category totals come from one place: the view `public.period_spending` (expenses per period and category, deleted entries and goal moves left out, runs with the caller's rights). Home's category bars read it, and `public.household_totals` builds the household page from it.
- Account balances (`balance_record_totals`) and the child's daily limit add up `transactions.amount`, whatever the category.
- A parent's insert, change or delete in a child's personal budget writes a `child_budget_edit` history row (S2.6) for transactions, accounts and amounts.

## Blocking Questions / Decisions Required

### B-1. Who may split an entry (AC3)
- **(a) Recommended:** whoever may change the entry: the same `can_edit_budget` rule as editing it. That is the owner of a personal budget (a child included, in their own budget), parents in the household budget, and a parent in a child's budget while the child is under 18. AC3 holds because anyone without edit rights is refused by the database, as for any other change. The split choice shows on the same form they already use.
- (b) Parents only (the story says "As a parent"). A child could still change the entry but not split it. This adds a new rule the backlog doesn't name, so it would need the owner's word.

### B-2. Which entries can be split
- **(a) Recommended:** spending only (Spent, not Money in), and never a savings goal move. Categories only count for spending: `period_spending` and the household totals leave money in out. A goal move has no category and can't be opened.
- (b) Money in as well. Nothing would show the parts, because no total counts money in by category.

### B-3. The parts
- **(a) Recommended:** 2 to 10 parts. Each part has a category (not "No category") and an amount over $0, and a category appears once per entry. The parts must add up to the entry's amount to the cent (AC1). With one part left it isn't a split, so the form turns back into a single category.
- (b) Allow "No category" as a part, or the same category twice. Both make the totals harder to read and need more rules.

### B-4. What the form does while the parts don't add up
- **(a) Recommended:** under the parts, one line says what's left, like "$4.50 left to split" or "$2.00 more than the total". Save shows "The parts have to add up to $25.00." and saves nothing until they match. Nothing is filled in for them.
- (b) The last part fills itself with what is left. Quicker, but it changes a number they typed without asking.

## Decisions

### D-1. The table (ATD §3)
`public.transaction_splits`: `id`, `household_id`, `budget_id`, `transaction_id`, `category_id` (not null), `amount numeric(12,2)` (over 0, up to 1,000,000), `position smallint` (1 to 10, the order on the form), `created_at`.
- Foreign keys: `(household_id, budget_id, transaction_id)` to the transaction (a new unique index on `transactions (household_id, budget_id, id)`), on delete cascade; `(household_id, category_id)` to categories.
- Unique `(transaction_id, category_id)` and `(transaction_id, position)` (B-3).
- `budget_id` is copied so the access rules and the totals can read it without a join; the key makes sure it is the transaction's own.

### D-2. The rule that the parts add up (AC1)
A deferred constraint trigger, at the end of each database transaction, checks every entry whose parts or amount changed. If the entry has parts:
- there are 2 to 10 of them;
- they add up to the entry's amount;
- the entry has no category of its own (`category_id` is null);
- it is spending and not a goal move (B-2).
Otherwise it raises `split_mismatch` (23514) and nothing is saved. The check also runs when the entry itself changes amount, direction, category or goal-move link, so no route (the form, an older phone build, a direct table write) can leave parts that don't add up.

### D-3. Saving a split in one step
`public.save_split_entry(p_entry_id uuid, p_budget_id uuid, p_balance_record_id uuid, p_amount numeric, p_description text, p_occurred_on date, p_parts jsonb, p_category_id uuid)` returns the entry id.
- Runs with the caller's rights (security invoker), so the existing table rules decide who may write.
- `p_entry_id` null adds a new spending entry in `p_budget_id`; otherwise it changes that entry (its budget can't change).
- With 2 or more parts in `p_parts` (an array of `{category_id, amount}`), it saves the entry with no category of its own and replaces its parts.
- With an empty `p_parts`, it removes any parts and saves the entry with `p_category_id` (or none). This is how a split entry turns back into one category in one step.
- All of it is one database transaction, so D-2's check sees the final state.
- A refused write is 42501, as today. A wrong shape (not an array, a bad id or amount, more than 10 parts) is 22023.
- Entries that were never split keep using the plain table insert and update, unchanged.

### D-4. Access rules (AC3)
RLS on `transaction_splits`:
- read with `can_view_budget(budget_id)`;
- insert and delete with `can_edit_budget(budget_id)`.
Updates aren't needed: the function replaces parts. Grants: `select, insert, delete` to authenticated (`insert` only on the columns the function sends), nothing to anon. The function is executable by authenticated only.

### D-5. Totals (AC2)
`public.period_spending` gains a left join to `transaction_splits`. A split entry gives one row per part, in the part's category and amount; an unsplit entry is as today. `household_totals` reads that view, so the household page follows with no change. Account balances and the daily limit keep using the entry's own amount, so the whole counts once in the account.

### D-6. History
A parent's split in a child's budget writes `child_budget_edit` rows for `transaction_splits` (category, amount, entry id), like the other money tables (S2.6's rule). `audit_events_table_name` gains `transaction_splits`. No description text goes into history, as today.

### D-7. The form (screen AddSpending)
- Under the category chips on Spent, a **Split across categories** button.
- It opens parts: each part has category chips and an amount box. The first part starts with the category already picked and the whole amount, and the second part starts empty.
- **Add a part** (up to 10) and **Remove** on each part.
- The B-4 line ("$4.50 left to split") updates as they type.
- With one part left, the form goes back to a single category with that part's category.
- Switching to Money in while split asks first ("Money in can't be split. Keep it as one category?") and keeps the first part's category.
- Editing a split entry opens with its parts.
- The read-only view of an entry lists the parts.
- The screen keeps rendering through ShellPage.

### D-8. The list
On Transactions, a split entry's category line reads "Split · 3 categories" instead of one name. The parts are read with one more query (`transaction_splits` for the listed entries), which is added to the client-reads list and its grants.

### D-9. No new native module or package
Both fingerprints stay as they are (Android 522c6149f8a766247772e4ffc9853066cbb80e74, iOS cbb8d83bd38c0792724ee9b7ab133e73880ec83b).

## Out of scope
Splitting money in (B-2), splitting across budgets or accounts, splitting a child's purchase request before it is approved, CSV import of splits (S11.7), a per-part description.

## Tests
- pgTAP `s11_6_split_transactions.test.sql`:
  - TC-11.6-1: parts that add up save; parts that don't are refused (`split_mismatch`), including after changing only the entry's amount; 1 part, 11 parts, a repeated category, "no category", money in and a goal move are each refused.
  - TC-11.6-2: `period_spending` and `household_totals` count each part in its category, the whole entry once in `balance_record_totals`, and a deleted split entry not at all.
  - TC-11.6-3: a person who can view but not edit (another parent's budget with visibility on, a parent in an 18+ adult's budget) can't add, remove or replace parts, directly or through the function; another household reads no parts.
  - History: a parent's split in a child's budget writes `child_budget_edit` rows for `transaction_splits`.
- Phone (vitest): reading the parts, the left-to-split line, the add/remove limits, back to one category, the Money in question, the list's "Split · N categories", and the save call shape.

## Phone taps for Joseph (invented data)
1. As a parent, Add spending: Spent, $60.00, "Costco run". Tap **Split across categories**. Part 1: Groceries, $45.00. Part 2: Household, $10.00. The line says "$5.00 left to split". Tap Save: it asks for the parts to add up to $60.00.
2. Change part 2 to $15.00: "Nothing left to split". Save.
3. Home: Groceries went up by $45.00 and Household by $15.00. The main account went down by $60.00 once.
4. Transactions: "Costco run" shows "Split · 2 categories". Open it: both parts show. Remove part 2: it turns back into one category (Groceries). Save. Home now shows $60.00 in Groceries.
5. Sign in as the other parent with visibility on and open the first parent's entry: it's read-only, and the parts show without Split.

## As built
- Migration `20261215050000_transaction_splits.sql`: the table (D-1) with RLS (read: `can_view_budget`; add and remove: `can_edit_budget`; no update grant), the add-up check at commit on both tables (D-2), `save_split_entry` running with the caller's rights (D-3), `period_spending` reading the parts (D-5) and the history branch (D-6).
- Build note 1: categories are household-wide in Steward (there is no per-budget category), so a part's category must belong to the entry's household and not be deleted (`category_gone`, 23503, checked when the part is written). A category from another household is refused by the same check and by the foreign key. Tested both.
- Build note 2: while an entry is split its own `category_id` is null; the check at commit refuses a category on an entry that has parts. `period_spending` (and so Home's bars and `household_totals`) counts the parts and never the entry under its old category. The only other readers that group by category were looked for: none (no CSV export yet; the Categories screen manages names only). Tested: the entry counts once in `balance_record_totals` and once per part in the totals.
- Build note 3: an empty parts list in `save_split_entry` deletes the parts and sets the category in the same call; the check allows zero parts. Removing the entry row takes its parts (on delete cascade). Tested.
- Build note 4: money in or a goal move is refused while the entry has parts, by the check at commit (direction or transfer) and by the function (22023 for money in, 42501 for a goal move). The phone asks first and turns the entry back into one category before switching (D-7).
- Build note 5: parts store no date; a date change moves them with the entry. Tested across two periods.
- Build note 6: `save_split_entry` is `security invoker`; parts follow the entry's budget rules; a viewer who can't edit reads the parts but can't add, remove or replace them. Column grants as on the other money tables (select; insert of the six written columns; delete).
- Build note 7: history rows for parts carry `transaction_id`, `category_id`, `amount` and `position` only. Tested.
- Phone: `lib/splits.ts` (parts, the line under them, the checks on Save, the one-call save, reading parts); Add spending shows **Split across categories** under the category chips on Spent when the household has two or more categories; the list reads "Split · N categories" from one extra read of `transaction_splits` for the listed entries. When the parts add up the line reads "Nothing left to split". The screen still renders through ShellPage.
- No new native module or package; both fingerprints unchanged.

