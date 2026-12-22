# DIP-STEW-87: S4.3 Checkout and success page (Stripe test mode)

Joseph, Dec 21 (cmsg_01MKgWrrutmab6xbhGmsCEMn8q3tDhYewfSX1uf5zxBRrw): "Can we now implement stripe on steward paywall?"
Plan: ohh-steward-reviews/stripe-plan-dec21.md (Stripe planner, sandbox "Organized Household sandbox", test mode only).

## Stories (already in Jira, no new ones filed)
- STEW-87 S4.3 Checkout and success page (this DIP)
- STEW-88 S4.4 Payment webhook sets subscription status (DIP next)
- STEW-89 S4.5 Manage or cancel on the web (DIP after)
- STEW-110 S8.1 View-only when payment lapses: NOT in this set. While the free test runs every household is "unpaid", so S8.1 would lock every tester. It needs its own decision later.
Holding branch `stories/stripe`; one PR to dev after the three stories.

## Today
- Website registration (S4.2, `/api/register`) makes the Auth user and calls `register_household` (returns the household id; household starts `subscription_status = 'unpaid'`, with `plan` and `billing_period` from the form). The page then shows "Check your email" with the store links.
- `FREE_TEST = true` is a code constant in `apps/web/app/home-content.tsx`: buttons say "Join the free test", no payment anywhere.
- No Stripe code, package, env or table yet. The phone app shows no price, store purchase or web link (checked).

## Plan
D-1 Package: add `stripe` (official Node SDK, server only) to apps/web. API version pinned in code.
D-2 Settings (names only; values set by Joseph in Vercel, never in chat or the repo): `STRIPE_SECRET_KEY` (must start `sk_test_`; the code refuses any other prefix, so live mode can't run by mistake), `STRIPE_PRICE_FAMILY_MONTHLY`, `STRIPE_PRICE_FAMILY_YEARLY`, `STRIPE_PRICE_INDIVIDUAL_MONTHLY`, `STRIPE_PRICE_INDIVIDUAL_YEARLY`. `server-env.ts` reads them at request time; missing or wrong = payments off (same pattern as `SUPABASE_SECRET_KEY`).
D-3 Payments on/off: payments run only when the free test is off AND the Stripe settings are present (see B-2 for how the free test is switched).
D-4 Checkout starts at registration (only on the `stories/stripe` preview while the free test is on elsewhere): when payments are on and `register_household` returns `created`, `/api/register` creates a Checkout Session in the same request and answers `{ status: 'pay', url }`; the page sends the browser to `url`. Already-registered or unconfirmed cases keep today's "Check your email" answer (no checkout, nothing revealed).
  - Session: `mode: 'subscription'`, hosted page, one line item = the price for the household's `plan` + `billing_period` read from the database by household id (never from the request), `client_reference_id` and `metadata.household_id` = household id, `customer_email` = the email just registered, `success_url` = `/register/paid?session_id={CHECKOUT_SESSION_ID}`, `cancel_url` = `/register?payment=cancelled`, idempotency key per attempt, `automatic_tax: { enabled: true }`. No card data touches Steward (AC4): Stripe's hosted page takes it.
D-5 Success page `/register/paid`: the server retrieves the session; `complete` shows "You're all set" with the Google Play and App Store links (testing invites while testing, AC2) and the check-email line; `open` or anything else shows the try-again state (AC3). The household's status is NOT changed here; only the webhook (S4.4) sets it.
D-6 Try again (AC3): see B-3. The household stays `unpaid`; nothing is charged until Checkout completes.
D-7 Tests (vitest, Stripe mocked): free test on = today's flow unchanged (reel wording kept); automatic tax on; a non-CAD or non-recurring price refused; session params (price chosen from the database plan, metadata, URLs, no client amount); live key refused; already-registered gives no checkout; success page complete/open; retry refuses a paid household and a session that isn't ours. Repo checks: no `STRIPE_` value in the repo or client bundle (secret scan + client-imports test extended).

## Decided (Joseph, Dec 21, cmsg_01MKgWrrutmab6xbhGmsCEMnUJ7HfbFsMTEXRfedp8U9m3)
B-1 Currency and tax: "CAD with tax." **Changed Dec 21 (Joseph): "I want to keep the USD numbers that we currently have in our paywall." Prices are USD at the paywall's own amounts (Family $4.99/mo, $54.89/yr; Individual $1.99/mo, $21.89/yr), tax on top; the server refuses a price that isn't USD, isn't that exact amount or isn't tax-exclusive. The CAD notes below are kept as history.** The AC stays as written, in USD: Checkout shows the plan in USD with tax added from the buyer's location.
  - Checkout runs with `automatic_tax: { enabled: true }`; Checkout collects the billing address it needs to work out the tax.
  - The 4 prices are CAD, recurring, tax behaviour **exclusive** (tax added on top, like his "+ tax").
  - **Open value:** the CAD amounts. Being asked of Joseph: the same numbers in CAD ($4.99 / $54.89 and $1.99 / $21.89) or converted. Nothing is invented here; the code takes whatever 4 price ids are set, and the server checks each price is CAD and recurring before use.
  - The website's plan cards show today's USD prices from `@ohh/shared` PLANS. Once the CAD amounts are known, the cards switch to those amounts with "CAD + tax" (one text change, in this story). That change shows on the public site too; the free-test banner and buttons stay as they are.
B-2 Testing: "i still want testing free... what ever i said in the reel... should remain effective. But I want another path so we can test Stripe." Option (a): the free test becomes the Vercel setting `NEXT_PUBLIC_FREE_TEST` (on unless exactly `off`). Dev and the public site (steward-preview.organizedhousehold.app) keep it on, so they stay exactly as in the reel. Joseph switches it off, with the Stripe settings, only for the Vercel Preview branch `stories/stripe`; that branch's preview link is the one place that takes Stripe test cards.
B-3 Try again after leaving the payment page: option (a), coordinator's pick of the simpler path (Joseph can change it). Before leaving for Stripe, the register page keeps the Checkout Session id in that browser tab. Coming back with `payment=cancelled`, it shows "Payment wasn't finished. Try again"; the button sends the id to `/api/checkout/retry`, which asks Stripe for that session, takes the household id from it, checks the household is still `unpaid`, and makes a new session. No new secret. If the tab was closed, the page says payment wasn't finished and to write to ohhsteward.support@gmail.com (S4.5's web sign-in gives a way back later).

## Joseph's steps (all in test mode; exact clicks again in the build report)
1. **Stripe Tax** (Stripe test Dashboard, sandbox "Organized Household sandbox", Settings, Tax):
   - Head office address: confirm the business address (Stripe uses it as the origin).
   - Preset product tax code: "Software as a service (SaaS) - personal use" (`txcd_10103000`, checked against Stripe's tax code list). Joseph confirms the classification; ask his accountant if unsure.
   - Include tax in prices: Exclusive (or Automatic, which is exclusive for CAD).
   - Registrations (Tax, Locations): add the GST/HST registration(s) he holds or plans. Without a registration where the buyer lives, Stripe shows $0 tax. For testing he can add an Ontario HST registration in the sandbox to see tax on the page; real registrations are his decision (small-supplier rule).
2. **Prices** (Product catalog): 2 products, Steward Family and Steward Individual, each with tax code `txcd_10103000`; 4 recurring CAD prices, tax behaviour Exclusive: Family monthly and yearly, Individual monthly and yearly, at the CAD amounts he gives. Copy the 4 price ids (price_...).
3. **Vercel** (ohh-steward, Settings, Environment Variables, Preview, branch `stories/stripe` only): `NEXT_PUBLIC_FREE_TEST=off`, `STRIPE_SECRET_KEY` (sk_test_ from Developers, API keys), `STRIPE_PRICE_FAMILY_MONTHLY`, `STRIPE_PRICE_FAMILY_YEARLY`, `STRIPE_PRICE_INDIVIDUAL_MONTHLY`, `STRIPE_PRICE_INDIVIDUAL_YEARLY`. Never paste a key in chat. The webhook secret comes with S4.4.
4. Nothing in live mode.

## Flags (not built here)
- Apple: outside the US the iOS app must not link to or mention buying on the web (anti-steering). Today it doesn't, and S8.1's "no price or payment link" rule keeps it that way. The multiplatform-service rule may still expect in-app purchase: check before the January store submission.
- Real tax registrations (GST/HST small-supplier rule) and Stripe Managed Payments (merchant of record): Joseph's decisions; nothing here blocks either. With no registration, tax shows as $0.

Risk: medium (money, new server secret). Rollback: unset the Stripe settings (payments off at once); revert the PR.
