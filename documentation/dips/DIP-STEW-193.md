# DIP — STEW-193: Someone with an existing OHh login can start a Steward household

| Field | Value |
|---|---|
| Story | STEW-193 (Dec 24), follow-up of STEW-190. Joseph's go: "go on both." (Dec 23, 7:18 PM). On `stories/keeper-share` after STEW-192. |
| Author / date | BHong, 2026-12-24 |
| Readiness | For the reviewer. **Sign-in change; no migration** (uses `register_household` as is). Three choices. |
| Sources | `/register` (`register-content.tsx`, `app/api/register/route.ts`, `lib/register.ts`): `signUp` with an email that already has a login answers an obfuscated user, so the route sends the STEW-186 "existing account" email and shows the same "check your email" screen (no leak). `register_household(p_auth_user_id, …)` (service_role) refuses `already_registered` when the login already has a Steward person. `/account` signs in with email and password in the browser. |

## Decisions
- **D-1. A second way in, behind a password: "Sign in to start Steward".** `/register` gets one line under the form: "Already have an OHh login from another OHh app? Sign in to start Steward" → `/register/existing`.
  - Step 1: email + password sign-in in the browser (same client code as `/account`, eye icon on the password).
  - Step 2: the same choices as sign-up minus email and password: first and last name, plan, monthly/yearly, the 18+ box, plus the browser's time zone and currency (STEW-189).
  - Submit posts to new `POST /api/register/existing` with the session's access token.
- **D-2. The route** checks the token (`getUser`), calls `register_household` for **that** user id only (never an id from the body), with the same input checks as `/api/register`. Answers:
  - created → same as a new sign-up after email confirm: with payments on, the Stripe checkout URL (same `checkout(userId, email)`); with the free test, "Your household is ready, open the app".
  - `already_registered` → "This login already has a Steward household. Sign in to the app." (Only shown after a correct password, so it leaks nothing a stranger can see.)
  - no or bad token → 401 "Sign in again".
- **D-3. The STEW-186 email gets one more line** when the existing login has **no** Steward person (checked server-side with `sign_in_has_person` when sending): "If you made this login in another OHh app, choose 'Sign in to start Steward' on the sign-up page." A login that already has Steward keeps today's email. The screen stays the same "check your email" in every case (no leak).
- **D-4. Nothing changes** for new emails, for the phone app, or for logins that already have a household.

## Choices
- **B-1. How an existing login starts Steward.** (a) Sign in on the web, then the short form (D-1). (b) A one-time link in the STEW-186 email that carries the typed details. **Default: (a)**: no stored pending sign-ups, no new link to protect; the password proves it's them.
- **B-2. Where.** (a) Web only (sign-up already lives there). (b) Also in the phone app. **Default: (a).**
- **B-3. Rate limit** on `/api/register/existing`: (a) the same per-IP limit `/api/register` uses. **Default: (a).**

## Tests
- Web unit: route refuses without a token (401), takes the user id only from the token, maps created / already_registered / failure, starts checkout when payments are on, runs the input checks; the email adds the extra line only when `sign_in_has_person` is false; the screen answer is identical for new and existing emails.
- Route test (local stack): a login made with no household signs in, posts, gets a household; a second post answers already_registered.
- Page test: `/register` shows the link; `/register/existing` renders both steps.

## Smoke test for Joseph
1. Make a login with no household, like a Keeper login: Supabase dashboard → Authentication → Add user → a +alias email and a password, Auto Confirm on.
2. On `/register`, tap "Sign in to start Steward", sign in, pick a plan, tick 18+, continue: Stripe test checkout (4242) opens; after paying, the app shows the new household.
3. Try the same again: "This login already has a Steward household."
