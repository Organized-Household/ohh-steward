# DIP — S3.6 Optional two-step sign-in (authenticator app)

| Field | Value |
|---|---|
| Story | S3.6, E3 Sign-in and sessions (OWNER_CHANGES.md OC-4; Jira STEW-130). Batch 3, after S1.7. |
| DIP ID | DIP-S3.6 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-14 |
| Readiness | Approved by the reviewer Dec 14: B-1 (a), B-2 (a), B-3 (a), B-4 (a), with five build notes (two_step_ok security definer with an empty search_path and no execute for clients, with a pgTAP check; the owner's notice and the history row name the remover, and "consider requiring the remover to have two-step on themselves" goes on the store-release follow-ups; the set-up key and otpauth link are never logged, stored or put in history or notices, are cleared from state on confirm or cancel, and an unconfirmed authenticator is removed on leaving; the accept route checks the token returned by the code check, with a route test that an aal1 token gets 403 two_step_needed; no deep link past the code screen). Built; see As built below. |
| Sources | OC-4 (owner, Dec 13: "Add it as a story"); Supabase docs read Dec 14, 2026: Multi-Factor Authentication (guides/auth/auth-mfa), MFA (TOTP) (guides/auth/auth-mfa/totp), Pricing (pricing), Manage Advanced MFA Phone usage; supabase-js 2.120.0 type definitions (`auth.mfa.*`, `auth.admin.mfa.*`); DIP-S3.7 (`private.session_allowed`, `session_cutoffs`, `end_sessions`, `prepare_password_reset`/`record_password_reset`); `apps/mobile/lib/session.tsx`; `apps/web/app/invite/invite-flow.ts`; `apps/web/lib/invites.ts` |

## What Supabase offers today (checked Dec 14, 2026)
- **Price:** "Basic Multi-Factor Auth" is included on Free, Pro and Team. Only "Advanced MFA - Phone" (texted codes) costs money: $75 a month for the first project, $10 for each additional one. This story uses the authenticator app only (OC-4: "No texted codes"), so it costs nothing on dev or on the future prod project.
- **On by default:** "TOTP MFA is enabled on all projects by default." Nothing to change on the hosted dev project. The local test stack (`supabase/config.toml`) gets the setting written out, so CI tests the same thing (D-7).
- **Client API (supabase-js 2.120.0):** `auth.mfa.enroll({ factorType: 'totp', friendlyName, issuer })` returns the factor id and `totp.qr_code` (an SVG), `totp.secret` and `totp.uri` (`otpauth://...`). `auth.mfa.challenge` / `verify` (or `challengeAndVerify`) turn a code into an aal2 session; on success "the client refreshes the session in the background". `auth.mfa.getAuthenticatorAssuranceLevel()` answers `currentLevel` and `nextLevel`: aal1/aal2 means "has a verified factor but this session has not passed it". `auth.mfa.unenroll({ factorId })` removes one of your own. A factor stays unverified (and does nothing) until a code is confirmed.
- **Admin API (server key only):** `auth.admin.mfa.listFactors({ userId })` and `auth.admin.mfa.deleteFactor({ id, userId })`, both marked experimental in the types. This is how a parent's removal is done (D-5); the server key never leaves the web server.
- **The database side:** the JWT carries `aal`; a token without one counts as aal1. Supabase's own pattern for "only people who turned it on need it" checks `auth.mfa_factors` for a verified row and then requires `aal2`. Removing a factor only downgrades other sessions at their next refresh, which is why D-5 also ends the member's sessions.
- **No recovery codes.** Supabase has no backup codes for TOTP. The backup is a second authenticator (OC-4) or a parent removing the factor (OC-4). See B-4.
- TOTP codes last one 30-second interval with one interval of clock skew allowed.

## Blocking Questions / Decisions Required

### B-1. Who sees the "Two-step sign-in" switch (reviewer; owner may say otherwise)
- **(a) Recommended:** every adult: parents and other adults, whether they sign in with an email or with the household code and username plus password (S3.7). Not children: a child's PIN sign-in stays exactly as it is. The code step (D-3) runs after any sign-in, so it works for both adult sign-ins with no extra build. An adult whose parent made the login is exactly who benefits when a password is shared around the house.
- (b) Only adults who sign in with an email, as OC-4 words it ("for people who sign in by email only"). An adult with a username login would see the switch only after adding an email. The words read as "not children", which (a) keeps, but (b) is the literal reading.

### B-2. Who may remove another person's two-step sign-in (reviewer; owner may say otherwise)
- **(a) Recommended:** any parent, for any other active person in the household, the owner included. OC-4 says "a parent (or the owner)". It has to include the owner, or an owner who loses their phone in a two-parent family has nobody to help them. Removing it also ends every session of that person (so a lost phone that was still signed in is signed out), writes a history row and leaves that person a notice ("Ana turned off two-step sign-in for you"). Nobody removes their own here; they do that in Settings.
- (b) Only the owner, like S3.7's password reset (B-2 there). Simpler rule, but an owner who loses their phone and backup is locked out (B-4).

### B-3. Accepting an invite on the website with an existing account (reviewer)
"I already have a Steward account" on the invite page signs in with email and password and then joins the household with the server key (`accept_invite`), which does not go through the database's session rule. Without a change, a password alone could join that account to another household.
- **(a) Recommended:** the accept route refuses a sign-in that still owes its code (`two_step_needed`), and the invite page asks for the 6-digit code after the password when the account has two-step on, the same as the app. About 40 lines on the web page.
- (b) The route refuses, and the page says "Two-step sign-in is on for this account. Turn it off in the app, accept, then turn it back on." No web code step, but it asks people to lower their protection.

### B-4. When nobody can remove it (reviewer)
An Individual account (one person) or a household with one parent has nobody to remove a lost factor (B-2), and Supabase has no recovery codes.
- **(a) Recommended:** the setup screen asks for a backup authenticator before it finishes ("Add a backup now", with "Skip" allowed), and, when the person is the only parent, says in one plain line that nobody else in the family can turn it off for them. Recovery is then a support step for Joseph (delete the factor in the Supabase dashboard), written in the store-release follow-ups with how to check it is really that person. No build beyond the wording.
- (b) Build our own recovery codes (shown once, hashed, a server route that trades one for a factor removal). Real security work and custom crypto-adjacent code, which the manifest keeps us away from (§5.3 "implement custom auth or crypto"). Not recommended for family testing.

The rest of this DIP is written for (a), (a), (a), (a).

## Design

### D-1. The database rule (migration `20261215040000_two_step_sign_in.sql`)
- New `private.two_step_ok() returns boolean`, `stable security definer`, `search_path = ''`:
  `coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2' or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified')`.
  Revoked from public, anon and authenticated.
- `private.session_allowed(p_person_id)` (DIP-S3.7 D-2) gains `and private.two_step_ok()`. Every access rule already goes through `current_person()` and `current_person_id(household)`, which both call it (S3.7 build note 2), so a password-only session of someone with a verified factor gets no person, sees nothing and can change nothing. People without a factor, and unverified (half-set-up) factors, change nothing.
- `public.my_two_step_ok() returns boolean` for `authenticated`: the same check, for the web accept route (D-6) and the phone's code screen. Says nothing about anyone else.
- I checked every `auth.uid()` in the migrations: the only other use is a comment and S3.7's own session check. Server routes that act with the server key after reading the token's user: add-child, people-manage, reset-pin and member-logins first call a `prepare_*` function with the caller's token, so the rule applies; account delete calls `delete_my_account` with the caller's token, and its fallback only deletes a sign-in that has no person at all; invite accept is the one gap, closed by B-3 (a).
- Username sign-in (S3.7) and the first-password route sign in through Auth on the server and get an aal1 session back; the phone then asks for the code (D-3) before anything shows. The temporary-password lock still comes first.

### D-2. Removing a member's two-step sign-in (same migration)
- `alter type public.audit_kind add value 'two_step_removed'` and `alter type public.notice_kind add value 'two_step_removed'` in their own small migration (`20261215035900_two_step_kinds.sql`), as S3.7 did, because a new enum value can't be used in the transaction that adds it.
- `public.prepare_two_step_removal(p_person_id uuid) returns table (actor_person_id uuid, member_auth_user_id uuid)`, for `authenticated`: through `current_person()` (so the caller passed their own code if they have one); the caller is a parent; the target is in the same household, is not the caller, is active and not deleted, and has a sign-in. Otherwise `not_allowed` (42501), one answer for every refusal.
- `public.record_two_step_removal(p_actor uuid, p_person_id uuid)`, server key only: sets a `session_cutoffs` row and runs `private.end_sessions` for the member (the S3.7 pattern, so access tokens are refused at once, not at their next refresh); writes the history row (`two_step_removed`, no factor ids, no secrets); leaves the member a notice naming who did it.
- `public.people_with_two_step()` for `authenticated`: the person ids in the caller's household that have a verified factor, parents only (empty for anyone else). The People screen uses it to show the remove action only where it does something. Only ids come back, never factor details.

### D-3. Signing in on the phone
- `lib/session.tsx`: after the idle check passes (the existing `check`), ask `getAuthenticatorAssuranceLevel()`. currentLevel aal1 with nextLevel aal2 → new state `{ status: 'needs-code' }` instead of signed-in. This runs on every start, every return to the front and every new session, so it covers email sign-in, username sign-in (S3.7), and a second phone or tablet that was signed in before the person turned two-step on (it asks at its next start or token refresh; until then the database already refuses it).
- `app/index.tsx` and `app/sign-in.tsx` send `needs-code` to a new pre-sign-in screen `app/two-step.tsx` (outside the `(app)` group, like Sign in and Forgot password: there is no family banner before sign-in finishes).
- The screen: "Enter the 6-digit code from your authenticator app", one numeric field (6 digits, `textContentType="oneTimeCode"`), Continue, and "Use a different account" (local sign-out). With two authenticators, the code is tried against each verified factor in turn, so either phone works. A wrong code says "That code didn't work. Check the time on your phone and try again." Supabase's own rate limits apply; we add no counter.
- After a good code the session is aal2 and the state moves to signed-in.

### D-4. Settings: turning it on, the backup, turning it off
- `components/TwoStepSection.tsx` in Settings after Font, for adults only (B-1 (a); children see nothing). Off: "Two-step sign-in: Off" and "Turn on". On: the authenticators by name ("Authenticator 1", "Authenticator 2"), "Remove" on each, "Add a backup authenticator" while there is only one, and "Turn off" (removes all).
- "Turn on" and "Add a backup" open a new page `app/(app)/two-step-setup.tsx` that renders through `ShellPage`, so it has the family banner and Back like every other page (coordinator rule).
  1. Any leftover unverified factor of this person is removed first (unverified factors can be removed without a code).
  2. `enroll({ factorType: 'totp', friendlyName: 'Authenticator 1|2', issuer: 'OHh Steward' })`.
  3. The page shows: "Open in authenticator app" (opens `totp.uri` with `Linking`; this is how it works when the authenticator is on the same phone, which can't scan its own screen), the QR code drawn with `SvgXml` from `react-native-svg` (already in the app for icons, so no new native module) for an authenticator on another device, and the setup key hidden behind the eye icon (owner's rule for secret fields), selectable so it can be copied by hand. No clipboard module (that would be a new native module).
  4. "Enter the 6-digit code it shows" → `challengeAndVerify`. Success → "Two-step sign-in is on" and, for the first one, the backup offer (B-4 (a)).
  5. Leaving the page before confirming removes the unverified factor.
- Removing one or turning off needs an aal2 session (Supabase's own rule), which the person has once they are in. Turning off asks "Turn off two-step sign-in? Your password alone will sign you in again." first.
- At most two authenticators (OC-4: one plus a backup). The app enforces it; Supabase allows more, which does no harm.
- The secret, the QR and the `otpauth://` link are never logged, saved, or put in an error.

### D-5. A parent removes a member's two-step sign-in
- `POST /api/people/remove-two-step` (`apps/web/lib/two-step.ts`, same shape as S3.7's routes): bearer token, body `{ personId }` (uuid). `prepare_two_step_removal` with the caller's token; then with the server key `auth.admin.mfa.listFactors({ userId })` and `deleteFactor` for each factor (verified or not); then `record_two_step_removal`. Fixed answers: 204, 400 invalid_input, 401 not_signed_in, 403 not_allowed, 503 unavailable; 500 `not_finished` if factors were deleted but the record failed (logged with the person id only; a retry finishes it, since the prepare step still passes and deleting no factors is fine).
- Phone: in `PersonAdminActions` for a person returned by `people_with_two_step()`, "Turn off two-step sign-in" with a confirm: "Turn off two-step sign-in for Ana? Ana will be signed out everywhere and can sign in with their password alone. They can turn it on again in Settings."

### D-6. Web invite page (B-3 (a))
- `invite-flow.ts`, existing-account path: after `signInWithPassword`, `getAuthenticatorAssuranceLevel()` on the same keep-nothing client; aal1→aal2 → the page shows the 6-digit field and runs `challengeAndVerify` before accepting, then uses the new access token.
- The accept route calls `my_two_step_ok` with the caller's token before `accept_invite`; false → 403 `two_step_needed`, which the page shows as "Enter the code from your authenticator app".

### D-7. Local test stack
- `supabase/config.toml` gains `[auth.mfa] max_enrolled_factors = 10` and `[auth.mfa.totp] enroll_enabled = true`, `verify_enabled = true`, so local and CI match the hosted default. Comment says it is for tests only, like the rest of the file. No hosted setting changes.

## Out of scope
- Texted codes, passkeys, Face ID as a second factor (S11.10 is Face ID to open the app, a separate story).
- Recovery codes (B-4 (b)).
- Requiring two-step for anyone. It stays optional.
- The web app's own sign-in: there is none beyond the invite page (web = marketing, paywall, registration).

## Native and size
- No new native module, no new package. `react-native-svg` 15.16.0 and `Linking` are already in the app. Both fingerprints stay Android 522c6149f8a766247772e4ffc9853066cbb80e74 and iOS cbb8d83bd38c0792724ee9b7ab133e73880ec83b; the PR shows both.

## Tests
- pgTAP `s3_6_two_step.test.sql`: no factor → aal1 works as today; unverified factor → aal1 works; verified factor + aal1 → `current_person()` and `my_person()` empty, a money read and a write refused; same + aal2 → works; temporary-password and cutoff rules still win; `my_two_step_ok` both ways; `prepare_two_step_removal`: parent for another adult, for a child and for the owner allowed; other adult, child, self, other household, removed person, and a parent whose own aal1 session owes a code all refused; `record_two_step_removal` ends sessions, writes the cutoff, one history row without secrets, one notice to the member; `people_with_two_step` returns verified only, parents only, own household only; grants on every new function.
- Route test against the local stack (`tooling/db-tests/two-step.routes.test.ts`): a real enroll, a code made from the secret with Node's `crypto` (test-only helper, standard TOTP, no package), verify → aal2 reads work; a second password-only session of the same person is refused by the database; a parent removes it through the route; the member then signs in with the password alone; a wrong code is refused.
- Web unit tests for the removal route and the invite page's code step (deps mocked), as S3.7's.
- Phone unit tests (`lib/two-step.test.ts`): the needs-code decision for every level pair; the code tried on each factor; leftover unverified factors removed before enroll and on leaving; at most two; the six-digit check; the setup page renders through `ShellPage`; no clipboard import; no secret in any log call.
- Full `pnpm run ci`, and the CI checks, db-scripts and db-tests jobs.

## Phone taps for the PR (invented test household "Rivera Test", parents "Ana Test" and "Ben Test")
1. Sign in as Ana. Settings → Two-step sign-in → Turn on. Tap "Open in authenticator app" (or scan the QR from another phone). Type the 6-digit code. It says it's on and offers a backup.
2. Sign out, sign in as Ana with the password. The code screen shows; a wrong code says it didn't work; the right code opens Home.
3. Sign in as Ben on another device. People → Ana → Turn off two-step sign-in → confirm. Ana's phone is signed out. Ana signs in with the password alone and lands on Home, and sees the notice.
4. Sign in as a child with the PIN: nothing changed, no Two-step section in Settings.

## Store-release follow-ups
- New prod project (REL-1): check TOTP is enabled (default) and phone MFA stays off (costs money).
- Support step for B-4: how Joseph removes a factor in the Supabase dashboard for a one-adult household, and how to confirm it is really that person before doing it.
- Build note 2: consider requiring the remover to have two-step on themselves.
- Turn-off route: if the log shows `remove-two-step: not_finished` for a person, re-run `record_two_step_removal` for that person by hand (their authenticators are already gone, so a retry answers 409).

## As built (deviations and notes)
- D-1: `private.two_step_ok()` is security definer with `search_path = ''`, revoked from public, anon and authenticated; pgTAP shows `authenticated` gets 42501 calling it, and checks prosecdef and proconfig (build note 1). It only ever reads `auth.uid()`'s own factors.
- D-2: `people_with_two_step()` also leaves out the caller: a parent turns their own off in Settings, so People never offers it on their own row and the phone needs no person id of its own. `record_two_step_removal` names the remover by person id and display name in the notice payload (`removed_by`, `removed_by_name`, checked by a constraint) and as the history row's actor (build note 2); no factor ids or secrets in either.
- D-3: the session code decides "needs a code" from the session itself (`sessionNeedsCode`: a confirmed factor on the user and no `aal2` claim in the access token), the same rule as `getAuthenticatorAssuranceLevel()`, so the token-refresh fast path can use it without an awaited Supabase call inside `onAuthStateChange`. `(app)/_layout.tsx`, `menu.tsx`, `index.tsx` and `sign-in.tsx` all send a `needs-code` session to `/two-step`, so no link opens a page past it (build note 5). `two-step.tsx` sits beside Sign in, outside the shell, and `PAGES_WITHOUT_SHELL` lists it. The shared `Input` gains `autoComplete="one-time-code"` (iPhones get `textContentType="oneTimeCode"`), used on the phone and web code fields.
- D-4: with a single authenticator, Settings shows "Turn off" only (Remove on that one would do the same); Remove shows on each once there are two. The set-up key is shown in a password field with the eye icon, in groups of four. "Add a backup now" after the first set-up starts the second on the same page. The key, QR and link live in the set-up page's state only and leave it on confirm; the page's cleanup removes an unconfirmed authenticator (build note 3).
- D-6: `acceptWithExistingAccount` answers `code` when the account owes one and keeps that keep-nothing client in a ref; `acceptWithCode` checks the code against each authenticator and posts the accept with the access token the check returned (build note 4); Back signs it out. The route test shows an aal1 token gets 403 `two_step_needed` and the aal2 token is accepted.
- D-5 (review fix): the turn-off route answers 409 `nothing_to_remove` and records nothing when the person has no authenticator at all, so it can't be used to sign any member out everywhere or write a false "turned off" history row and notice. The phone shows "Two-step sign-in is already off for {name}." The route test shows a second turn-off answers 409, writes no second history row and leaves the new session signed in.
- Shared: `packages/shared/src/two-step.ts` holds the route path, the code shape check, the wording and `verifyTwoStepCode`, used by the phone and the web page.
- No new native module or package; both fingerprints unchanged (Android 522c6149f8a766247772e4ffc9853066cbb80e74, iOS cbb8d83bd38c0792724ee9b7ab133e73880ec83b).

