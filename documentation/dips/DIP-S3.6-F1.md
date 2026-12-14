# DIP — S3.6 fix 1: the app asks the database whether a sign-in still owes its code

| Field | Value |
|---|---|
| Story | Fix to S3.6 Optional two-step sign-in (Jira STEW-130), found in family testing Dec 14, 2026. |
| DIP ID | DIP-S3.6-F1 |
| Author | Persona 5 (Forge v3) |
| Date | 2026-12-14 |
| Readiness | Approved by the reviewer Dec 14, with four build notes: a 5-second limit on the database question; a test that a refreshed session for the same person reaches the screens; the code screen takes the authenticator from the server (`auth.mfa.listFactors()` reads `/user`), with a test for a session that lists none; a stale check after the question in unlock. |
| Sources | Coordinator's read-only check of dev, Dec 14 14:19 UTC; dev edge and auth logs Dec 14 13:00–14:30 UTC (read-only); `apps/mobile/lib/session.tsx`, `apps/mobile/lib/two-step.ts`, `supabase/migrations/20261215040000_two_step_sign_in.sql` |

## What happened
- After batch 3 reached dev, one adult account with a verified authenticator left over from earlier use of the dev project (TOTP, created Sept 5, 2026) signed in with a password on the web app.
- The database did its job: `private.two_step_ok()` was false for the aal1 token, so `private.current_person()` had no row, `my_idle_timeout` answered 403 and `my_budgets` answered an empty list.
- The app did not: `sessionNeedsCode` reads `session.user.factors` from the sign-in response. That list did not show the verified authenticator, so the app treated the sign-in as finished and Home showed "You don't have a budget yet". Nothing was lost; the coordinator removed the leftover authenticator on the owner's word.
- Root rule broken: the app decided from a copy of the account (the sign-in response's user object) instead of the database that actually refuses the session.

## Decisions (no blocking questions)
- **D-1. The database decides.** After the idle check passes, and after every token refresh or unlock, the app's session state is worked out by `stateFor(client, session)`:
  1. the existing local rule (`sessionNeedsCode`): a verified factor in the session and no aal2 means the code screen, with no network call;
  2. a token at aal2 means signed in, with no network call;
  3. otherwise the app calls `my_two_step_ok()` (already shipped in S3.6, D-6, granted to `authenticated`, looks only at the caller's own sign-in). `false` means the code screen.
- **D-2. When the question can't be answered** (no connection, an error, an answer that isn't true or false, or no answer within 5 seconds), the app goes on as signed in, as before this fix. The database still refuses a session that owes its code, so nothing is shown that shouldn't be; the friendly "lost connection, Try again" screen is STEW-139.
- **D-3. Stale answers are dropped.** After a token refresh, an answer is used only if its session is still the current one (the auth callback stores the new session first), has passed the idle check, and the app isn't locked (`answerStillCurrent`). After an unlock, it is used only if the same session is current and the app is still on the lock screen.
- **D-6. The code screen asks the server for the authenticator.** `verifyTwoStepCode` takes the factors from `auth.mfa.listFactors()`, which supabase-js 2.120.0 answers from `getUser()` (the server's `/user`), never from the session's own copy. No change needed; a test now covers a session that lists none.
- **D-4. Two-step stays optional** (owner, Dec 14: "i want an optional MFA/2FA"). Nothing here turns it on for anyone; a person with no verified authenticator gets `true` and is never asked for a code.
- **D-5. Out of scope:** other kinds of refused session (a temporary password, a forced sign-out) and the plain "can't open your account" message on every screen belong to STEW-139 AC3.

## Tests
- `two-step.test.ts`: `serverTwoStep` maps true, false, an error, a wrong shape, a thrown call and a call that never settles; `resolveSessionKind` uses the local rule first, skips the network at aal2, asks the database otherwise, and goes on as signed in when it can't tell. `answerStillCurrent` keeps a refreshed session for the same person and drops older, other, signed-out and locked ones; the auth callback stores the session before the check; the code screen challenges the factor from `listFactors` when the session lists none and never reads the session's factors. Invented people only.
- No database change; pgTAP for `my_two_step_ok` already exists (S3.6).

## Phone taps
- Sign in as an adult who has two-step on: the code screen shows before Home, on web and phone.
- Sign in as an adult without it: Home shows as before, no code asked.
