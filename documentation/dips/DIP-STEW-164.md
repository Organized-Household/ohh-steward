# DIP-STEW-164: Change password under Preferences

| | |
|---|---|
| Story | STEW-164 (owner's ask, Dec 16, 2026: "there's no change password. It should be under Preferences.") |
| Risk | Sign-in and a migration. DIP needed. |
| Readiness | Approved Dec 16 with B-1 (a), B-2 keep; extra tests: another session's refresh token refused after finish, the check session no longer exists. |

## Business intent

Everyone who signs in can change their own password from Preferences, without the owner's help
and without the Forgot password email (which also can't reach the hidden address of a username
login). They prove who they are with the current password first.

## How sign-in works today (what this builds on)

- Three kinds of sign-in (`people.sign_in_type`):
  - `email`: owners and invited adults, Supabase Auth email + password (S3.1).
  - `username_password`: adults the owner made (S3.7). Auth address is hidden
    (`…@members.ohh-steward.invalid`); a temporary password stands until they set their own.
  - `username_pin`: children (S3.2). Hidden address, 6-digit PIN.
- Username sign-in goes through `/api/auth/username-sign-in`; every try is counted first by
  `username_sign_in_begin` in `private.sign_in_attempts` (one row per person, 5 tries in 15
  minutes, then a 15-minute pause) under a row lock.
- `private.session_cutoffs` + `private.end_sessions` (S3.7 build note 1): after a password is
  set or reset, only access tokens of sessions that still exist are accepted, so ended sessions
  stop working at once, not when their token runs out.
- Two-step sign-in (S3.6): `private.two_step_ok()` refuses a session that hasn't passed the code
  when the person has a verified authenticator.
- Already exist and stay as they are: the owner resets an adult's password
  (`/api/people/reset-password`), a parent resets a child's PIN (`/api/auth/reset-pin`).

## Decisions

- **D-1 One server route, `POST /api/auth/change-password`** (web app, Node runtime), called by the
  phone with the person's own access token (Bearer) and body `{ currentSecret, newSecret }`
  (at most 1 KB). The phone never talks to Auth's password update directly. Same shape as
  first-password: fixed error codes, no secret, hidden address or token ever logged, returned or
  written to history.
- **D-2 Migration (one file):**
  - `public.password_change_begin(p_auth_user_id uuid)`: server only (service_role). Finds the
    active, not deleted person for this Auth user (any sign-in type except `none`), refuses when a
    temporary password stands (they use Set your own password), and counts the try in
    `private.sign_in_attempts` under the row lock with exactly the sign-in rule (5 in 15 minutes,
    then 15-minute pause). Returns person id, Auth address, sign-in type, allowed, paused_until.
    The counter is shared with username sign-in, as first-password already does (build note 3).
  - `public.password_change_finish(p_person_id uuid, p_keep_session uuid)`: server only. Clears
    the person's tries, sets `session_cutoffs.not_before = now()`, deletes every Auth session and
    refresh token of the person except the session `p_keep_session` (this phone), and writes one
    history row, kind `password_set`, `after = {"password": "changed"}` (or `{"pin": "changed"}`),
    actor = the person. No new enum value, so no same-migration enum problem.
  - Grants: execute to service_role only; revoked from public, anon, authenticated.
- **D-3 Route steps:**
  1. Read the Bearer token; Auth says whose it is (`getUser`). No token or not accepted: 401.
  2. The caller's session must pass `my_two_step_ok()` and `session_allowed` (called as the
     caller). Otherwise 403 `two_step_needed` / 401.
  3. Shape check of the new secret before any try is counted: PIN people need exactly 6 digits;
     everyone else needs 1 to 72 bytes. New equal to current: 400 `same_password`.
  4. `password_change_begin`: paused → 429 `paused` with the time; not found or temporary
     password → 403 `not_allowed`.
  5. Check the current secret with a password sign-in on a fresh client (the session it makes is
     ended at once with scope `local`, never `global`, so this phone is not signed out).
     Wrong → 401 `wrong_current`, or 429 `paused` when that try started the pause.
  6. Set the new secret with Auth's own user update **as the caller** (Bearer token), so Auth
     applies its password-strength rules and two-step rule and keeps this session. Auth codes:
     `weak_password` → 400 `weak_password`; `same_password` → 400 `same_password`;
     `reauthentication_needed` → 403 `sign_in_again`; 429 → `too_many_tries`; else 503.
  7. `password_change_finish(person, session id from the caller's token)`. If it fails after the
     password changed: 500 `not_finished` and a log line with no secret (the new password works;
     other devices may stay signed in until their token ends; message says so).
  8. 200 `{ ok: true }`. The phone keeps its session; nothing new to store.
- **D-4 Password rules** are the ones sign-up and Set your own password already use:
  `checkNewPassword` (not empty, at most 72 bytes, typed twice the same) on the phone, then
  Auth's own strength rule on the server. A PIN stays exactly 6 digits, typed twice.
- **D-5 Other devices:** every other device is signed out at once (sessions deleted, and the
  cutoff refuses their access tokens straight away). This phone stays signed in, two-step
  included, so nobody has to type the code again.
- **D-6 Screen:** a "Password" section on Preferences (a "PIN" section for children) with a
  **Change password** button that opens three fields with the eye toggle: Current password, New
  password, New password again (PIN: 6-digit number pad). Renders inside the existing
  Preferences `ShellPage`. Shown for `email` and `username_password` people, and for
  `username_pin` per B-1. Not shown for people with no sign-in (`none`).
- **D-7 Messages** (one at a time, under the form):
  - Wrong current: "Your current password is wrong." (PIN: "Your current PIN is wrong.")
  - Paused: the existing paused message with its time ("Too many tries. Try again after 4:15 PM.").
  - Same: "Choose a password different from the old one." (existing `passwordSame`).
  - Weak: existing `passwordWeak`. Too long: existing `passwordTooLong`. Not the same twice:
    existing `passwordsDiffer`.
  - Sign in again: "For your safety, sign out, sign in again, then change your password."
  - Not finished: "Your password is changed, but we could not sign you out on your other
    devices. Sign out on them yourself." (existing `passwordChangedNotSignedOut` wording, adapted).
  - Anything else: "We could not change your password. Check your connection and try again."
  - Done: banner "Your password is changed. Your other devices are signed out."
- **D-8 History:** the parent's History screen shows "{name} changed their password" (or PIN)
  from the `password_set` row with `after.password = "changed"` / `after.pin = "changed"`.
- **D-9 Tests:**
  - pgTAP: begin counts and pauses at the 5th try, refuses a temporary-password adult and a
    removed person, isn't callable by authenticated/anon; finish keeps only the named session,
    sets the cutoff, writes the history row with no secret.
  - Route tests (tooling/db-tests, local Auth): email owner, adult with username, child with
    PIN each change it; this session still reads its own person afterwards; a second session of
    the same person reads nothing afterwards; wrong current counted and 5th pauses; the old
    password no longer signs in and the new one does; no secret in any response body.
  - Unit tests: body parser, message mapping, form checks, screen source checks (ShellPage,
    section shown per sign-in type).

## Questions for review

- **B-1 Children's PIN.** (a) Children can change their own PIN here too, with their current
  PIN; a parent can still reset it. (b) Children don't see it; only a parent resets a PIN.
  Recommendation: (a), so a child who wants a new PIN doesn't need a parent, and a parent keeps
  the reset for a forgotten one.
- **B-2 Owner-made adults with a temporary password** never reach Preferences (Set your own
  password comes first), so nothing changes for them. Confirm that's fine. Recommendation: yes.

## Not in this story

- A parent or owner resetting someone else's password or PIN (exists already).
- Changing the sign-in email address.
- Supabase's "require current password / reauthentication" project setting: not changed (settings
  are the owner's). If it is on, step 6 answers `sign_in_again` and the message above shows.
- A custom email sender for Forgot password (owner's step; STEW-165 fixes the message).

## Size and shipping

One migration, one web route, one Preferences section, history wording, tests. No new native
module or package, so the phone update ships over the air after the website deploys the route
(the route must be on the dev site before the phone update is used).

## Build notes (Dec 16)

1. The route learns whether the person has a PIN from `password_change_begin`, so the 6-digit check on a child's new PIN runs just after the try is counted, not before. The phone checks the same rule before sending, so only a broken client spends a try on it.
2. The phone tells a PIN from a password by the hidden child address of the signed-in user (`kids.ohh-steward.invalid`), since `household_people` gives the sign-in type to parents only. The server decides again from the database.
3. A right current password clears the tries (`username_sign_in_succeeded`), as sign-in does; finish clears them again.

