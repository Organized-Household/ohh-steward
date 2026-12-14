# DIP — S5.5 Remove, archive, restore and hand off

| Field | Value |
|---|---|
| Story | S5.5 (Epic E5 People and household administration), Backlog Rev 2 |
| DIP ID | DIP-S5.5 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-14 |
| Readiness | Approved by the reviewer Dec 14, 2026 with B-0 to B-3 all (a). B-0: the owner's batch words (Dec 13: "continue on with stories 11 to 20, the same strategy with holding Branch") are the yes to build and test; tests run only on invented households (local pgTAP, Vitest fakes); nothing calls these functions or the route against fpdb-dev or any hosted project. Reviewer notes: database first, then Auth, with a plain message and a safe retry when Auth fails; "Delete for good" has a second confirm naming the person and is offered only when `is_minor()` is false, checked in the database; hand-off tests show the old owner stays an active parent and a removed or child target is refused; every new list and action renders inside People's ShellPage. Story 13 of family-testing batch 2. Needs no Stripe. |
| Sources | BACKLOG.md S5.5 (ACs 1 to 5; scope boundary "Out of scope here: Removing the last Parent or the owner without hand-off"; Execution Safety "Unsafe, Idempotent: No, removes access for real people; tested on invented households only"); PIB O2, A4, §6.2, PIB_REVIEW advisory note 2 ("If the adult child asks for it to be deleted, a parent should be able to delete it"); PSDD FC-13, J13, J14; ATD §3.4, §3.5 ("hand_off_owner(to_person_id) owner-only; target must be an active parent"), §3.7, §3.8 ("Remove a person: status removed, auth user banned, personal budget archived read-only; restore reverses it"); DVP row 27 ("remove_person(): status removed, auth user banned via route, budget archived read-only; Restore path with limit check; Owner hand-off via hand_off_owner(); Invented households only (Unsafe)"), TC-5.5-1 to TC-5.5-5, §4.2; Execution Manifest §5.3; migrations 20261212061500 (`person_status` enum with `removed`, `people_limit`, deferred `check_household_owner`), 20261212062200 (`follow_person_status`, `budgets.owner_person_id on delete cascade`), 20261212070500 (`current_person()` active only, `can_edit_budget` refuses archived), 20261212073000 (`people_audit` → `person_status_changed`, `households_audit` → `owner_changed`, append-only history with no FK to people), 20261214090000 (`household_people()` active only), 20261214100000 (`check_places` counts active people and open invites); apps/web/lib/reset-pin.ts (caller-token prepare, then secret-key Auth admin call); coordinator note Dec 13 (every new screen through the (app) shell; phone taps in the PR) |

## What already exists
Most of the rules this story needs are already in the database and tested:
- `people.status` can be `removed`. `private.current_person()` returns nothing for a removed person, so every access rule already hides every row from them the moment the status changes.
- `follow_person_status` archives the personal budget when its person stops being active and unarchives it when they return. `can_edit_budget` refuses edits on an archived budget, so it is read-only (AC1).
- `check_places` counts only active people and open invites, so a removed person frees a place, and `people_limit` raises `limit_reached` when a restore would go past 5 (or 1 on Individual).
- `people_audit` records `person_status_changed`; `households_audit` records `owner_changed` (AC2's history).
- `check_household_owner` (deferred) refuses any change that leaves the owner not an active parent. That already blocks "removing the owner without hand-off" and "removing the last parent" (the owner is always a parent).
- `kid_sign_in_begin` finds active children only, so a removed child's username and PIN stop working.
- `audit_events` has no FK to people, so history outlives a deleted person.

What is missing: there is no client update on `people` (by design), so nothing can change a status; there is no way to move the owner role; and Auth still lets a removed adult or parent sign in (they then see nothing, but AC1 says "can't sign in").

## Blocking Questions / Decisions Required

### B-0. The owner's yes for an Unsafe story (reviewer, maybe Joseph)
DVP §4.2 and the Backlog mark S5.5 Unsafe: the owner's recorded yes before the step, and destructive runs only on invented households. Joseph's words cover building stories 11 to 20 into the holding branch (Dec 13, 21:50), and S5.5 is on the batch list.
- **(a) Recommended:** treat the batch words as the yes to build and test. All tests run on invented households only: pgTAP on local Postgres and Vitest with fakes. I never call these functions or the route against fpdb-dev or any hosted project. The only real use happens after the batch PR merges, when Joseph himself chooses to remove someone on his phone. The PR says this plainly.
- (b) Ask Joseph for a separate yes before I write code.

### B-1. Which soft-deleted items AC4 covers (reviewer)
"A soft-deleted item" is open. What can be soft-deleted today: people (status removed), categories (`deleted_at`, no undo anywhere), transactions (own undo since S6.3), accounts (archive and restore since S6.7), budgets (`deleted_at` column, nothing sets it yet).
- **(a) Recommended:** removed people and deleted categories. People is the story's own item; categories are the only other soft delete a parent can do today with no way back. Restoring a category clears `deleted_at`; if a live category already has that name (the unique rule from 20261213120000), the restore is refused with "A category with this name already exists. Rename it first."
- (b) Removed people only; categories get their own story later.
- (c) Every soft delete, including budgets (nothing deletes them yet, so this adds untested code).

### B-2. Who may remove whom (reviewer)
AC1 says "a parent"; AC5 refuses children and other adults; the scope boundary keeps out removing the owner or the last parent.
- **(a) Recommended:** any active parent may remove or restore a child or an other adult. Only the owner may remove or restore another parent. Nobody may remove the owner or themselves (the owner hands off first, then the new owner can remove them).
- (b) Any parent may remove any non-owner person, other parents included.

### B-3. What "Delete archived budget" deletes (reviewer)
AC3 is "a removed adult child's archived budget". The budget cascades from its person, and the person row has nothing else worth keeping once the budget is gone.
- **(a) Recommended:** "Delete for good" on a removed child who is now 18 or older deletes the person row (which deletes their budget, its periods, lines, records, transactions, allowance and requests by the existing cascades) and their Auth user. It can't be restored. History rows stay (append-only, no FK). It is offered only for a removed child for whom `private.is_minor()` is false.
- (b) Delete only the budget and its data, and keep the removed person row so they could be restored later with a fresh empty budget. This needs the restore to create a new personal budget, which is new behaviour beyond the ACs.

## Decisions (no question needed)

### D-1. Database functions (new migration `20261214120000_remove_restore_hand_off.sql`)
All `security definer`, `set search_path = ''`, granted to `authenticated` only, run with the caller's own token so the existing triggers record the caller as the actor.
- `remove_person(p_person_id uuid) returns uuid` (the Auth user id, or null). The caller must be an active parent; the target in the same household, not the caller, not the owner; a parent target only when the caller is the owner (B-2 a). Sets `status = 'removed'`; the existing triggers archive the budget, free the place and write the history. Already removed: no change, returns the Auth id (so the route can finish the sign-in block on a retry).
- `restore_person(p_person_id uuid) returns uuid`. Same permission rules; target status `removed`. Sets `status = 'active'`; `people_limit` raises `limit_reached` when no place is free; `follow_person_status` unarchives the budget, and `check_budget_rules` raises its own limit if 6 budgets are live. Already active: no change, returns the Auth id.
- `delete_removed_person(p_person_id uuid) returns uuid`. Same permission rules; target must be `removed`, a child, and not a minor (B-3 a). Deletes the person row; returns the Auth id.
- `hand_off_owner(p_person_id uuid) returns void`. The caller must be the owner; the target an active parent in the household, not the caller. Updates `households.owner_person_id`; `households_audit` writes `owner_changed`.
- `removed_people() returns table (id, display_name, role, is_adult_child)` for active parents; empty for anyone else.
- If B-1 (a): `restore_category(p_category_id uuid) returns void`, parents only, same household, clears `deleted_at`, maps the unique violation to `name_taken`.
- Refusals raise `not_allowed` (42501); a missing or other-household id gives the same refusal, so ids can't be probed.

### D-2. The sign-in block (one web route)
`POST /api/people/manage` with `{ action: 'remove' | 'restore' | 'delete', personId }`, built like reset-pin.ts:
1. Check the token with Auth (401 if not accepted).
2. Call the matching function with the caller's token (403 on `not_allowed`, 409 with `limit_reached` and its hint on restore, 503 on anything else).
3. With the secret key: remove bans the Auth user (`ban_duration: '876000h'`); restore lifts the ban (`ban_duration: 'none'`); delete deletes the Auth user. No Auth user (sign-in type none): skip.
4. If the Auth step fails after the database step: remove and restore return 503 `auth_retry` and the phone says so plainly ("Removed, but their sign-in wasn't blocked. Try again." / "Restored, but their sign-in wasn't unblocked. Try again."); both are safe to repeat, and a repeat re-runs only the Auth step; delete logs one line with the person id and returns 500 `sign_in_not_deleted` (the user is already banned, so they still can't sign in).
No secret is logged or returned. The route reads only the settings it already reads.

Hand-off and category restore need no Auth step, so the phone calls those functions directly.

### D-3. The phone (People screen, through ShellPage)
- On each person's row (parents only, and only where B-2 allows): "Remove from household". The confirm says what happens: "{name} won't be able to sign in. Their budget is kept, read-only. One place is freed." Buttons "Remove {name}" and "Cancel".
- For the owner, on each other active parent: "Make account owner". Confirm: "{name} becomes the account owner. Only the owner can change visibility and remove parents." Buttons "Make {name} owner" and "Cancel".
- A "Removed" section (parents only) listing removed people with "Restore", and, where the database says the person is an adult child, also "Delete for good". It has two confirms: the first says "This deletes {name}'s budget and everything in it."; the second names the person again and says "This can't be undone." with "Delete {name} for good" and "Cancel".
- If B-1 (a): a "Deleted categories" list with "Restore" in the existing categories screen.
- Messages: saved, `not_allowed` ("Only a parent can do this." / "Only the account owner can do this."), `limit_reached` (its hint), network failure ("Couldn't reach Steward. Try again.").
- Display names only, never an email.

### D-4. No new build
JavaScript and SQL only; no native module. Fingerprints stay Android 522c6149… and iOS cbb8d83b….

### D-5. Not built here
Removing the owner or the last parent without hand-off; whole-household deletion (S3.5); any change to access rules beyond the new functions.

## Acceptance checks
- AC1: remove sets status removed, the budget is archived and can't be edited, places used drops by one, the removed person's token sees nothing, the route bans the Auth user, and `kid_sign_in_begin` no longer finds a removed child.
- AC2: hand-off moves `owner_person_id`, writes `owner_changed` with the old and new owner, and the old owner loses owner-only rights at once.
- AC3: delete removes a removed adult child, their budget and its rows; refused for a minor, an active person, a parent or other adult.
- AC4: restore brings the person back active with their budget unarchived and unchanged; refused with `limit_reached` when the places are full. Category restore (if B-1 a) brings the category back with its name.
- AC5: a child and an other adult are refused every function; a non-owner parent is refused hand-off and removing a parent; nobody can remove the owner or themselves; another household's parent is refused.

## Tests
- pgTAP `s5_5_remove_restore_hand_off.test.sql` on invented households: every AC above, the permission matrix, places used before and after, the budget read-only check, history rows written, the cascade on delete (and that `audit_child_budget_edit` does not fail or write odd rows during the cascade), the deferred owner rule still refusing anything that would leave no owner.
- Vitest for the route (fake deps: each refusal, each Auth failure, no Auth user, bad input), for the phone helpers (each call, each refusal mapped to its message, 0-row answers as failures), and static checks that People renders the new parts inside ShellPage and that each confirm is shown before the call.
- Break checks (each must fail a test, then reverted): let a non-owner parent remove a parent; skip the minor check on delete; drop the ban step; let hand-off target a child; treat `limit_reached` as success; show "Remove" to a child.

## Phone taps for Joseph (collected for the batch check)
Use an invented test person, not a family member:
1. People → add a test child (or use an existing test one) → their row → Remove from household → confirm. They move to Removed; places used drops by one; on the test child's phone, sign-in fails.
2. Removed → Restore on that person. They return with their budget as it was.
3. As owner: another parent's row → Make account owner → confirm. The owner badge moves; the visibility card is now theirs.
4. (Only with an invented adult child) Removed → Delete for good → confirm. They disappear from Removed.

## Owner steps
None to build. After the batch PR merges, any real removal is Joseph's own choice on his phone.
