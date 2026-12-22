# DIP-STEW-89: S4.5 Manage or cancel the subscription on the web (Stripe test mode)

Joseph, Dec 21 (cmsg_01MKgWrrutmab6xbhGmsCEMn8q3tDhYewfSX1uf5zxBRrw): "Can we now implement stripe on steward paywall?"
Holding branch `stories/stripe` (STEW-87 e70cfab, STEW-88 8ec8b17).

## AC (Jira STEW-89, unchanged)
1. Account owner signs in on the web -> can open the provider's page to update payment or cancel.
2. Anyone who is not the account owner -> sees no subscription controls.
3. A cancellation takes effect -> the household becomes view-only (S8.1).

## Today
- The web app has no parent sign-in page (web = marketing, paywall, registration, reset password, invites). The phone is where people sign in.
- `private.current_person()` already refuses a sign-in that still owes its two-step code (S3.6 D-1), and tells whether the caller is the owner.
- STEW-88 keeps the Stripe customer id in `private.household_billing` and sets `households.subscription_status` from the webhook.

## Plan
D-1 Migration `20261222100100_my_billing_customer.sql` (renamed from 20261221060000 on Dec 22, same reason as DIP-STEW-88): `public.my_billing_customer()` returns text; `security definer set search_path = ''`, fully qualified. Uses `private.current_person()`: no person (signed out, or two-step code still owed) -> `not_allowed` (42501); not the owner -> `not_owner` (42501); owner with no Stripe customer yet -> null; else the `cus_` id. Execute granted to `authenticated` only (revoked from public, anon). Read only.
D-2 Page `/account` ("Sign in to manage", same card layout as `/register`). 404 while the free test is on (public sees nothing).
- Sign in with email and password (Supabase in the browser, session kept in memory only, not saved in the browser). If the person has two-step sign-in, the page asks for the 6-digit code (shared `twoStepCode` and messages, as on the phone).
- After sign-in it calls `POST /api/billing/portal` with the access token:
  - owner with a customer -> the button "Manage payment or cancel" opens Stripe's page;
  - owner with no customer yet (never finished paying) -> "Your payment isn't finished, so there's nothing to manage yet." (B-2);
  - not the owner -> "Only the account owner can manage the subscription." and no button (AC2).
- "Sign out" button; leaving the page ends the session anyway.
D-3 Route `POST /api/billing/portal` (Node runtime). 404 while payments are off. Bearer token required (401). Calls `my_billing_customer()` with the caller's token: `not_owner` -> 403 `not_owner`; null -> 409 `no_subscription`; a `cus_` id -> `stripe.billingPortal.sessions.create({ customer, return_url: origin + '/account' })` -> 200 `{ url }`. Stripe failure -> 503. The page only follows an `https://billing.stripe.com/` address. The customer id never goes to the browser.
D-4 AC3: a cancellation in the portal ends the subscription (B-1), Stripe sends `customer.subscription.deleted`, and STEW-88 sets the household to `cancelled`. Making a cancelled household view-only is S8.1, which stays parked so testers aren't locked out; this story does not change what the phone app allows.
D-5 Not in this story: a link to this page from the phone app (Apple's rule on paying outside the app is the open January question); switching plans in the portal; starting a new subscription after cancelling.
D-6 Tests: pgTAP `stew89_billing_customer.test.sql` (owner gets the id; owner without one gets null; another parent and a child get not_owner; anon can't run it; another household's id never returned). Vitest: route (404 off, 401, 403, 409, 200 with the portal URL and return_url, 503) and page logic (which message for which answer; only billing.stripe.com is followed; free test on -> page 404 and no Stripe words in client code).

## Joseph's steps (Stripe test mode)
1. Stripe Dashboard (test mode), Settings, Billing, Customer portal: turn on "Update payment methods" and "Cancel subscriptions" (B-1: at the end of the billing period), turn off "Switch plans", and Save. Stripe refuses to open the portal until this page is saved once.
2. Nothing new in Vercel: it uses `STRIPE_SECRET_KEY` and the Supabase settings already there.

## Review (Dec 21): approved, B-1 (a) (a Stripe portal setting Joseph sets; the code works either way), B-2 (a).

## Decisions
B-1 When does a cancellation take effect?
  (a) Recommended: at the end of the period they paid for; the household stays active until then, then becomes cancelled.
  (b) Right away, with no refund.
B-2 An owner who never finished paying signs in on the web.
  (a) Recommended for now: say the payment isn't finished; no button. Finishing payment from this page is a later story.
  (b) Add a "Finish payment" button that starts a new checkout from here.

Risk: medium (sign-in on the web, money controls; no money moves here). Rollback: remove the page and route; the function only reads.
