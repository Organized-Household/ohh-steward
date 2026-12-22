# DIP — STEW-188: Default categories come from a database table

| Field | Value |
|---|---|
| Story | STEW-188, filed Dec 22, 2026 at Joseph's request. His go: "go, on STEW-188" (Dec 22, 10:16 AM). |
| DIP ID | DIP-STEW-188 |
| Author | BHong (build helper) |
| Date | 2026-12-22 |
| Readiness | For the reviewer. **Data change** (one migration, one new function). Three choices (B-1 to B-3) with defaults. |
| Sources | migrations `20261212062200_budgets_and_money.sql` (categories), `20261212070500_access_rules.sql` (category grants and policies, `private.current_person()`), `20261213120000_category_names_unique.sql` (live-name index), `20261215080000_category_kind.sql` (`category_kind`); mobile `lib/categories.ts` (`STARTER_CATEGORIES`, `addCategories`), `components/FirstSetup.tsx` (step 1 "Use these"), `app/(app)/categories.tsx` (suggested list); STEW-187 (PR 151); STEW-138 (shared `ohh` schema idea) |

## Today
- The starter list (13 names since STEW-187) is a constant in the phone app. First setup step 1 shows it with "Use these"; the Categories screen shows it as removable suggestions while the household has no live categories.
- "Use these" inserts the names from the phone with the parent's own rights (parent-only insert policy). A change to the list needs an app update, and a phone that hasn't updated keeps the old list.

## Decisions
- **D-1. Table (scope 1).** A new table `public.default_categories`:
  - `id` (identity), `name text not null` (same 1 to 60 character check as categories), `kind category_kind not null default 'expense'`, `sort_order integer not null`, `active boolean not null default true`, `created_at`.
  - Unique on `lower(btrim(name))`, so the list can't hold the same name twice.
  - Seeded with today's 13 names in today's order, all Money out: Groceries, Eating out, Transport, Home, Bills, Fun, School, Clothes, Gifts, Savings, Charity, Investment, Other.
  - RLS on. `authenticated` may **select** active rows only (policy `using (active)`), through a column grant on `name, kind, sort_order`. No insert, update or delete for `anon` or `authenticated`; `anon` gets nothing. It holds no household data, so there is no household check on reads.
- **D-2. Adding the defaults is done by the database (scope 2).** A new function `public.add_default_categories(p_names text[] default null) returns integer`:
  - `security definer`, `set search_path = ''`, execute revoked from `public` and `anon`, granted to `authenticated`.
  - The caller must be an active **parent** (`private.current_person()` with role `parent`); anyone else gets `not_allowed` (42501), which the phone already maps to "Only parents can change categories."
  - Adds the active default rows (name and kind from the table, in `sort_order`) to the caller's own household. With `p_names`, only the rows whose names are in it (same case and space rule); names not in the table are ignored, so the phone can only pick from the list, not add free text this way.
  - Skips any name that already has a live category in the household, and uses `on conflict do nothing` on the live-name index for the race with a second parent. A deleted category with the same name doesn't block (same as today).
  - Returns how many it added. Calling it twice adds nothing the second time.
- **D-3. The phone reads the list from the table (scope 3).** First setup step 1 and the Categories screen's suggestions read `default_categories` (active rows, by `sort_order`). "Use these" and "Add suggested" call `add_default_categories` (with the parent's remaining picks on the Categories screen). Messages stay as today: "Categories added", "Someone else just added categories, so the list was reloaded" when it added 0, and the existing failure line. If the list can't be read, step 1 shows the failure line with "Edit categories" still there, and the Categories screen shows no suggestions.
- **D-4. Remove the hardcoded list (scope 4).** `STARTER_CATEGORIES` and the starter path in `addCategories` are removed from the app in the same PR. Phones still on the old update keep working: they insert their own list with the existing parent-only insert rights, which this story leaves as they are.
- **D-5. Changing the list later (the story's goal).** A row edit in `default_categories` (rename, reorder, set `active` false, add a row) changes what new households see the next time the screen loads, with no app release. Existing households are not changed (out of scope).

## Scope
- One migration (D-1, D-2) with pgTAP tests, mobile changes (D-3, D-4), `database.types.ts` regenerated for the table and function. No web change, no native module, so the fingerprint is expected unchanged and the phone part ships as an OTA update.
- Order on dev: the merge runs the DB workflow (migration) and the phone update on the same push. A phone that opens the new update before the migration lands shows the failure line in step 1 for a minute; nothing is written. Prod gets the migration with REL-1 in January.

## Choices for the reviewer
- **B-1. How Joseph edits the list.** (a) He edits rows himself in the Supabase Table Editor, on dev and later prod. That's his own change, not SQL run by a session. (b) Every change goes through a reviewed migration (still no app release, but needs a PR). **Default: (a)**, which is the story's goal; (b) stays available any time.
- **B-2. Where the table lives.** (a) `public`, beside `categories`. (b) A new schema now, ahead of STEW-138. **Default: (a).** The list is Steward's budget categories, not shared with the chore app, and STEW-138 can move it with the rest when that schema is made.
- **B-3. When defaults are added.** (a) As today: the parent presses "Use these" in first setup, or picks from the suggestions. (b) Automatically when the household is registered. **Default: (a).** It keeps first setup and the parent's choice as they are; (b) would change step 1 for new households and is its own decision for Joseph.

## Tests
- pgTAP: the 13 rows in order; `anon` reads nothing and can't call the function; `authenticated` reads active rows only and can't insert, update or delete; a child or other adult gets `not_allowed`; a parent adds all 13 with the table's kinds; a second call adds 0; `p_names` adds only those (ignoring case and spaces) and ignores names not in the table; an existing live name is skipped; a deleted category of the same name doesn't block; an inactive row is never added; another household is never touched.
- `lib/categories.test.ts`: reading the list (order, empty and failed reads), the function call's messages (added, 0 added, not allowed, failed); old starter tests replaced.
- Existing tests unchanged and passing.

## Phone taps (after the OTA)
1. New household: first setup step 1 lists the 13 names, Charity and Investment before Other. Press "Use these": step 1 is Done and Categories shows the 13.
2. Another new household: Categories, remove two suggestions, press Add: the other 11 are added.
3. Joseph sets `active` false on one row in the Table Editor (dev). A third new household no longer sees it.
