# DIP — STEW-194: "Start Steward with your OHh login" begins with a real sign-in screen

| Field | Value |
|---|---|
| Story | STEW-194 (Dec 24), follow-up of STEW-193. Joseph: it "does not look like a login screen". His go Dec 26 ("Go ahead."). Batch 7. |
| Author / date | BHong, 2026-12-26 |
| Readiness | Draft, waiting on review. **Sign-in screen change; no route, migration or money change.** |
| Sources | `/register/existing` is a mode of the sign-up page (`register-content.tsx`): plan, then "2. Your OHh login" with first/last name, email and password, then the summary, 18+ box and Create. One press signs in (`signInExisting`, two-step code via `verifyExistingCode`) and posts to `/api/register/existing` with the token (`sendExisting`). The browser client keeps no session (`persistSession: false`). |

## Decisions
- **D-1. Step 1 is only a sign-in card.** Title "Sign in with your OHh login", lead "Use the email and password from your other OHh app, like OHh Keeper." Fields: email, password (eye icon, current-password), the 6-digit two-step code when the login has one, and a "Sign in" button. Under it: "New to OHh? Sign up instead" → `/register`. No plan, names or 18+ box on this step. Same messages as today for a wrong login, unconfirmed email or wrong code.
- **D-2. Step 2 after a good sign-in.** "Signed in as <email>" with "Not you? Sign in again" (clears the token and goes back to step 1). Then the same plan, period, first and last name, summary, 18+ box and "Create my household" as today, posting with the token kept in memory only.
- **D-3. A token that ran out** (401 from the route) sends the person back to step 1 with "Your sign-in ran out. Sign in again." Nothing else changes: same route, same checks (unconfirmed email refused, already_registered for any login a Steward person uses), same rate limits.

## Choices
- **B-1. When "already has a household" shows.** (a) At Create, as today. (b) Right after sign-in, with a new read. **Default: (a)**: no new route; the message only shows after a correct password either way.

## Tests
- Web unit: step 1 shows only the sign-in fields and the Sign in button (no plan, names, 18+); a good sign-in shows step 2 with "Signed in as"; "Not you?" goes back and drops the token; a 401 at Create goes back to step 1 with the ran-out message; the two-step code field shows when the login needs it.

## Smoke test for Joseph
1. On steward-preview, open `/register`, tap "Sign in to start Steward": you see a plain sign-in screen.
2. Sign in with a login that has no household: the plan page opens with "Signed in as …"; pick a plan, tick 18+, Create: Stripe test checkout (4242).
