import { createClient } from './supabase-client';
import type Stripe from 'stripe';
import { householdIdFrom, type SubscriptionNow, type VerifiedEvent, type WebhookDeps } from './stripe-webhook';
import { paymentSettings, stripeClient, type PaymentSettings } from './payments';
import { serverSupabase, type ServerSupabaseSettings } from './server-env';

// STEW-88: the real webhook deps. Stripe checks the signature with STRIPE_WEBHOOK_SECRET; the
// subscription is read again from Stripe; the database is written only through
// apply_stripe_subscription() with the server's secret key.

const NO_SESSION = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const WEBHOOK_SECRET = /^whsec_[A-Za-z0-9+/=_-]{16,}$/;

/** The webhook signing secret, or null when it's missing or malformed. */
export function webhookSecret(env: Record<string, string | undefined> = process.env): string | null {
  const secret = env.STRIPE_WEBHOOK_SECRET;
  return secret && WEBHOOK_SECRET.test(secret) ? secret : null;
}

/** The latest period end over the subscription's items (Stripe keeps it per item). */
export function periodEndOf(subscription: Stripe.Subscription): Date | null {
  const ends = subscription.items.data
    .map((item) => item.current_period_end)
    .filter((end): end is number => typeof end === 'number' && Number.isFinite(end));
  return ends.length ? new Date(Math.max(...ends) * 1000) : null;
}

/** STEW-202 D-1: the plan and period of the subscription's first price, matched against our four price ids. */
export function priceOf(subscription: Stripe.Subscription, prices: PaymentSettings['prices']): SubscriptionNow['price'] {
  const id = subscription.items.data[0]?.price?.id;
  if (typeof id !== 'string') return null;
  for (const plan of ['family', 'individual'] as const) {
    for (const period of ['monthly', 'yearly'] as const) {
      if (prices[plan][period] === id) return { plan, period };
    }
  }
  return null;
}

export function stripeWebhookDeps(
  supabase: ServerSupabaseSettings,
  stripe: Stripe,
  secret: string,
  prices: PaymentSettings['prices'],
): WebhookDeps {
  const db = createClient(supabase.url, supabase.secretKey, NO_SESSION);
  return {
    verify(body, signature) {
      try {
        const event = stripe.webhooks.constructEvent(body, signature, secret);
        const object = (event.data as { object?: unknown }).object;
        if (!object || typeof object !== 'object') return null;
        return {
          id: event.id,
          type: event.type,
          livemode: event.livemode,
          object: object as Record<string, unknown>,
        } satisfies VerifiedEvent;
      } catch {
        return null;
      }
    },
    async subscription(id): Promise<SubscriptionNow> {
      const subscription = await stripe.subscriptions.retrieve(id);
      const customer = subscription.customer;
      return {
        id: subscription.id,
        status: subscription.status,
        customerId: typeof customer === 'string' ? customer : (customer?.id ?? null),
        householdId: householdIdFrom(subscription.metadata?.household_id),
        periodEnd: periodEndOf(subscription),
        price: priceOf(subscription, prices),
      };
    },
    async apply(input) {
      const { data, error } = await db.rpc('apply_stripe_subscription', {
        p_event_id: input.eventId,
        p_event_type: input.eventType,
        p_household_id: input.householdId,
        p_subscription_id: input.subscriptionId,
        p_customer_id: input.customerId,
        p_stripe_status: input.stripeStatus,
        p_period_end: input.periodEnd ? input.periodEnd.toISOString() : null,
        p_plan: input.plan,
        p_billing_period: input.billingPeriod,
      });
      if (error || typeof data !== 'string') throw new Error('apply_failed');
      return data;
    },
    log(line) {
      console.info(line);
    },
  };
}

/** The deps when payments are on and the webhook secret is set; null otherwise (route answers 404). */
export function webhookSetup(): WebhookDeps | null {
  const settings = paymentSettings();
  const supabase = serverSupabase();
  const secret = webhookSecret();
  if (!settings || !supabase || !secret) return null;
  return stripeWebhookDeps(supabase, stripeClient(settings), secret, settings.prices);
}
