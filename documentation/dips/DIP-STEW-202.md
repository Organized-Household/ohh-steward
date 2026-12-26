# DIP — STEW-202: The Stripe webhook keeps the monthly/yearly period up to date

| Field | Value |
|---|---|
| Story | STEW-202 (Dec 26), found in STEW-197 (profile card shows "Family-Monthly"). Reviewer: added to batch 7 after STEW-197. Joseph's go for the batch Dec 26 ("Go ahead."). |
| Author / date | BHong, 2026-12-26 |
| Readiness | **Approved** by the reviewer Dec 26 with B-1 (a) and two conditions: drop the old 7-argument signature in the same migration so only one function exists (pgTAP checks it, and that a 7-argument named call still works); out-of-order events can't set an old period back. **Money data + migration (one function changes). Stripe stays in test mode; no Stripe setting changes.** |
| Sources | `steward.apply_stripe_subscription(event, type, household, subscription, customer, stripe_status, period_end)` (STEW-88, moved to `steward` by STEW-191) sets `subscription_status` only; `billing_period` is set once at sign-up. The route (`lib/stripe-webhook.ts`) re-reads the subscription on `customer.subscription.created/updated/deleted` and invoice events (`stripe-webhook-stripe.ts` `subscription()`). The four price ids are server settings (`paymentSettings().prices[plan][period]`). |

## Decisions
- **D-1. The route works out plan and period from the subscription's price.** `subscription()` also returns the first item's price id. The route maps it against the four configured price ids to `{plan, period}`; an unknown price gives none (no change).
- **D-2. Migration `20261226010000_stripe_period.sql`:** drop the old 7-argument function, then create one with the optional parameter pair `p_plan text default null, p_billing_period text default null` (a 7-argument named call, like today's route, still works during the deploy window). Inside the existing branch that writes billing (never in the second/other-subscription branch), after the status step: when `p_billing_period` is 'monthly' or 'yearly', `p_plan` equals the household's own `plan`, and it differs from `billing_period`, update `billing_period` and count the event as `updated`. A price for the other plan never changes plan or period (plan switches change people limits; out of scope), and the event outcome is `plan_mismatch` only when nothing else changed. Same grants: execute for `service_role` only.
- **D-2a. Out-of-order events (reviewer's condition 2).** The route reads the subscription again from Stripe for every event (STEW-88 D-2) and passes what Stripe says now: status, period end and now the price. So a late or repeated event writes the current period, never the one in its own payload. The household row is locked for the update (`for update`), so two events don't interleave. No event-time check is needed.
- **D-3.** No client can call it; no new table or column; audit stays as it is for `households` updates.

## Choices
- **B-1. Price for the other plan (Family ↔ Personal switch in the portal).** (a) Change nothing and record `plan_mismatch`. (b) Change the plan too. **Default: (a)**; the portal should only offer the same plan's two prices, which is Joseph's portal setting.

## Tests
- pgTAP: a matching yearly price on a monthly household sets yearly (`updated`); same period → `unchanged`; other plan's price → period unchanged; second/other subscription branch never changes the period; null price args behave as today; still service_role only.
- Web unit: price id maps to plan/period for each of the four settings; unknown price → nulls; the apply call passes them.

## Smoke test for Joseph
1. In Stripe test mode, open your test household's billing portal from `/account` and switch Monthly ↔ Yearly.
2. Reopen the app twice (after the update): the profile card shows the new period.
