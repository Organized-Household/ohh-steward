# DIP — S11.7 CSV import

| Field | Value |
|---|---|
| Story | S11.7, E11 Extras (OWNER_CHANGES.md OC-11; Jira STEW-123). Batch 3, eighth story (holding branch `stories/family-testing-3`). |
| DIP ID | DIP-S11.7 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-14 |
| Readiness | Approved. Owner, Dec 14 13:07 UTC: "Choose file button" (B-1 (a)) and "2-ok" (B-2 (a), the template as proposed). The reviewer approved B-3 (a), B-4 (a) and B-5 (a). Built as below. |
| Sources | BACKLOG.md S11.7 (AC1 to AC3; screen Import, pattern AddSpending form); DVP TC-11.7-1 to TC-11.7-3 and step 52 ("Owner-defined CSV template, no account numbers; parse on phone, validate each row, preview; insert through RLS"); PIB C8 (no account or card numbers, "CSV import uses an owner-defined template with no account numbers or names") and §scope ("CSV import from a file on the phone"); PSDD §1.3 item 7; OC-11; DIP-S6.3 (add an entry), DIP-S11.6 (splits are out of scope for import) |

## What is already there
- An entry is one `public.transactions` row. Add spending (`apps/mobile/app/(app)/add-spending.tsx`, `lib/transactions.ts`) inserts it straight into the table. The database decides who may write (`private.can_edit_budget`), records who added it (trigger) and refuses amounts and descriptions outside their limits (`transactions_amount_range`, `transactions_description_length`).
- The phone may insert only `household_id, budget_id, balance_record_id, category_id, direction, amount, description, occurred_on`. `source` is set by the database (`manual` for anything the phone adds).
- Categories are household-wide (`public.categories`, by name per household).
- The phone has no way to pick a file today. `expo-file-system` is already in the build (it comes with `expo`), so reading a file needs nothing new; picking one does (`expo-document-picker`, a native module).

## Blocking Questions / Decisions Required

### B-1. How the file gets into the app
- **(a) Recommended:** pick the file with the phone's own file picker (`expo-document-picker`, Expo's own module, the SDK 58 version). This is what the PIB says ("CSV import from a file on the phone") and what people expect. It is a new native module, so both fingerprints change and the phones need a new build. S11.1 and S11.10 already change the fingerprints at the end of batch 3 and Joseph triggers one set of new builds for the batch, so this adds no extra build. It does need Joseph's word, because his rule so far is that only S11.1 and S11.10 add native modules.
- (b) Paste the file's text into a box on the Import screen. No native change and no new build, but people have to open the file elsewhere, copy everything and paste it, which is awkward on a phone and isn't "from a file".
- (c) Both: the picker, and a paste box as a fallback. More to test for little gain.

### B-2. The template (owner-defined; Joseph to accept)
- **(a) Recommended:** a plain CSV (comma-separated, UTF-8, a header row first), with exactly these five columns in this order:

  | Column | What goes in it | Example |
  |---|---|---|
  | `date` | The day, as YYYY-MM-DD. Not after today. | 2026-12-12 |
  | `description` | What it was, 1 to 200 characters. | Costco run |
  | `amount` | More than 0 and up to 1,000,000, with at most 2 decimals, a dot as the decimal mark, no currency sign, no thousands separators, no minus sign. | 60.00 |
  | `type` | `spent` or `in`. | spent |
  | `category` | A category name the household already has (any capital letters), or empty for no category. | Groceries |

  No account column, no account or card numbers, no names of banks or people (PIB C8): the account is picked on the Import screen (AC1). A field may be in double quotes (so a description can hold a comma). Up to 200 rows and 100 KB per file. A one-page template file `steward-import-template.csv` with the header and two invented rows is added to the repo's `documentation/` and its text is shown on the Import screen so a parent can copy it.
- (b) A different set or order of columns that Joseph names.

### B-3. What makes a row refused (AC2)
- **(a) Recommended:** the whole file is refused, with nothing shown to save, when the header isn't exactly the five template columns (in any capital letters), when it isn't text, or when it is over the size or row limits. Otherwise each row is checked on its own and a refused row is shown in the preview with its reason and is never saved:
  - the wrong number of fields;
  - a field that starts with `=`, `+`, `-`, `@`, a tab or a carriage return (a spreadsheet formula), wherever it is;
  - a run of 8 or more digits in the description or category, counting digits separated only by spaces or dashes (an account or card number). The date and amount have strict formats of their own that can't hold one (a date's 8 digits are its own format);
  - a date, description, amount or type outside the template's rules.
  Nothing in the file is ever run: it is read as text, split into fields and checked; formulas are refused, never worked out.
- (b) Refuse the whole file when any row is wrong. Simpler to explain, but one stray row blocks an otherwise good file.

### B-4. A category name the household doesn't have
- **(a) Recommended:** the row is kept and saved with no category, and the preview says "No category (Dining isn't a category)". It can be changed later on the entry.
- (b) Refuse the row.
- (c) Make the category. That adds categories from a file without a separate step, which is more than the ACs ask.

### B-5. Who sees Import
- **(a) Recommended:** parents, as the story says ("As a parent"): an **Import** item in the menu for parents only, and the account picker offers the accounts in budgets the parent can edit (the same list as Add spending). The database rules don't change: a child who could reach the screen another way is still limited to their own budget by `can_edit_budget`.
- (b) Everyone who can add an entry, children included.

## Decisions

### D-1. No database change
The rows are saved with one insert of all the good rows into `public.transactions`, through the same columns and access rules as Add spending (DVP "insert through RLS"). One insert is one statement, so either every good row is saved or none is (a refused row from the database, such as a deleted category, saves nothing and says so). No migration, no new function, no grant change. `source` stays `manual` (the phone can't set it), so imported entries look like any other entry and can be edited or deleted the same way.

### D-2. Reading the file (TC-11.7-1, TC-11.7-2)
`apps/mobile/lib/csv-import.ts`, plain TypeScript with no package:
- a small CSV reader for the template only: fields split by commas, double quotes around a field allowed (a doubled quote inside is one quote), lines ending in LF or CRLF, a UTF-8 byte-order mark at the start dropped, blank lines skipped;
- the B-2 header check and limits;
- the B-3 and B-4 row checks, giving for each row either a draft entry (date, description, amount, type, category id or none) or the reason it is refused;
- nothing is evaluated, imported or opened from the file's text.

### D-3. The Import screen (pattern AddSpending form)
`apps/mobile/app/(app)/import.tsx`, rendered through ShellPage:
1. The template: its columns in one short list and a "Copy template" button that copies the header and two example rows.
2. **Pick a file** (B-1). After picking, the file is read and checked on the phone.
3. **Account:** the same account picker as Add spending (budget chip, then the budget's live accounts, the main spending account first).
4. **Preview** (AC1, AC3): a count line ("12 rows to add, 2 refused"), each good row as it will be saved (date, description, category, amount), then each refused row with its row number and reason.
5. **Add 12 entries** saves the good rows into the chosen account (D-1) and goes to Transactions. **Cancel** clears the preview and saves nothing (AC3). Leaving the screen saves nothing either.
- A file with no good rows shows the reasons and no Add button.

### D-4. Phone builds
With B-1 (a), `expo-document-picker` is added to `apps/mobile` at the version Expo SDK 58 lists, and both fingerprints change. It lands in the holding branch with the rest of batch 3; the batch goes to dev in one merge after S11.1 and S11.10, and Joseph triggers the new phone builds then. Until those builds are on the phones, the Import screen isn't reachable by an over-the-air update, because the update is only offered to builds with the matching fingerprint. With B-1 (b) nothing changes.

## Out of scope
Bank connections and bank file formats (OFX, QFX, bank CSV layouts); account or card numbers anywhere; importing splits (S11.6) or goal moves; spotting rows already imported before (an import twice adds them twice; the person can delete them on Transactions); making categories from a file (B-4 (c)); importing on the web.

## Tests
- Vitest `lib/csv-import.test.ts`:
  - TC-11.7-1: a template file gives one draft per row with the right date, description, amount, type and category; quoted fields with commas and doubled quotes; CRLF and a byte-order mark; the account picked is the one sent; the insert holds only the allowed columns.
  - TC-11.7-2: a wrong or missing header, too many rows, too large a file refuse the whole file; a formula in any field (`=`, `+`, `-`, `@`, tab, carriage return), 8 or more digits in the description or category (also split by spaces or dashes), a bad date, a future date, an empty or too long description, a zero, negative, 3-decimal or comma-thousands amount, a bad type and a wrong field count each refuse that row with its reason; an unknown category keeps the row with no category (B-4); nothing in the file is evaluated.
  - TC-11.7-3: Cancel and leaving save nothing (no insert call); a database refusal saves nothing and says so.
- Existing pgTAP access tests already cover who may insert into `transactions`; no new SQL test because there is no database change (D-1).
- Repo checks: client-reads list unchanged (the screen reads accounts and categories through the existing helpers); the shell test lists the new screen as rendering through ShellPage.

## Phone taps for Joseph (invented data)
These need the new phone build from the end of batch 3 (D-4).
1. Make a file `test-import.csv` on the phone (or in Files) with:
   ```
   date,description,amount,type,category
   2026-12-10,Costco run,60.00,spent,Groceries
   2026-12-11,"Pizza, Friday",24.50,spent,Dining
   2026-12-12,Gift from Lola,50.00,in,
   2026-12-12,=HYPERLINK("x"),5.00,spent,Groceries
   2026-12-12,Card 4111 1111 1111 1111,5.00,spent,Groceries
   ```
2. As a parent, menu → **Import**. Tap **Pick a file** and pick `test-import.csv`.
3. Under **Add to**, keep your main spending account (it is picked first). The preview says 3 rows to add and 2 refused: row 5 (a formula) and row 6 (looks like an account or card number). "Pizza, Friday" shows "No category (Dining isn't a category)" unless your household has Dining.
4. Tap **Cancel**: the preview clears. Open Transactions: nothing was added.
5. Import the file again and tap **Add 3 entries**. Transactions shows the three entries in December; the account went down by $84.50 and up by $50.00.
6. Sign in as a child: the menu has no Import.

## As built
- **B-1 (a):** `expo-document-picker` 58.0.5 (the version Expo SDK 58 lists) is added to `apps/mobile`. `expo-file-system` 58.0.17 is now listed in `apps/mobile/package.json` too: it was already in the build through `expo` (same version, already in the lockfile), and the screen reads the picked file with it, so the app names what it imports. No config plugin is needed (no iCloud setting). The lockfile passes the supply-chain policy.
- **Fingerprints** after S11.1, S11.10 and S11.7: Android `f2f5a0fd5af481591fc82462b1e29994a1b278db`, iOS `13e41ffcb61fe3d27dbfa52bb633a0637c6c183e`. The batch's new phone builds carry all three; Import isn't reachable by an over-the-air update before them (D-4).
- **Reading the file:** `lib/import-files.ts` is the only file that imports the picker and the file system. The picker offers one file (CSV, plain text, and the labels Android and iOS give CSV files) and copies it into the app's cache. `pickImportFile` (in `lib/csv-import.ts`, tested with a stand-in) refuses a file over 100 KB from its size before reading it, reads the copy as text, and removes the copy afterwards whether or not it could be read. The text then goes through `readImportFile` as designed (D-2), which still checks the size, the text and the header.
- **Screen:** `app/(app)/import.tsx`, through ShellPage, with Back to My budget. It loads the same budgets, accounts, categories and household date as Add spending (`loadForm`), so it adds no reads of its own. Order: a one-line intro, the template card, **Pick a file** (then **Pick another file** and the file's name), the whole-file reason if the file is refused, then the budget chip (only when the parent can edit more than one budget), the preview with **Add to** account chips (main spending account first), the count line, good rows, refused rows, **Add N entries** and **Cancel**. Add saves in one insert and opens Transactions on that budget. If the database refuses because a category or account changed (23503), the screen reloads and reads the same file again against the new lists; nothing was saved.
- **"Copy template" became "Share template"** (the reviewer's no-clipboard rule): it opens the phone's share sheet with the template text, titled `steward-import-template.csv`.
- **Menu:** **Import** sits after Transactions in Money, for parents only (B-5 (a)).
- **Tests:** 914 mobile tests pass, 8 new for picking (cancel, size refused before reading, size asked of the file when the picker doesn't say, unreadable file, picker failure, copy removed on every path, a failed removal keeps the result) and 2 source checks (one file, copied, no base64; the screen saves only from Add and makes no reads of its own). The menu tests list Import as a parent-only row.

