# DIP — STEW-149: Income budget lines count money in ("3,000 of 10,000 received")

| Field | Value |
|---|---|
| Story | STEW-149, filed by the coordinator on Dec 14, 2026 from the owner's report (2:50 PM): "i created a new category called income. I added a 3000 money in transaction, i edited the budget and added 10000 on income. On my budget page, i'm expecting to see 3000 of 10000. i see 0 of 10000." Owner (2:58 PM): fix it now, on its own, not in batch 4. |
| DIP ID | DIP-STEW-149 |
| Author | Persona 5 (Forge v3) |
| Date | 2026-12-14 |
| Readiness | For the reviewer. **Data change** (one migration). Two choices (B-1, B-2) with defaults. |
| Sources | migrations `20261212062200_budgets_and_money.sql` (categories, budget_lines, `transaction_direction`), `20261212070500_access_rules.sql` (category grants and policies), `20261215050000_transaction_splits.sql` (current `period_spending`), `20261214140000_household_totals.sql`; mobile `lib/home.ts`, `lib/periods.ts`, `lib/categories.ts`, `components/BudgetHome.tsx`, `app/(app)/categories.tsx`, `lib/household-totals.ts`; DIP-S6.2 (B-1: spent counts expenses only), DIP-S5.4 |

## Today
- Categories are one list per household with a name only. Budget lines are a planned amount per period and category. Transactions carry a direction (`expense` or `income`).
- `period_spending` counts **expenses only** (DIP-S6.2 B-1). So an "Income" line shows "0 of 10,000", and its 10,000 is added to the month's planned spending, so "Left to spend" is 10,000 too high.

## Decisions
- **D-1. How a line is known to be income: the category's type (AC1).** Each category gets a type, **Money out** (spending, the default) or **Money in** (income), set by a parent on the Categories page when adding or editing a category. A budget line is an income line when its category is Money in. Nothing is guessed from the name; Joseph's "Income" category starts as Money out and he switches it once.
  - Why the category and not a choice on each line: lines are copied forward every month (S6.5) and the category list is shared by every budget in the household, so a type on the category is set once and holds everywhere. A choice per line would have to be made again on each budget and could disagree between budgets for the same category.
- **D-2. Migration (AC5).** One additive migration:
  - a new enum `category_kind` (`expense`, `income`) and a column `categories.kind category_kind not null default 'expense'`. Every existing category becomes `expense`, so every existing budget, line and total reads exactly as today until a parent changes a type. No row is rewritten or removed; no data is lost.
  - grants: `kind` is added to the existing insert and update column grants on `categories`. The existing parent-only insert and update policies are unchanged, so only an active parent can set or change a type (children and others are refused as today).
  - a new view `period_received`, the mirror of `period_spending` for `direction = 'income'` (same joins: the caller's rights through `security_invoker`, deleted transactions, goal moves/transfers and archived or deleted budgets left out, splits counted per part's category). Select for `authenticated` only, none for `anon`, like `period_spending`.
  - `period_spending` and `household_totals` are **not changed**.
  - pgTAP tests: the default is `expense` for existing and new categories; a parent can set `income`; a child cannot change `kind`; `period_received` counts only income, follows splits, leaves out deleted rows, and returns nothing for a budget the caller can't view; `anon` can't read it.
- **D-3. My budget (AC2, AC3, AC4).**
  - **Income line row:** "3,000 of 10,000 received", from `period_received` for its category. Its bar fills toward the planned amount the same way.
  - **Expense line rows:** unchanged ("spent of planned", money out only).
  - **Left to spend:** planned and spent now count **Money out categories only**. An income line's planned amount is no longer added to the month's planned spending.
  - **Money out in a Money in category** (for example a refund paid back): still counts as spending in "Left to spend", as it is money out, and shows in its own row "Money out in Income" only when it is not zero. **Money in on a Money out category or with no category** is not shown as received (unchanged from today).
  - Rows: Money out rows first, as today, then Money in rows under a small "Money in" label.
- **D-4. Edit the plan.** The plan editor lists Money in categories after the Money out ones, under the same "Money in" label, so it is clear the 10,000 is expected income, not a spending limit.
- **D-5. Categories page.** Adding a category asks Money out or Money in (Money out picked). Each category row shows its type; editing a category can change it. Changing the type changes how its lines are read from then on, for every month and budget; no amounts change. Children see the list as today, without a way to change it.
- **D-6. Household totals (S6.6).** Its totals keep reading planned and spent, but leave out Money in categories, so income is never counted as household spending (AC4). Received totals for the household are not added in this story (B-2).

## Scope
- One migration (D-2), mobile app changes (D-3 to D-6), shared types regenerated for the new column and view. No web change, no native module. **Fingerprint expected unchanged**; the app part ships as an over-the-air update after the migration reaches the dev database through the usual DB workflow on merge.
- Children's home (ChildHome) is unchanged: it shows allowance and spending, not budget lines.

## Choices for the reviewer
- **B-1. Where the type is set.** (a) On the category (D-1). (b) A choice on each budget line. **Default: (a).**
- **B-2. Household totals.** (a) Leave income out of the household spending totals only (D-6). (b) Also add a "received" total per budget on the household page. **Default: (a)**, keeping this fix small; (b) can be its own story.

## Tests
- pgTAP (D-2) as listed.
- `lib/home.test.ts`: income rows read "X of Y received"; expense rows unchanged; Left to spend leaves income lines out of planned and counts money out in a Money in category; Money in rows come after Money out rows; an empty `period_received` gives 0 received.
- `lib/categories.test.ts`: the type is read, defaults to Money out when missing, and is sent on add and edit.
- `lib/household-totals.test.ts`: Money in categories are left out of planned and spent.
- Existing tests unchanged and passing (AC3, AC5).

## Phone taps
1. Categories: edit "Income", choose Money in, save.
2. My budget: the Income row reads "3,000 of 10,000 received" (with the 3,000 money-in entry), under "Money in".
3. Left to spend drops by 10,000 compared with before step 1 (income no longer counted as planned spending).
4. Add a money-out entry in another category: only that category's row and Left to spend change.
5. Household page: totals unchanged by the income line.
