# DIP — STEW-160: Favourites (one-tap repeat purchases)

| Field | Value |
|---|---|
| Story | STEW-160, from the owner's request of Dec 16, 2026 (his daughters' idea): a heart on Add spending and on each Transactions card; favourites show as pills at the top of Add spending and fill the form in one tap. Name "Favourites", heart icon (owner, Dec 16). |
| DIP ID | DIP-STEW-160 |
| Author | Persona 5 (Forge v3) |
| Date | 2026-12-16 |
| Readiness | Approved by the reviewer on Dec 16, 2026: B-1 (a), B-2 (b); pgTAP to show a parent can't use a child's entry and a child can't use the household budget. |
| Sources | Migrations `20261212062200_budgets_and_money.sql` (transactions), `20261212070500_access_rules.sql` (`current_person`, `can_edit_budget`), `20261215050000_transaction_splits.sql`, `20261213200000_goal_moves.sql`; mobile `app/(app)/add-spending.tsx`, `app/(app)/transactions.tsx`, `lib/transactions.ts`, `lib/entries.ts`, `lib/colour-pair.ts` |

## Scope
- Each person keeps up to 8 favourites of their own. A favourite is a snapshot of one entry: direction, amount, what it was, category, account (Paid from / Into) and budget.
- Add spending: a heart beside "What was it"; pills at the top; tap fills the form with today's date; long-press removes.
- Transactions: a heart on each card the person may favourite; tap to add, tap a filled heart to remove the favourite only.
- Saving from a pill is an ordinary new entry, so a child's daily limit and Ask to buy work exactly as today.
- No change to how entries are saved, to balances, to the daily limit, or to web.

## Decisions
- **D-1. Table** `public.favourites`:
  - `id`, `household_id`, `person_id` (set by the database from `current_person()`, never sent), `budget_id`, `balance_record_id` (nullable, `on delete set null`), `category_id` (nullable, `on delete set null`), `direction`, `amount numeric(12,2)` (same range check as transactions), `description` (same 1–200 check), `match_key text` (lower, trimmed description + category, kept by the database), `use_count integer >= 1`, `last_used_at`, `created_at`.
  - Foreign keys keep the person, budget, account and category in the same household (the `(household_id, id)` pattern already used).
  - `unique (person_id, match_key)`: same name and category is one favourite.
  - Deleting a person or budget removes their favourites (cascade).
- **D-2. Which budgets.** Only the person's own personal budget, and the household budget for a parent, and only while `can_edit_budget` is true. A parent viewing a child's Transactions sees no hearts on the child's entries (favourites are "their own, for their own budget").
- **D-3. One write path: `public.save_favourite(p_transaction_id uuid) returns jsonb`**, security definer, `search_path = ''`, granted to `authenticated` only.
  - Reads the entry; refuses (`favourite_not_allowed`, 42501, same answer for unknown, deleted, other household, other person's budget) unless D-2 holds and the entry is live and not a goal move (`transfer_id` null).
  - Locks the caller's person row, so two quick taps can't pass the cap together.
  - Same `match_key` already there: updates amount, direction, account (newest wins), `use_count + 1`, `last_used_at = now()`.
  - New: refuses at 8 with `favourites_full` (P0001); otherwise inserts with `use_count 1`.
  - Returns `{id, created}`.
  - Split entries: see B-2.
- **D-4. Access rules.** RLS on; read and delete only where `person_id` is the caller's person. No insert or update grant to clients (the function is the only writer). Parents can't read a child's favourites and children can't read anyone else's.
- **D-5. Add spending.**
  - Pills: one sideways-scrolling row at the top, my favourites for budgets I can still edit, ordered `use_count desc, last_used_at desc`, at most 8. Each reads name and amount ("Bus pass $45.00").
  - Tap: switches to the favourite's budget, fills direction, amount, what it was, category (if still live), account (if still live, else the default account), today's date; heart shows filled. The person reviews and taps Save.
  - Long-press: asks "Remove Bus pass from Favourites?" with Remove / Keep, then deletes the row.
  - Heart beside "What was it": outline when off, filled in the person's colour-pair main colour when on. It's a choice for this save only. If it's on at Save, the entry is saved first (insert now returns its id), then `save_favourite` runs. Saving from a pill with the heart on bumps that favourite and keeps the newest amount, so there's no duplicate.
  - When there are already 8 and the name and category don't match one, turning the heart on shows "You have 8 favourites. Remove one first." and the heart stays off. If the database still refuses after the entry is saved, the entry stays saved and the message shows on Transactions' next open (B-1).
  - Not shown when editing an existing entry (`?entry=`).
- **D-6. Transactions.**
  - Each card in a budget from D-2, that is live and not a goal move, gets a heart on the right of the card (its own 44-point tap target, so it doesn't open the entry).
  - Filled when a favourite with the same `match_key` exists. Tap outline: `save_favourite`, then "Added to Favourites." Tap filled: deletes that favourite, then "Removed from Favourites." The entry is never touched.
  - At 8: "You have 8 favourites. Remove one first."
- **D-7. Code.** New `lib/favourites.ts` (loading, `matchKey` mirroring the database, pill label, `saveFavourite`, `removeFavourite`, messages). `addEntry` returns the new entry's id (`insert(...).select('id')`). Heart icon from `lucide-react-native` (already a dependency). New screens: none; both pages already render through ShellPage.

## For the reviewer
- **B-1. When the cap is hit after Save** (rare: only if favourites were added on another device meanwhile). (a) Entry saved, a short line says it wasn't added to Favourites, then the page closes as usual. (b) Stay on the page with the message. I suggest (a).
- **B-2. Split entries.** (a) Allow them; the pill fills the amount with no category. (b) No heart on split entries. I suggest (b), since a pill can't refill the parts.

## Tests
- New pgTAP `stew160_favourites.test.sql` (invented household only):
  - child under 18 saves from their own entry: created; same name + category again: one row, newest amount, `use_count` 2;
  - name differs only in case or spaces: same favourite; different category: a second favourite;
  - 9th distinct favourite refused with `favourites_full`; 8 stay;
  - parent on own entry and on household entry: ok; parent on a child's entry: `favourite_not_allowed`; other parent's budget, other household, deleted entry, goal move, unknown id: refused;
  - child can't save from the household budget; grown child (18+, signed in) on own entry ok;
  - read: each person sees only their own; parent sees none of the child's; delete by another person removes nothing;
  - clients have no insert or update grant; direct insert refused (42501); anon and public can't run the function;
  - deleting the entry later leaves the favourite (snapshot); deleting the account sets it to null.
- Mobile `lib/favourites.test.ts`: `matchKey`, pill label, ordering, fill from a favourite (gone category or account), heart rules (which budgets, goal moves, splits), cap message, RPC call shape and error mapping; source checks that Add spending and Transactions show the heart, the heart uses the colour-pair main colour, and neither sends `person_id`.
- Existing transaction tests stay; `addEntry` tests updated for `.select('id')`.

## Fingerprint
JavaScript and SQL only (lucide is already installed). Expected unchanged, so an update over the air. I'll confirm before the PR.

## Phone taps (after the update reaches the phone)
- Add spending: type "Bus pass", $45, Transport, tap the heart, Save. Open Add spending again: a "Bus pass $45.00" pill is at the top. Tap it: the form fills with today's date. Save.
- Transactions: the Bus pass cards show a filled heart. Tap one: "Removed from Favourites." Tap again: "Added to Favourites."
- Long-press the pill on Add spending, Remove: it's gone.
- As a child over their daily limit, save from a pill: Ask to buy shows as usual.
