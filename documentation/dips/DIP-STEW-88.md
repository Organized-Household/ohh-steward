# DIP-STEW-88: S4.4 Payment webhook sets the subscription status (Stripe test mode)

Joseph, Dec 21 (cmsg_01MKgWrrutmab6xbhGmsCEMn8q3tDhYewfSX1uf5zxBRrw): "Can we now implement stripe on steward paywall?"
Holding branch `stories/stripe` (STEW-87 merged there, e70cfab).

## AC (Jira STEW-88, unchanged)
1. Verified successful payment event -> household becomes active.
2. Verified failed renewal or cancellation -> lapsed or cancelled.
3. Signature doesn't verify -> rejected, nothing changes.
4. Same event twice -> status not changed twice.

## Today
- `households.subscription_status` (unpaid/active/lapsed/cancelled), default unpaid; signed-in callers can read it, never write it (only `parent_visibility` is updatable).
- STEW-87 puts the household id on the Checkout Session (`client_reference_id` + `metadata.household_id`) and on the subscription (`subscription_data.metadata.household_id`).
- No webhook, no Stripe ids stored, no event table.

## Plan
D-1 Migration `20261222100000_stripe_webhook.sql` (renamed from 20261221050000 on Dec 22 so it sorts after dev's STEW-188 migration; db push applies only newer migrations) (new file):
- Built as: `private.household_billing (household_id pk -> households on delete cascade, stripe_customer_id, stripe_subscription_id unique, period_end, updated_at)` instead of new households columns, because households has a whole-table select grant and signed-in callers would read the Stripe ids. No client role can read or write it.
- `private.stripe_events (event_id text primary key, type text not null, household_id uuid, outcome text not null, received_at timestamptz not null default now())`. In `private`, so the API never exposes it.
- `public.apply_stripe_subscription(p_event_id, p_event_type, p_household_id, p_subscription_id, p_customer_id, p_stripe_status, p_period_end)` returns text; `security definer set search_path = ''` with fully qualified names (review add), execute granted to `service_role` only (revoked from public, anon, authenticated). In one transaction:
  1. insert the event id; if it's already there, return `duplicate` and change nothing (AC4);
  2. lock the household row; unknown household -> record `no_household`, return it;
  3. map Stripe's status: `active`, `trialing` -> active; `past_due`, `unpaid`, `paused` -> lapsed; `canceled`, `incomplete_expired` -> cancelled; `incomplete` -> no change (payment not finished);
  4. **second subscription** (coordinator): the household already has a different `stripe_subscription_id` and is active, and this event is for another subscription -> record outcome `second_subscription`, change nothing, return it. The route logs one warning line with only Stripe-lookup ids (subscription id, event id; review add), no email or customer data so it can be cancelled and refunded in the Stripe Dashboard. A second subscription for a household that is NOT active (lapsed or cancelled, paying again) replaces the old id and sets the status (AC "paying again restores it").
  5. otherwise set status, ids and period end; record outcome `updated` (or `unchanged` when nothing differs).
D-2 Route `POST /api/stripe/webhook` (Node runtime, dynamic):
- reads the raw body (max 256 KB) and `stripe-signature`; `stripe.webhooks.constructEvent` with `STRIPE_WEBHOOK_SECRET` (must start `whsec_`); any failure -> 400, nothing written (AC3). While payments are off (free test on or settings missing) -> 404.
- handles `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`; anything else -> 200 `ignored`.
- never trusts the event body's status: it takes the subscription id from the event, **re-reads the subscription from Stripe** (out-of-order and late events then write the current truth), takes the household id from the subscription's metadata (or the session's `client_reference_id` for `checkout.session.completed`), and calls `apply_stripe_subscription` with the service role.
- a Stripe or database error -> 500, so Stripe retries (for up to 3 days); the event id is only stored when the update commits, so the retry is processed.
- logs: event id, type, outcome. No email, name, card or address.
D-3 Settings: `STRIPE_WEBHOOK_SECRET` (whsec_, Vercel Preview, branch `stories/stripe` only, set by Joseph). Same payments switch as STEW-87.
D-4 Tests:
- pgTAP `stew88_stripe_webhook.test.sql`: only service_role can execute; each Stripe status maps right; duplicate event id changes nothing; second subscription on an active household is flagged and changes nothing; paying again after cancelled/lapsed restores active; unknown household recorded, no change; signed-in parent can't update status or the new columns; another household untouched.
- vitest (Stripe mocked): bad or missing signature -> 400 and no database call; payments off -> 404; each handled type re-reads the subscription; ignored types -> 200; Stripe error -> 500; out-of-order (a `deleted` event followed by an older `updated`) writes what Stripe says now.
- `database.types.ts` regenerated in CI as usual.

## Joseph's steps (test mode, after the stories/stripe preview builds)
1. **Vercel builds only `dev` today.** Every other branch's deployment is cancelled (Ignored Build Step in Vercel's settings, not in the repo). For the test link to exist, Vercel, ohh-steward, Settings, Git, Ignored Build Step must also allow `stories/stripe`. Previews have no password or Vercel login, so Stripe can reach the webhook.
2. Stripe test Dashboard, Developers, Webhooks, Add endpoint: `https://ohh-steward-git-stories-stripe-joseph-punzalans-projects.vercel.app/api/stripe/webhook` (exact address confirmed once the branch builds), events: the six in D-2. Copy the signing secret (whsec_...).
3. Vercel, Environment Variables, Preview, branch `stories/stripe`: `STRIPE_WEBHOOK_SECRET`. Never in chat.
4. The `stories/stripe` preview uses the dev database; the migration reaches dev only when the batch PR merges to dev. Until then the test link's webhook answers 500 (function missing) and Stripe retries; nothing breaks. (Or: B-1.)

## Review (Dec 21): approved, B-1 (a); adds: search_path = '' and ids-only warning line.

## Decision for Joseph or the coordinator
B-1 When to test end to end. The migration is applied to dev by the "DB dev" job only on merge to dev.
  (a) Recommended: merge the three stories to dev as one batch PR first (free test stays on for dev and the public site, so nothing shows), then test on the stories/stripe link against dev's database.
  (b) Test checkout only (STEW-87) on the link now; webhook testing waits for the dev merge.

Risk: high (money, status, new definer function, migration). Rollback: unset the webhook secret (route 404); a follow-up migration drops the function and columns.
