# DIP — S3.7 Owner-made logins for every member

| Field | Value |
|---|---|
| Story | S3.7, E3 Sign-in and sessions (OWNER_CHANGES.md OC-6; Jira STEW-133). Batch 3, fourth story (holding branch `stories/family-testing-3`). |
| DIP ID | DIP-S3.7 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-14 |
| Readiness | Approved by the reviewer Dec 14, 2026 with (a) for B-1 to B-6, local stack only. Build notes from the approval: (1) every session and refresh token of the person ends on a reset and when they set their own password, with a route test that a session from before can't read afterwards; (2) the only uses of `auth.uid()` are `private.current_person()` and `private.current_person_id(uuid)`, both re-made with the new check, and pgTAP shows `my_person`, `household_people`, budgets and transactions empty while a temporary password stands; (3) one 5-try count shared by the PIN and username routes, counted before Auth is asked, with an alternating-routes test; (4) no temporary or new password or hidden address in logs, errors or history, with route tests on the response bodies. As built: two migrations (`20261215020000_member_sign_in_kinds.sql` adds the enum values, which can't be used in the transaction that adds them; `20261215020100_owner_made_logins.sql` the rest); `prepare_add_adult` returns the parent's person id only, like `prepare_add_child`; a `private.session_cutoffs` row plus `private.session_allowed()` makes the access gates accept only a session that still exists in `auth.sessions` (no clock comparison), and `private.end_sessions()` deletes the person's sessions and refresh tokens; `public.member_login(uuid)` (server key only) reads the code and username to show once; Set your own password is a step of the Sign in screen, before any session, so the temporary password never goes into navigation; older pgTAP fixtures that gave an adult a username or an email child a username were changed to fit the new people constraint. |
| Sources | OC-6 (owner's words, Dec 14: "Put it in batch 3"; intent: only the owner registers, the owner makes every other member's login and shares it in person; adults set their own password at first sign-in so the owner can reset it but never knows it; email optional for adults, only for their own password reset; children keep username and PIN); owner Dec 13: "The idea is not to have any PII at all"; owner Dec 12: "all password fields should have an eye icon"; DIP-S3.2 (hidden Auth users, `/api/auth/kid-sign-in`, lockout, PIN reset); DIP-S5.1 (email invites, B-5 invite sign-ins made confirmed); DIP-S5.2 (add a child); DIP-S2.4 (`current_person()`, `parent_can_edit_child()`); DIP-S4.2 (owner registration) |

## What is already there
- Only the owner registers (S4.2, on the web). Everyone else joins one of three ways: a child with username and PIN (S5.2, a hidden Auth user `<uuid>@kids.ohh-steward.invalid` that only our server route can sign in, with a 5-tries lockout), a child with no app access, or an email invite (S5.1) for a Parent, an Other adult or a child with email. The invite needs a link sent by email (needs `RESEND_API_KEY` and `INVITE_FROM`, not set) or shared by hand, and the invitee sets their own password on a web page.
- `people.sign_in_type` is `email`, `username_pin` or `none`. Usernames are unique per household (lower-case, `^[a-z0-9_]{3,20}$`).
- Every access rule goes through `private.current_person()` (the caller's active person row).

## Blocking Questions / Decisions Required

### B-1. The email invite flow (OC-6: "how this replaces or sits beside the email invite flow")
- **(a) Recommended:** replace it on the phone. **Invite an adult** becomes **Add an adult** (owner-made login, D-2), and Add a child loses the **Email** choice (username and PIN, or no app access, as before). Invites already open on dev keep working until they're accepted, cancelled or expire, and People still lists them with Cancel. The invite table, functions and routes stay in the code, unused by new screens, and a small later cleanup drops them (named in the PR, not built here). Nothing needs the email sender any more.
- (b) Keep both side by side: Add an adult and Invite by email. Two ways to do one thing, and email still needs the sender.

### B-2. Who can make and reset logins
- **(a) Recommended:** making a login stays with every active parent (as Add a child is today), so a second parent can add a child or a grandparent. **Resetting an adult's password is the owner's only** (OC-6: "the owner can reset it"), and never their own (they use Forgot password). Children's PIN reset stays with parents (S3.2).
- (b) The owner only, for making and resetting every login (OC-6 read literally). A second parent could no longer add their own child.

### B-3. The temporary password
- **(a) Recommended:** the server makes it: 10 characters from the household-code alphabet (no 0/O or 1/I/L), shown once to the person who made it, with the household code and username, to share in person. We never store it; Supabase Auth hashes it. A lost one is replaced by Reset password.
- (b) The parent types it. They may reuse their own password or pick something weak.

### B-4. The sign-in screen
- **(a) Recommended:** the **Username and PIN** mode becomes **Username**: household code (remembered, S3.2 D-8), username, and **PIN or password** with the eye icon (Joseph's rule). The server works out which one the person has. Email sign-in is unchanged.
- (b) Three modes: Email, Username and password, Username and PIN.

### B-5. Email for an adult (OC-6: "optional, used only for their own password reset")
- **(a) Recommended:** an optional email on the **Set your own password** screen at first sign-in, typed twice. It becomes their Auth address, marked confirmed (the same accepted risk as DIP-S5.1 B-5: a mistyped address would get their reset emails), so Forgot password works for them once the email sender is set up, and they can also sign in with email. With no email, they stay on a hidden address and the owner resets a forgotten password. Changing it later is a later story.
- (b) No email in this story: every adult relies on the owner's reset.

### B-6. The owner's yes for a sign-in story
This changes how accounts are made and how passwords are set (account security). Joseph's batch words cover building it into the holding branch ("Put it in batch 3").
- **(a) Recommended:** treat that as the yes to build and test. Every test uses invented households on the local stack (pgTAP and route tests); I never call these routes or functions against a hosted project. The first real use is Joseph's own, on his phone, after the batch merges to dev.
- (b) Ask Joseph for a separate yes before I write code.

## Decisions

### D-1. The model: a hidden Auth user per adult, Supabase Auth checks every password (nothing custom)
- `sign_in_type` gains `username_password` (Parents and Other adults only; a check ties `username_pin` to children and `username_password` to adults, and both to a username).
- The adult gets a Supabase Auth user `<random UUID>@members.ohh-steward.invalid` (`HIDDEN_MEMBER_EMAIL_DOMAIN` in `packages/shared`, the S3.2 pattern), `email_confirm: true`, password = the temporary password. The hidden address is never sent to a phone or shown, so before B-5's email nobody can sign in except through our routes.
- `private.temporary_passwords (person_id pk → people on delete cascade, set_by → people on delete set null, set_at)`, no grants. A row means "this person must set their own password first".

### D-2. Server-side enforcement of the first-sign-in password change (OC-6: "so the temporary password can't be kept")
Two locks, so neither alone has to hold:
1. **No session is handed out with a temporary password.** `/api/auth/username-sign-in` (D-4) checks the password with Supabase Auth; if a temporary-password row exists, it revokes that session at once and answers `409 password_change_required`. The phone then shows Set your own password.
2. **A session made any other way sees nothing.** `private.current_person()` returns no row while that person has a temporary-password row. Every access rule goes through it, so even a session from a direct Supabase sign-in (for example the owner using the adult's email and a reset password, B-5) reads and writes nothing.

### D-3. Database (one migration, `20261215020000_owner_made_logins.sql`)
- Enum value, the `people` check (D-1), `private.temporary_passwords`, `current_person()` re-created with `and not exists (temporary password)`, its grants unchanged.
- `private.check_new_adult(household, name, role, username)`: the S5.2 codes (`details_missing`, `name_out_of_range`, `limit_reached` with the plan hint, `username_taken`, `username_invalid`) plus `role_not_allowed` (not Parent or Other adult).
- `public.prepare_add_adult(name, role, username)` → `(household_id, actor_id)`: `authenticated`, active Parent (B-2), household from the caller's own row, household lock, the check.
- `public.create_adult(household, actor, name, role, username, auth_user_id)` → person id: `service_role` only; re-checks under the lock, inserts the person (`username_password`), the temporary-password row and the personal budget (`create_personal_budget`), as `create_child` does (no history row, like adding a child).
- `public.username_sign_in_begin(login_code, username)` → `(person_id, auth_email, sign_in_type, must_set_password, allowed, paused_until)`: `service_role` only; S3.2's lookup and lockout (same `private.sign_in_attempts`, 5 tries per 15 minutes, counted before Auth is called, under the row lock), for both `username_pin` and `username_password`.
- `public.username_sign_in_succeeded(person_id)`: clears the tries (S3.2's `kid_sign_in_succeeded` stays for the old route).
- `public.finish_temporary_password(person_id)`: `service_role` only; deletes the temporary-password row and the tries, history `password_set` (no password).
- `public.prepare_password_reset(person_id)` → `(actor_id, auth_user_id)`: `authenticated`; caller is the owner (B-2), target an active `username_password` adult in the household, not the owner; else `not_allowed` (one code for every reason).
- `public.record_password_reset(actor, person_id)`: `service_role` only; upserts the temporary-password row, clears tries, history `password_reset` (never the password).
- `audit_kind` gains `password_set` and `password_reset`. All functions `security definer`, `search_path = ''`, grants revoked from public first (the S5.7 pattern).

### D-4. Web routes (Node runtime, `force-dynamic`, `no-store`, the S3.2 route pattern, body at most 1 KB)
- `POST /api/people/add-adult` (parent's Bearer token) `{ displayName, role, username }`: shape check; `prepare_add_adult` with the parent's token; make the temporary password (B-3, Node `crypto.randomInt`); `auth.admin.createUser` (hidden address, `email_confirm: true`); `create_adult`; on failure delete only the Auth user made here. `200 { householdCode, username, temporaryPassword }`.
- `POST /api/auth/username-sign-in` `{ householdCode, username, secret }`: `username_sign_in_begin`; no row → `401 wrong_credentials`; paused → `429 paused`; `signInWithPassword` on a fresh server client; wrong → `401` (or `429 paused` on the fifth); right → `username_sign_in_succeeded`, then a temporary password → revoke that session, `409 password_change_required`; else `200 { accessToken, refreshToken, expiresAt }` (no user object, so no hidden address). One message for unknown household, unknown username and wrong secret (S3.2 D-3).
- `POST /api/auth/first-password` `{ householdCode, username, temporaryPassword, newPassword, email? }`: begin (counts a try); must have a temporary-password row (else `409 not_needed`); check the temporary password with Auth (wrong → `401`); new password not equal to the temporary one and within S4.2's rules (Auth's `weak_password` → `400`); email shape when given; `auth.admin.updateUserById` (password, and the email with `email_confirm: true` when given; `email_exists` → `409 email_exists`); `finish_temporary_password`; revoke the checking session; sign in with the new password and return its tokens.
- `POST /api/people/reset-password` (owner's Bearer token) `{ personId }`: `prepare_password_reset` with the owner's token; new temporary password; `updateUserById`; `record_password_reset`. `200 { username, temporaryPassword }`. Sessions the adult already has see nothing until they set a new password (D-2.2).
- `/api/auth/kid-sign-in` stays as it is, so phones on the old update keep working.

### D-5. The phone (every screen inside `ShellPage` through the (app) group shell, except Sign in, which is before sign-in)
- People: **Add an adult** replaces Invite an adult (same place, while a place is free, parents only). Form: Name, role chips Parent / Other adult, Username. After saving: "Login ready for {name}" with Household code, Username and Temporary password, "Share these in person. {name} sets their own password when they first sign in. This password is shown only now.", and Done.
- People, on an adult with a username login, for the owner: **Reset password** → confirm → the same "shown only now" card.
- Add a child: the Email chip is gone (B-1).
- Sign in (B-4): Username mode with **PIN or password** (eye icon). `409 password_change_required` opens **Set your own password**: New password and Type it again (eye icons), optional Email and Type it again (B-5), Save. On success the phone is signed in.
- Home for a hidden member address shows "You're signed in." like a child's (S3.2 D-9).

### D-6. People already invited or signed in by email
Adults who joined by invite or registered by email keep signing in with email and Forgot password; nothing changes for them. Open invites on dev keep working until they close (B-1).

### D-7. Tests
- pgTAP `s3_7_owner_made_logins.test.sql`: the enum and checks; `current_person()` is empty while a temporary-password row exists and back after `finish_temporary_password` (so a direct session reads nothing); `prepare_add_adult` refuses a child, an other adult and a removed parent, and refuses role Child, a taken username and a full household; `create_adult` makes the person, temporary row and budget; begin/lockout for an adult (5 tries, pause, success clears); reset: owner only, never self, never an email adult or a child; history rows carry no password; grants for every function (signed-in vs server only).
- Route tests on the local stack (`tooling/db-tests`, the S3.2 pattern): add an adult; sign in with the temporary password → 409 and no usable session; first-password sets it, then username sign-in works and the temporary password fails; the hidden address never appears in any response; reset by the owner, refused for a second parent; parallel tries stop at five; email given at first-password becomes the sign-in email.
- Vitest: shared input rules (username, temporary-password shape, email typed twice), phone form checks, static screen checks (eye icons, "shown only now", no Email chip on Add a child, every new screen inside `ShellPage`).

### D-8. No new build
TypeScript, one migration and web routes. No native module, so the fingerprints stay Android 522c6149… and iOS cbb8d83b…, and it reaches phones by OTA when batch 3 is in dev. The migration and routes reach dev through the normal pipeline when batch 3 merges.

### D-9. Not built here
Dropping the invite code (later cleanup, B-1); changing an adult's email or username later; the owner resetting an email adult's password; a child turning 18 and moving to their own password; signing out an adult's other devices on reset (they see nothing until they set a new password, D-2.2); web sign-in for members (only the owner uses the web).

## Acceptance checks (from OC-6's scope)
| Scope line | How it's shown |
|---|---|
| Owner makes each member's username and temporary password or PIN | route test add-adult; pgTAP prepare/create; Add a child unchanged |
| Adults must set their own password at first sign-in, server side | pgTAP current_person with a temporary row; route test 409 then first-password |
| Owner can reset but never knows the adult's password | route test reset (owner only), then the adult's own password replaces it |
| Email optional, only for their own reset | route test first-password with and without email |
| Children keep username and PIN | kid-sign-in tests unchanged and the new route signs a child in |

## Phone taps for Joseph (invented data, after the batch reaches dev)
1. As the owner: People → **Add an adult**: name "Test Auntie", Other adult, username "test_auntie" → the card shows the household code, username and a temporary password.
2. Sign out. Sign in → **Username**: the code, "test_auntie", the temporary password → **Set your own password** opens.
3. Enter a new password twice (try the eye icons), leave Email empty, Save → you're signed in as Test Auntie and see her budget only.
4. Sign out, sign in with the temporary password again → "The household code, username or PIN is wrong."
5. Sign in as the owner: People → Test Auntie → **Reset password** → a new temporary password. Signing in as Test Auntie with it opens Set your own password again.
6. Add a child: the choices are Username and PIN, or No app access (no Email).
