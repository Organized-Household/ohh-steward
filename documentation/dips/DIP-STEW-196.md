# DIP — STEW-196: The email confirm link opens an "Email confirmed" page

| Field | Value |
|---|---|
| Story | STEW-196 (Dec 26). Joseph's Dec 22 adjustment, his go Dec 26 ("Go ahead."). Batch 7, holding branch `stories/batch-7`. |
| Author / date | BHong, 2026-12-26 |
| Readiness | Draft, waiting on review. **Sign-in flow change; no migration, no money.** |
| Sources | `apps/web/lib/register.ts` `signUp` calls `auth.signUp` with no `emailRedirectTo`, so the confirm link goes to Supabase's Site URL (the dev home page) with the session tokens in the URL fragment. Auth is shared with OHh Keeper, so the Site URL itself must not change. `originOf(request)` (lib/checkout.ts) already gives the site the person signed up on, for Stripe's return address. |

## Decisions
- **D-1.** `signUp` passes `emailRedirectTo: <origin of the sign-up request>/email-confirmed`. Supabase only follows it when the address is on the project's Redirect URLs list; otherwise it falls back to the Site URL as today, so a forged Host can't send the link anywhere else.
- **D-2. New page `/email-confirmed`** (web, no sign-in, not indexed):
  - It never creates a session: no Supabase client on the page. It reads only the fragment's `error_code` / `error`, then removes the whole fragment from the address bar at once (`history.replaceState`), so the tokens don't sit there or in history.
  - No error: "Your email is confirmed" / "Open OHh Steward on your phone and sign in with this email." plus the App Store and Google Play buttons (same as the "Check your email" page).
  - `otp_expired` or any other error: "This link has expired or was already used" / "If you already confirmed your email, sign in on the app."
- **D-3. Owner step (Joseph, Supabase dashboard, dev project ohhdb-dev):** Authentication, URL Configuration, Redirect URLs: add `https://steward-preview.organizedhousehold.app/email-confirmed`. Prod later, with the other REL-1 steps. Until then the link keeps landing on the home page, nothing breaks.

## Choices
- **B-1. Where the link points.** (a) The site the person signed up on (D-1). (b) Always WEB_BASE_URL of the environment. **Default: (a)**, since dev runs on steward-preview, not WEB_BASE_URL.
- **B-2. Expired-link wording.** (a) D-2. (b) Also offer a "send a new link" button. **Default: (a)**: a resend needs a new rate-limited route; the app already says "Confirm your email first" at sign-in.

## Tests
- Web unit: signUp passes the redirect built from the request origin; the page shows the confirmed text with no error, the expired text for `otp_expired` and for any other error, has the store buttons, and holds no Supabase client; the fragment-clearing code runs.

## Smoke test for Joseph
1. Do the D-3 owner step.
2. Sign up on steward-preview with a new +alias email (pay with 4242 if asked).
3. Tap the link in the email: the "Your email is confirmed" page opens, and the address bar ends in /email-confirmed with nothing after it.
4. Tap the same link again: the expired page shows.
