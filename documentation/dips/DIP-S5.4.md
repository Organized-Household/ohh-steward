# DIP — S5.4 Household categories with a starter list

| Field | Value |
|---|---|
| Story | S5.4 (Epic E5 People and household administration), Backlog Rev 2 |
| DIP ID | DIP-S5.4 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-13 |
| Readiness | Approved by the reviewer Dec 13, 2026 with B-1 (a) and two notes, folded in below (D-4 "no categories yet"; D-5 two parents adding the starter list at once). No owner Blocking Question. Picked now because it is next in the approved sequence (S6.1, S5.4, S6.7, S6.5, S6.2, S6.3) and needs no Stripe (owner, Dec 13: not ready for Stripe). |
| Sources | BACKLOG.md S5.4 (and S6.1 D-2 Menu rows, S6.3, S6.6); PIB §6.1 Category, §6.2; PSDD FC-12, J2 steps 2–3, §8 item 1 (starter list); ATD §2 (ordinary writes through PostgREST and RLS), §3 soft delete, table `categories`, name limit 1–60; DVP TC-5.4-x, VC-1–VC-9; Execution Manifest §1.1, §1.2, §5.3; migrations 20261212062200 (`categories`), 20261212070500 (grants `insert (household_id, name)`, `update (name, deleted_at)`; policies `categories_read`, `categories_parent_insert`, `categories_parent_update`); DIP-S6.1 D-2 (Categories row: parents only), D-6 (`loadMe`); DIP-UX1 D-5 (Back and title) |

## What already exists
The table, its 1–60 name check, members-read and parents-write rules, and the column grants all came with S2.2 and S2.4, and S2.4's tests already refuse a child's insert. What is missing for the ACs: the duplicate rule (AC4), the screen (AC1–AC3), and the Menu row's address.

## Blocking Questions / Decisions Required

No question for the owner. One question for the reviewer (B-1); the DIP is written to the recommended answer.

### B-1. How the starter list is "accepted or edited" (AC1; reviewer)
- **(a) Recommended:** when the household has no categories, Categories shows "Suggested categories": the 11 starter names, each with a Remove button, then "Add these categories" (primary) and "Start with an empty list" (secondary). Removing only changes the suggestion on the phone. "Add these" saves the names still listed in one insert. After that every category can be renamed or deleted like any other. "Start with an empty list" hides the suggestion for this visit and shows the add field; with still no categories, the suggestion comes back next time.
- (b) One "Use the suggested list" button that adds all 11, editing only afterwards.

### D-1. Duplicate names (AC4; migration `20261213120000_category_names_unique.sql`)
A partial unique index: `categories_household_name_live_key` on `(household_id, lower(btrim(name))) where deleted_at is null`. So "Food", "food" and " Food " count as the same name within a household; another household may use the same name; a deleted category's name can be used again. Restoring a deleted category whose name is now taken is refused by the same index (there is no restore screen). The dev database has no categories yet (the dev seed adds none), so the index builds cleanly; if it ever met duplicates the migration would fail and stop, not change data.

### D-2. Who changes categories (AC2, AC3)
No change to grants or policies. Parents (owner or not) insert and update through PostgREST; children and other adults are refused by `categories_parent_insert` and `categories_parent_update` (role = parent). Delete is `update set deleted_at = now()`; there is no DELETE grant, so rows are never removed, and transactions and budget lines keep their `category_id`, so past spending keeps the label (AC2). Members keep reading deleted rows (the S2.4 read policy has no `deleted_at` filter), which is how a past transaction still shows its label.

### D-3. One list for every budget (AC2)
Categories belong to the household, not to a budget (ATD), so a change applies to every budget by design. Per-budget categories are out of scope (Backlog).

### D-4. The screen (AC1–AC3; pattern: People list)
New `app/categories.tsx`, opened from the Menu's "Categories" row (parents only, DIP-S6.1 D-2), which now gets the address `/categories`. Back and title "Categories" on top (UX1 D-5).
- **Parents, with categories:** an add field "New category" with "Add"; then the live categories sorted by name (case ignored), each row showing the name with "Rename" and "Delete". Rename turns the row into a field with "Save" and "Cancel". Delete asks in the row: "Delete “Fun”? Past spending keeps this label." with "Delete" (danger) and "Cancel".
- **Parents, no categories yet:** the starter list as in B-1 (a). "No categories yet" means no live (not deleted) categories, so the suggestion shows again if a parent deletes them all (reviewer note 1).
- **Child or other adult** (only by typing the address; the Menu hides the row): the list read-only, with "Only parents can change categories."
- Names are trimmed before saving; 1–60 characters, counted as characters a person sees (`Array.from`).

### D-5. Messages
- Duplicate (check on the phone first, and the database's 23505): "You already have a category called “Fun”."
- Two parents adding the starter list at once: the second insert meets the index, fails as a whole and saves nothing (23505). The phone reloads the list and says "Someone else just added categories, so the list was reloaded." (reviewer note 2).
- Too long: "Use 60 characters or fewer." Empty: "Enter a name."
- Refused (42501, or an update that changed no row): "Only parents can change categories."
- Anything else: "Couldn't save. Check your connection and try again."
- Saved: "Category added.", "Category renamed.", "Category deleted.", "Categories added."

### D-6. Phone logic (`lib/categories.ts`)
`STARTER_CATEGORIES` (the 11 names in PSDD order), `normalizeName`, `categoryNameError(name, existing, exceptId?)`, `sortCategories`, `loadCategories(client)` (live rows only, `id, name`), `addCategories(client, names)` (one insert), `renameCategory`, `deleteCategory`, and `messageFor(error)`. Every decision the screen makes is in these, so they carry the unit tests (as DIP-S6.1 D-9).

### D-7. No new build
A new screen, a lib file and a migration. No app.json change and no new package, so the phone takes it by EAS Update; I check the runtime fingerprint before the PR.

### D-8. Not built here
Per-budget categories; a restore screen; reordering; category colours or icons; choosing a category on a transaction (S6.3) or a budget line (S6.5); a history entry for category changes (S2.6 does not audit categories and no AC asks for it).

## Acceptance checks
- AC1: a parent in a household with no categories sees the suggested list, can remove names from it, and adds the rest in one step; or starts empty.
- AC2: a parent adds, renames and deletes; a deleted category leaves the list, and a transaction that used it still reads its name.
- AC3: a child and an other adult are refused insert and update by the database; the screen shows them a read-only list.
- AC4: a name that matches a live category in the same household, ignoring case and outer spaces, is refused on the phone and by the database.

## Tests
- pgTAP `s5_4_categories.test.sql`: the index exists and is partial; duplicate refused (same case, other case, outer spaces) with 23505; same name in another household allowed; a deleted name can be reused; rename into a live name refused; one insert of several names with one duplicate saves none (also the case of a second parent adding the starter list after the first); parent (owner and second parent) add, rename, soft delete; child and other adult insert and update refused; no DELETE privilege; after soft delete a transaction keeps its `category_id` and the name is still readable; members of another household read nothing.
- Vitest `lib/categories.test.ts`: starter list is the 11 names; trimming, length by characters, case-blind duplicates, rename to its own name allowed; the suggestion shows only with no live categories (also after all are deleted); sorting; message mapping, including the starter-list 23505 message; insert sends trimmed names only.
- Menu test: the Categories row opens `/categories` for parents and is absent for others.
- Break checks: drop the index, drop `lower(`, drop the `deleted_at is null` part, let the phone skip its duplicate check, give the row to children; each must fail a test.
- `pnpm run ci` and all pgTAP files locally.

## Owner steps
None to merge beyond the usual approval. On the phone after the update: Menu → Categories → Add these categories, then rename one, delete one, and try adding a name that already exists.
