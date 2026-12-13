# DIP — S5.1 Invite an adult

| Field | Value |
|---|---|
| Story | S5.1 (Epic E5 People and household administration), Backlog Rev 2. Story 10 of 10 in the holding branch `stories/family-testing` |
| DIP ID | DIP-S5.1 |
| Author | Persona 5 (Forge v3), written at pick time per the owner's override ("DIPs in repo", Dec 11, 2026) |
| Date | 2026-12-13 |
| Readiness | Approved by the reviewer (coordinator) Dec 13, 2026: (a) for B-1 to B-8, with six changes R-1 to R-6 below (R-3 replaces B-7's answer). The reviewer's earlier points are built in: the parent can share the invite link themselves (text, for example), and the link is single use, expires, and is bound to the invited email. No question for the owner. |
| Sources | BACKLOG.md S5.1 (and S5.2, S5.5 for scope edges); PSDD Rev 3 FC-09, FC-10, J3, screen list ("Invite or add a person", pattern AddSpending form; "People and privacy"); DVP rows 23 and TC-5.1-1 to TC-5.1-4; ATD Rev 2 C3, C9, I8, TR-3, AA-1; DIP-S2.1 (`people`, limits, `create_personal_budget`), DIP-S2.4 (grants, `current_person()`), DIP-S3.1 (email sign-in, reset-password page), DIP-S4.2 (create-user-then-database pattern, password rules, plan limits), DIP-S5.2 (B-1: Email children come with this story; People screen; `household_people`; `check_new_child`) |

## What already exists

- `people`: `role` (`parent`, `other_adult`, `child`), `sign_in_type` (`email`, `username_pin`, `none`), `birth_date` (children only), `auth_user_id` (unique, so one Auth user belongs to one person and one household). `person_status` is `active`, `removed` or `archived`; there is no "invited" state.
- Limits: `check_people_limit` counts active people (5, or 1 on Individual). S5.2's `check_new_child` and `create_child` count the same way under the household lock.
- S5.2: People screen with "{n} of {max} places used" and Add a child (Username and PIN, No app access; the Email choice is hidden until this story). `household_people()` lists active people.
- S3.1: email and password sign-in on the phone; the web page `/reset-password` (pattern for a page that reads a token from the link and asks for a password).
- S4.2: password rules (`passwordTooLong`, Auth's own minimum), `normalizeEmail`.
- `pgcrypto` is installed (`extensions.gen_random_bytes`, `extensions.digest`).
- No email sender is set up (ATD AA-1, TR-3). Supabase's built-in sender only reaches the project team.

## Blocking Questions / Decisions Required

### B-1. Where an invite lives, and whether it holds a place
- **(a) Recommended:** a new table `private.invites` (the private schema, because every table in public needs a client policy and this one has no client access): household, invited by (person), name, role, birth date (children), email (lower-cased), token hash, expires at, accepted at, cancelled at, created at. No client grants at all; parents read their household's open invites through a function. An open invite (not accepted, not cancelled, not expired) **holds a place**: the place count becomes active people plus open invites, in `check_people_limit`, `check_new_child` and the new invite checks, so AC3's "All 5 places are used" is true whether the fifth place is a person or an invite. The person row is made only when the invite is accepted, so their budget appears then (AC2).
- (b) Add `invited` to `person_status` and make the person row at invite time. Every rule and screen that reads `status = 'active'` would need checking, and the budget would exist before anyone joined.

### B-2. The link and its token (reviewer's points)
- **(a) Recommended:** our own token. 32 random bytes from `gen_random_bytes`, written base64url; only its SHA-256 is stored. The link is `{web URL}/invite#{token}`: the token is after `#`, so it is never sent to a server or written to a log, and the page removes it from the address bar at once (the `/reset-password` pattern).
  - **Single use:** accepting stamps `accepted_at` under the household lock; a second use is refused.
  - **Expires:** 7 days after it is made.
  - **Bound to the invited email:** the page shows the invited address and has no email field; the account is made for that address only.
  - **One live link per invite:** the link can be shown only once (we keep only the hash). "Share link again" or "Send again" makes a new token and the old link stops working.
- (b) Supabase's `inviteUserByEmail` or `generateLink('invite')`. It makes the Auth user at invite time (left behind if never accepted), its link lasts at most 24 hours, and the parent can't get a second copy to text.

### B-3. Sending the invite email
- **(a) Recommended:** a server route sends the email through Resend's HTTP API (`fetch`, no new package) when two Vercel settings are set: `RESEND_API_KEY` and `INVITE_FROM` (the sender address). Joseph sets both; I never see or set them. Until they are set, the route answers `not_configured`, and the phone shows only **Share link**, with "Email isn't set up yet. Share the link instead." The coordinator raises the sender with Joseph when the batch goes to dev. Supabase's own SMTP setting (AA-1) can't carry this email, because it only sends Auth's own messages.
- (b) Build the invite with the share link only, and add email in a later story. AC1 says "an invite email is sent", so this leaves AC1 half done.

### B-4. Sharing the link on the phone without a new native module
- **(a) Recommended:** React Native's built-in `Share` sheet (part of React Native, not a new module), which offers Copy, Messages, WhatsApp and so on. The runtime fingerprint stays the same, so the update reaches phones without new store builds. The sheet's text is: "{inviter} invited you to {household} on Steward. Set your password here: {link}. The link works once and ends on {date}."
- (b) `expo-clipboard` for a Copy button. It is a native module: new fingerprint, new builds for TestFlight and Play.

### B-5. Is the invitee's email treated as confirmed?
- **(a) Recommended:** yes. When the invitee sets their password, the Auth user is made for the invited address with the email marked confirmed, so they can sign in at once on the phone. The parent typed the address, and the parent's screen shows it back before saving ("Check the email: {email}"). The accept page shows the address and says "Only continue if this is your email." The risk is a mistyped address: whoever opens the link with it would join as that address. The parent only gives the link to the person they mean, and Cancel invite (B-8) and S5.5's remove cover a mistake.
- (b) Leave the email unconfirmed, so Supabase sends a confirmation before the first sign-in. With no sender set up, nobody invited by a shared link could sign in during family testing.

### B-6. Children with email (DIP-S5.2 B-1)
- **(a) Recommended:** as DIP-S5.2 B-1 agreed, Add a child gets the **Email** choice. It makes an invite with role Child and the birth date (S5.2's birth date rule), and uses the same link, email and accept page. The child sets their own password, so the parent never knows it.
- (b) Leave Email children for later. DIP-S5.2 promised them with this story.

### B-7. An invited email that already has a Steward account
- **(a) Recommended:** checked when the invite is accepted, not when it is made, so a parent can't use the invite form to learn which addresses have accounts. On accept, Auth's `email_exists` answer shows "This email already has a Steward account. A person can be in one household. Ask {inviter} to invite a different email." The invite stays open so the parent can cancel it. Moving a person between households is not in any story.
- (b) Check at invite time with the service role, and refuse there. Faster for the parent, but it tells any parent whether an address has an account.

### B-8. Managing an open invite on People
- **(a) Recommended:** People lists open invites under the people, as "{name} · Invited · {role} · ends {date}", for parents only. Each has **Share link again** (new token, B-2), **Send again** (only when email is set up; new token) and **Cancel invite** (frees the place). An expired invite drops off the list and frees its place by itself. Everyone else sees only active people, as today.
- (b) No actions: a wrong invite holds a place for 7 days.

## Reviewer changes (Dec 13, 2026)

- **R-1 Place count and the accept race.** Only open invites that have not expired hold a place. `accept_invite` re-runs the limit and role checks under the household row lock, so a household that filled up in the meantime refuses the accept and nothing is made (the route then deletes any Auth user it made in this request). A pgTAP check fills the last place between `create_invite` and `accept_invite`.
- **R-2 Token.** At least 32 random bytes, looked up by its SHA-256 hash only. One open invite per email per household: a new invite to the same address replaces the old one (the old link stops working). A token is accepted once. The accept and lookup routes use the same in-memory per-address limiter as sign-up (S4.2's `RegisterLimiter`).
- **R-3 Existing account (replaces B-7's answer).** When the invited email already has a Steward account, the person signs in on the accept page with their own password and then accepts. No password is set and nothing about their account changes; the route checks that the signed-in account's email is the invited email. If that sign-in already belongs to a household (any person row linked to it), the accept is refused with "This email already belongs to a household" and nothing is made. The accept page shows the same first screen whether or not the email has an account: "Set a password" and "I already have a Steward account". Choosing Set a password for an address that has an account answers "This email already has a Steward account. Sign in instead."
- **R-4 Who can invite.** Active Parents only, checked with the parent's own token (the `prepare_add_child` pattern). Role must be Parent, Other adult or Child; a Child needs a birth date that passes S5.2's rule. Cancel and Send again (renew) are parents only too. Every attempt by a child or other adult is refused, with tests.
- **R-5 Resend.** `RESEND_API_KEY` stays on the server only. If the email fails, the invite still exists and the phone falls back to Share link with "We couldn't send the email. Share the link instead." The phone says the email was sent only when Resend answered with an id.
- **R-6 Accept page.** Shows the household name and the role (with the inviter and the email), and has **This isn't me**, which leaves the invite open, makes nothing, and shows "Nothing was changed. You can close this page."

## Decisions (no question needed)

### D-1. Database (`supabase/migrations/2026121410xxxx_invites.sql`)
- `private.invites` as in B-1. Checks: role in (`parent`, `other_adult`, `child`); birth date only and always for a child; email `^[^\s@]+@[^\s@]+\.[^\s@]+$`, lower-case, at most 254; name trimmed 1 to 60; token hash 32 bytes. One open invite per email per household (partial unique index on `(household_id, email) where accepted_at is null and cancelled_at is null`; an expired one is closed by the next invite to that address).
- `private.open_invites(household)` counts invites not accepted, not cancelled and not expired. `check_people_limit`, `check_new_child` and the invite checks count people plus open invites.
- `private.check_new_invite(household, name, role, birth_date, email)`: the same codes as S5.2 (`details_missing`, `name_out_of_range`, `birth_date_out_of_range`, `limit_reached` with the plan's hint) plus `email_invalid`, `role_not_allowed`, `already_invited` (an open invite to that email in this household), `already_member` (an active person in this household whose Auth email is that address).
- `public.create_invite(name, role, birth_date, email)` → `(invite_id, token, expires_at)`. Security definer, `authenticated` only. Actor from `current_person()`, active Parent, else `not_allowed` (AC4). Household only from the actor's row. Household lock, `check_new_invite`, then insert. The token is returned once and never stored.
- `public.renew_invite_token(invite_id)` → `(token, expires_at)`. Parent of that household, invite open: new token, expiry reset to 7 days, old link dead.
- `public.cancel_invite(invite_id)`. Parent of that household, invite open.
- `public.household_invites()` → open invites (id, name, role, email, expires_at) for a parent viewer; empty for anyone else.
- `public.invite_lookup(token_hash)` → (household name, inviter's name, invitee's name, email, role, expires_at) for an open invite. `service_role` only (used by the accept page).
- `public.accept_invite(token_hash, auth_user_id)` → person id. `service_role` only. Household lock; invite still open; Auth user exists, has the invite's email, and is not linked to anyone; stamps `accepted_at`, then inserts the person (role, name, birth date, `sign_in_type` email, `auth_user_id`). The limit trigger runs with this invite no longer counted, so accepting never trips over its own place. `create_personal_budget` makes the budget (AC2).
- `household_people()` is unchanged.

### D-2. Web routes (`apps/web`, Node runtime, the S5.2 route pattern)
- `POST /api/people/send-invite` with the parent's Bearer token and `{ inviteId }`: `renew_invite_token` with the parent's token, then the email through Resend. `503 not_configured` when the two settings are missing; `502 send_failed` when Resend refuses (the new link stays valid, and the phone offers Share link). The body says who invited them, the household, the link, and when it ends. No other data.
- The phone calls `create_invite` directly (no secret needed), then calls send-invite when the parent picked email.
- `POST /api/invites/accept` with `{ token, password }` (body at most 1 KB):
  1. Shape check: token 43 characters base64url, password within S4.2's rules.
  2. `invite_lookup(sha256(token))`; not open → `410 invite_closed` (one answer for used, cancelled, expired and unknown).
  3. `auth.admin.createUser({ email: invite email, password, email_confirm: true })`. `email_exists` → `409 email_exists`; `weak_password` → `400 weak_password`.
  4. `accept_invite`. On failure, delete the Auth user made in step 3 (only that id), then answer with the mapped code (`limit_reached` with hint, `invite_closed`) or `503`.
  5. `200 { email }`: the page tells them to sign in on the phone with that address.
  - A per-address limit in memory, like S4.2's (R-5 there), slows a script down; 32 random bytes can't be guessed anyway.
- `GET` page `/invite`: reads the token after `#`, clears it from the address bar, calls a small `POST /api/invites/lookup` `{ token }` → household, inviter, invitee name, email, role (same `410` for anything closed), then shows "{inviter} invited you to {household}", the email with "Only continue if this is your email.", New password and Type it again (eye toggle on both), and Join. After joining: "You're in. Open Steward on your phone and sign in with {email}." with the S4.1 store or testing links.

### D-3. Phone
- People (B-8): the open invites list and its three actions for parents, with places used = people plus open invites. **Invite an adult** button next to Add a child, while a place is free.
- Invite an adult form (pattern AddSpending form): Name, Email, role chips Parent / Other adult, then a check view "Check the email: {email}" with **Send invite email** (only when email is set up) and **Share link**. After saving: "Invite ready for {name}" with the same two actions, and Done.
- Add a child gains the **Email** chip (B-6): Name, birth date, Email; after saving, the same two actions.
- Messages: "All 5 places are used." / "This plan is for one person." (the trigger's hint), "Only a parent can invite people.", "{email} already has an open invite. Share the link again from People.", "{email} is already in your household.", "Enter a real email address.", "Email isn't set up yet. Share the link instead.", "We couldn't send the email. Share the link instead.", connection message as in S5.2.

### D-4. Input rules (`packages/shared/src/invites.ts`, shared by phone, routes and page)
Name as S5.2; email by `normalizeEmail`; role `parent` or `other_adult` for Invite an adult, `child` only from Add a child; birth date as S5.2 for a child only; token `^[A-Za-z0-9_-]{43}$`; password by S4.2's rules.

### D-5. Tests
- pgTAP `s5_1_invites`:
  - grants (each function's role; `invites` has no client grants);
  - AC4: child, other adult, removed parent and another household's parent refused;
  - AC3: fifth place taken by an open invite refuses a new invite and a new child; Individual plan refuses with its hint; a cancelled or expired invite frees the place;
  - the token: hash stored, raw token never in the table, renew kills the old hash, accept twice refused, expired refused, cancelled refused;
  - bound to the email: `accept_invite` with an Auth user of another email refused, with a linked Auth user refused;
  - AC2: accept makes the person with the invite's role and name, `sign_in_type` email, and their personal budget; a child invite keeps the birth date rule;
  - race: the last place taken between `create_invite` and `accept_invite` of another invite is refused under the lock (R-2 pattern from S5.2);
  - `household_invites` for parent, child and other adult.
- Route tests (test doubles): check order; nothing made when lookup refuses; cleanup deletes only the user made in this request; `email_exists`; no token or password in any answer or log line; send-invite `not_configured` and `send_failed`; the Resend call carries only the email, subject and body.
- Phone unit tests: form checks, the share text, the places line with invites, which actions show for parent, child and other adult.
- Break checks for each refusal, the place count with invites, single use and the email binding. Fingerprints checked unchanged.

### D-6. First hosted checks
The accept page, the routes and a real join run on dev after the batch merges (the routes reach preview phones only then). Email sending is checked once Joseph sets the two settings; until then sharing the link covers family testing.

## Not built here
- Moving an existing account into another household (B-7).
- Changing an invited person's role or email after the invite is made (cancel and invite again).
- Inviting from the web dashboard; the invite is phone-only, like the rest of People.
- Remove, archive and hand-off (S5.5); visibility switch (S5.3).
- A shared rate limit across server instances (already a pre-launch note).
- Push or in-app notice to the inviter when an invite is accepted (no AC asks for it).

## Acceptance checks

| AC | Check |
|---|---|
| 1 | pgTAP: parent creates an invite → open invite, place held, `household_invites` lists it; route test: send-invite sends one email with the link; phone test: People shows "Invited". Real email once the sender is set |
| 2 | pgTAP: `accept_invite` → person with the invite's role, `sign_in_type` email, personal budget; route test: Auth user made for the invite's email with the password; a real join on dev after the batch merges |
| 3 | pgTAP: 5 places used (people or open invites) → `limit_reached` with hint "All 5 places are used"; phone shows "All 5 places are used." |
| 4 | pgTAP: child, other adult, removed parent, other household → `not_allowed`; the phone shows no invite actions to them |
| Reviewer: single use, expires, bound to email, parent can share | pgTAP: second accept refused, expired refused, other email refused, renew kills the old link; phone: Share link through the built-in share sheet |
