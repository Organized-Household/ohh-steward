# DIP — S3.4 Delete my account and owner hand-off

| Field | Value |
|---|---|
| Story | S3.4 (Epic E3 Sign-in and sessions), Backlog Rev 2 |
| DIP ID | DIP-S3.4 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-14 |
| Readiness | Draft, waiting for the reviewer. Story 15 of family-testing batch 2. Needs no Stripe (cancelling the subscription is S3.5 only). |
| Sources | BACKLOG.md S3.4 (ACs 1 to 5; "Do NOT implement: deleting other people's accounts; archiving instead of deleting (store rule); cancelling the subscription (only S3.5 does)"; Execution Safety "Unsafe, Idempotent: No, deletes real accounts; must be tested on invented test households only"; Screen: Settings, pattern Menu list); PIB O1, C10, A13, §6.2, §6.6; PIB_REVIEW advisory note 1 ("A child can delete their own account and budget (store rule). Consider telling the parents when that happens."); PSDD FC-08, FC-13, J14 ("A single parent (the last Parent) has only the second way"; "Any other person: Settings → Delete account removes their account and personal budget after a confirmation"); ATD §3.8 ("route `/api/account/delete`. A non-owner: their person row, personal budget and its records are deleted, then their auth user; parents get a notice when a child deletes their account. The owner: refused unless they first hand off the owner role; the screen offers hand-off or whole-household deletion"), I3; DVP row 29, TC-3.4-1 to TC-3.4-5, §4.2; Execution Manifest §5.3; migrations 20261212061500 (`people.auth_user_id references auth.users` with no cascade, deferred `check_household_owner`), 20261212062200 (`budgets.owner_person_id on delete cascade`; transactions `created_by`/`updated_by on delete set null`), 20261212064000 (`notices`, `notice_kind`), 20261212073000 (`audit_events` has no FK to people; `households_audit` → `owner_changed`), 20261214120000 (`hand_off_owner`); apps/web/lib/people-manage.ts (caller-token database step, then secret-key Auth step); coordinator notes Dec 14 (treat as Unsafe like S5.5: test only on invented households; every new screen through the (app) shell; phone taps in the PR) |

## What already exists
- `hand_off_owner(p_person_id)` (S5.5): the owner makes another active parent the owner; `households_audit` writes `owner_changed`. That is AC2's first half and its history.
- `check_household_owner` (deferred) refuses any change that leaves the owner not an active parent, so a delete of the owner's own row is refused at commit unless the role moved first. The owner is always a parent, so a non-owner deleting themselves never removes the last parent.
- Deleting a `people` row removes, by existing cascades: their personal budget with its periods, lines, accounts, goals, transactions, allowance and purchase requests; their notices; their child sign-in row; invites they sent. Their entries in other budgets (for example the household budget) stay, with `created_by` set to null. `audit_events` has no FK, so history stays.
- `people.auth_user_id` has no cascade from `auth.users`, so the data must go first, then the sign-in (ATD §3.8's order).
- `notices` and the badge (S5.6) count every unread notice, of any kind.
- The S5.5 route shows the pattern: database step with the caller's own token, then the Auth step with the secret key.

What is missing: there is no way for a person to delete themselves, no notice kind for "a child deleted their account", and no Delete account entry in Settings.

## Blocking Questions / Decisions Required

### B-0. The owner's yes for an Unsafe story (reviewer)
DVP §4.2 and the Backlog mark S3.4 Unsafe. Joseph's batch words (Dec 13, 21:50: "continue on with stories 11 to 20, the same strategy with holding Branch") cover it.
- **(a) Recommended:** as for S5.5, the batch words are the yes to build and test. Every test runs on invented households only (pgTAP on local Postgres, Vitest with fakes, the route test on the CI's local Supabase). Nothing calls the function or the route against fpdb-dev or any hosted project. Real use happens only after the batch PR merges, when someone chooses to delete their own account on a phone. The PR says this plainly.
- (b) Ask Joseph for a separate yes before code.

### B-1. "Delete the whole household" while S3.5 isn't built (reviewer)
AC3 says the last parent is offered only "Delete the whole household" (S3.5). S3.5 is skipped in this batch (it needs Stripe and its own mockup).
- **(a) Recommended:** show the option as a row with "Coming soon" under it, not pressable, like the menu's unbuilt rows. The owner who is the last parent sees only that row, so they can't delete their account yet; the page says so in one line: "To leave, the whole household has to be deleted. That's coming soon." An owner with another parent sees Hand off and the same "Coming soon" row.
- (b) Hide the household row until S3.5; the last parent sees only the one-line explanation.

### B-2. When the sign-in can't be deleted after the data is gone (reviewer)
The data step and the Auth step are separate calls. If the Auth step fails, the person's data is already deleted but their sign-in is left with no person behind it.
- **(a) Recommended:** the route answers `sign_in_not_deleted` (500) and logs the Auth user id (no secret). The phone retries the route once at once. On that retry (and any later one), when the caller has no active person, the route checks with the secret key whether any `people` row still uses that sign-in. Only when none does, it deletes the caller's own sign-in and answers 204. A removed person (row still there) is still refused, so this can't be used to get around S5.5. If the retry fails too, the phone still signs out and says "Your account is deleted. Your sign-in couldn't be removed; we'll finish it the next time you open Delete account." (The leftover sign-in sees "Your account isn't part of a household yet.")
- (b) No retry: log only, like S5.5's follow-up 1.

### B-3. How strong the confirmation is (reviewer)
PSDD: "after a confirmation". S3.5 alone has a typed name.
- **(a) Recommended:** two steps, like S5.5's Delete for good: "Delete my account" opens a confirm card that says what goes ("Your account, your personal budget and everything in it are deleted for good. This can't be undone.") with "Delete for good" and "Cancel". For a hand-off the card also names the new owner: "{Name} becomes the account owner, then your account is deleted."
- (b) Also make them type DELETE.

## Decisions (no question needed)

### D-1. Notice kind (migration `20261214160000_child_deleted_notice.sql`)
`alter type public.notice_kind add value 'child_deleted_account'`, alone in its own file, because a new enum value can't be used in the transaction that adds it. A second file adds the payload check (`{name}`, a non-empty string, nothing else), in the style of `notices_visibility_payload`.

### D-2. The database function (migration `20261214160100_delete_my_account.sql`)
`delete_my_account(p_hand_off_to uuid default null) returns uuid` (the caller's Auth user id), `security definer`, `set search_path = ''`, granted to `authenticated` only. It acts only on the caller: there is no parameter that names whose account to delete (AC5).
- The caller must be an active person (`private.current_person()`); otherwise `not_allowed` (42501).
- The owner: with no `p_hand_off_to`, raises `hand_off_required` (P0001) (AC3: the last parent can never pass, because no other active parent exists). With one, calls `hand_off_owner(p_hand_off_to)` first (its own checks refuse a child, an other adult, a removed parent or another household's person with `not_allowed`), so the owner flag moves and history records `owner_changed` (AC2).
- Anyone else: `p_hand_off_to` must be null, otherwise `not_allowed`.
- A child: one `child_deleted_account` notice, payload `{name}` (their display name now), for every other active parent of the household (AC4).
- Then `delete from public.people where id = caller` (AC1: removed, not archived; the budget and its records go by cascade).
- All of it is one transaction: if any step fails, nothing changes, the hand-off included.
- Direct deletes on `people` stay refused (no delete grant, no policy), which the tests confirm (AC5).

### D-3. The route `POST /api/account/delete` (apps/web)
Built like people-manage.ts. Body: `{}` or `{ handOffTo: uuid }`; anything else is `invalid_input` (400), including a person id for someone else (AC5).
1. Bearer token checked with Auth (`not_signed_in` 401).
2. `delete_my_account` with the caller's own token. `not_allowed` → 403 (or B-2's retry path); `hand_off_required` → 409.
3. The Auth user deleted with the secret key (404 counts as done). Failure → `sign_in_not_deleted` (500), logged without secrets.
4. 204 when done.
Shared parser and error codes in `packages/shared` (`parseAccountDeleteBody`, `accountDeleteUrl`), with tests.

### D-4. The phone (Settings → Delete account, through ShellPage)
- Settings gets a "Delete account" button at the bottom, for everyone. It opens the new `app/(app)/delete-account.tsx` (address `/delete-account`), which renders inside `ShellPage` (title "Delete account", Back to Settings).
- Not the owner: one line on what goes, "Delete my account" → the B-3 confirm → the route → sign out (local) → the sign-in page.
- The owner with other active parents: "Hand off and delete": the other parents as choices (from `household_people()`), pick one → the confirm naming them → the route with `handOffTo` → sign out. Then the B-1 household row.
- The owner who is the last parent: only the B-1 household row and its line.
- Errors in plain words: not allowed, can't reach the server (try again), and B-2's message.
- Home's notice card words the new kind: title "{Name} deleted their account", body "{Name} deleted their account and their budget on {Dec 14}." Unknown kinds still show as before.
- All decisions in `lib/delete-account.ts` (choices, body, result mapping) and `lib/notices.ts`, tested without a phone.

### D-5. No new build
No native module, no dependency, no env var (the route uses the server settings S5.5 already uses). Fingerprints stay the same; the phone gets this as an update.

### D-6. Not built here
Deleting the whole household and cancelling the subscription (S3.5). Deleting someone else's account. Archiving instead of deleting. Any email to the parents (the notice is in the app only).

## Acceptance checks
- AC1: a non-owner parent, an other adult and a child each delete their own account: their person row and personal budget (with periods, lines, accounts, transactions) are gone, not archived; the household and the other people are unchanged; their entries in the household budget remain with no creator; the phone signs out.
- AC2: the owner hands off to another active parent and is deleted in one step: the new owner is the owner, `owner_changed` is in history, the old owner's row and budget are gone. A child, other adult, removed parent or another household's parent as the target is refused and nothing changes.
- AC3: the owner who is the last parent gets `hand_off_required` with no target and `not_allowed` with any target; the screen offers only the household row.
- AC4: a child's delete gives every other active parent one unread `child_deleted_account` notice with the child's name; an adult's delete gives none.
- AC5: the function has no way to name another person; the route rejects a body with a person id; a direct `delete from people` as any role deletes nothing; a removed person, a person of another household and a caller with no token are refused.

## Tests
- pgTAP `s3_4_delete_my_account.test.sql` on invented households: every AC above, the cascades (budget, periods, lines, records, transactions, goals, allowance, requests, notices), history kept, entries in the household budget kept with `created_by` null, places freed, the hand-off rolled back when the delete fails, the notice payload check, the grants.
- Vitest: the shared parser; the route with fakes (every answer, B-2's retry path, nothing secret logged); `tooling/db-tests` route test on local Supabase that deletes an invented person's account end to end (data gone, Auth user gone); `lib/delete-account.ts` and the notice words; static checks that the page renders inside ShellPage and Settings links to it.
- Break checks (each must fail a test, then be reverted): let the function take a person id; skip the owner check; skip the hand-off; archive instead of delete; drop the child notice; let the route accept a person id; let B-2's retry delete a sign-in whose person row still exists.

## Phone taps for Joseph (collected for the batch check)
Use invented test people only, never a family member:
1. As a test child (or test other adult): Menu → Settings → Delete account → Delete my account → Delete for good. The phone goes to the sign-in page; that username and PIN no longer work.
2. As a parent: the badge shows one new notice; Home shows "{Test child} deleted their account". People no longer lists them; places used drops by one.
3. As a test owner in a test household with a second test parent: Settings → Delete account → pick the other parent → Hand off and delete → Delete for good. Sign in as that parent: they are the owner.
4. As a test owner who is the only parent: Settings → Delete account shows only "Delete the whole household", Coming soon.

## Owner steps
None to build. After the batch PR merges, any real deletion is the person's own choice on their phone.
