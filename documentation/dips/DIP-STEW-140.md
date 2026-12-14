# DIP — STEW-140 CSV import: review list, remembered categories, Approve all

| Field | Value |
|---|---|
| Story | STEW-140 (follow-on to S11.7 CSV import, PR 74). Batch 4, second story (holding branch `stories/batch-4`). |
| DIP ID | DIP-STEW-140 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-14 |
| Readiness | Draft, for review. |
| Sources | Jira STEW-140 (Joseph's words, Dec 14: "The CSV upload goes into a staging table, entries get's reviewed and enriched with categories. This exercise should self learn so the next time it sees the entry, it already knows the category and it will still show in staging for enrichment and approval but the category is already selected. Also, allow the interface to haave a one box/click to approve all of the records being uploaded." Clarified: our template only, the user makes the CSV, "remove the category from the template"); DIP-S11.7; DIP-STEW-149 (category type); PIB C8 |

## What is already there
- S11.7 Import (`app/(app)/import.tsx`, `lib/csv-import.ts`, `components/ImportPreview.tsx`): parents pick a CSV written to the 5-column template, it is read and checked on the phone, shown as a preview, and **Add N entries** inserts every good row into `public.transactions` in one insert. Nothing is kept between visits.
- Categories are household-wide; parents add and change them (`categories_parent_*` policies). STEW-149 gave them a type (Money out / Money in).
- Entries are written under `private.can_edit_budget`; a trigger records who added them and refuses writes with no signed-in person.

## Blocking Questions / Decisions Required

### B-1. Where the review list lives
- **(a) Recommended:** a database table, `public.import_rows` (Joseph's "staging table"). Picking a file adds its good rows to the list; they stay there until a parent approves or removes them. A parent can stop halfway, close the app and come back, and any parent in the household sees the same list. Approving moves rows into entries in one step on the server.
- (b) On the phone only, as S11.7 does now. No new table for the list, but the list is lost if the app is closed, and only the phone that read the file sees it.

### B-2. How a description is matched to a remembered category
- **(a) Recommended:** match ignoring capitals, extra spaces, digits and the `#` sign, so "COSTCO WHOLESALE #1234" and "Costco Wholesale #567" both find the category picked for Costco. Remembered separately for money out and money in.
- (b) Match the description exactly, ignoring only capitals and extra spaces. Store numbers and dates in a description then stop a match.

### B-3. Duplicates and Approve all
- **(a) Recommended:** a row that matches an entry already in the budget (same date, amount, type and description, matched as in B-2), or another row in the list, shows "Looks like a copy". **Approve all** leaves those rows in the list; the parent approves or removes each one. This stops overlapping bank downloads from adding the same spending twice with one tap.
- (b) Approve all includes them, and the label is only a warning.

## Decisions (assuming the recommended options)

### D-1. Template: four columns
`date, description, amount, type`. The category column is removed (Joseph's words). A file with the old five-column header is refused with the usual header message, which names the four columns. The template text, the Share template button and `documentation/` example follow. All S11.7 row checks stay: formulas, 8+ digit runs, dates, amounts, type words, 200 rows and 100 KB per file.

### D-2. The database (one migration)
- `public.import_rows`: `id`, `household_id`, `budget_id`, `balance_record_id`, `occurred_on`, `description` (1 to 200), `amount` (same range as entries), `direction`, `category_id` (nullable), `created_by` (set by a trigger), `created_at`. Parents of the household may read, insert, update `category_id` and delete; children and other households can't see it (RLS, parent-only, like categories). Inserts also need `private.can_edit_budget(budget_id)` and an account in that budget. At most 500 rows per household in the list (a trigger refuses more), so a forgotten list can't grow without end.
- `public.category_memory`: `household_id`, `direction`, `match_key`, `category_id`, `updated_at`; one row per (household, direction, key). Parents of the household read it; nobody writes it from the phone. It is written only by the approve function below. Removing a category (soft delete) stops its rows being used, because a remembered category must be live to be offered.
- `public.approve_import_rows(row_ids uuid[])` returns the number approved. Security invoker, so every rule still applies to the person approving: it inserts the chosen rows into `public.transactions` (same columns as Add spending, `source` stays `manual`), remembers each row's category in `category_memory` (latest pick wins; a row approved with no category changes nothing), and deletes the approved rows, all in one statement's transaction, so either all the chosen rows become entries or none do. The upsert into `category_memory` is done by a small security definer helper in `private` that only accepts the caller's own household and only for rows the caller is approving.
- `private.import_match_key(text)`: lowercase, digits and `#` removed, spaces collapsed, trimmed (B-2 (a)). Used by the function and by the duplicate view.
- `public.import_row_matches` view (security invoker): for each row in the list, the remembered category (if live) and whether it looks like a copy (B-3).

### D-3. The phone
- **Import page** (through ShellPage, parents only, as now): the template card, Pick a file, and the budget and account choice. Picking a file reads and checks it as now, shows refused rows with their reasons, and **Add N rows to the review list** saves the good rows into the list with the chosen budget and account. Rows already have a category picked when one is remembered.
- **Review list** on the same page, below: the count line ("12 rows to review, 2 look like copies"), then each row with date, description, amount, a category chip that opens the household's categories (the row's type first: Money out categories for spent rows, Money in for in rows, then the rest), and **Approve** and **Remove**. Then **Approve all** (B-3) and **Remove all**. A parent's category pick is saved on the row right away, so another parent sees it.
- After approving, the page stays on the list and says "Added 10 entries." with a link to the budget's entries.

### D-4. Nothing else changes
No native module, so no new phone build: it ships as an update to the current builds. No change to entries, splits, budgets or who can edit them. Children still never see Import.

## Tests
- pgTAP `stew140_import_review.test.sql`: parent-only access to both tables; child and other household refused; insert needs an editable budget and its account; the 500-row cap; approve moves rows into entries with the right columns, remembers categories (latest pick wins, no-category leaves the memory alone), deletes the approved rows, and is all-or-nothing when one row fails; a deleted category isn't offered; the match key (capitals, digits, `#`, spaces); copy detection against entries and within the list; nobody can write `category_memory` directly; client-reads list updated.
- Vitest: the four-column template and refusing the old header; rows to insert into the list; offered categories ordered by type; count line and labels; Approve all leaves copies; the screen's source checks (ShellPage, parents only).

## Phone taps (for the batch PR)
1. Share the template from Import and check it has four columns.
2. Import a file of 5 rows into a budget: the 5 rows appear in the review list with no categories.
3. Pick categories for 3 rows, Approve all: 5 entries appear in the budget.
4. Import the same file again: all 5 rows show "Looks like a copy", and the 3 picked before come with their categories already chosen. Approve all adds nothing; Remove all clears the list.
5. Import a file with a new store name, pick a category, close the app, open it again: the row is still in the list with its category.
6. As a child: Import isn't in the menu.
