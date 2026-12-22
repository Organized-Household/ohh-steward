import { createClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import { PLAN_IDS, BILLING_PERIODS, type BillingPeriod, type PlanId } from '@ohh/shared';
import type { CheckoutDeps, HouseholdForCheckout, SessionSummary } from './checkout';
import { paymentSettings, stripeClient, type PaymentSettings } from './payments';
import { serverSupabase, type ServerSupabaseSettings } from './server-env';

// STEW-87: the real checkout deps. The household is read with the secret key on the server (its plan,
// billing period and status); Stripe is called with the sk_test_ key. Nothing here writes to the
// database.

const NO_SESSION = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const STATUSES = ['unpaid', 'active', 'lapsed', 'cancelled'] as const;

function toHousehold(row: Record<string, unknown> | null): HouseholdForCheckout | null {
  if (!row) return null;
  const { id, plan, billing_period: period, subscription_status: status } = row;
  if (
    typeof id !== 'string' ||
    !(PLAN_IDS as readonly unknown[]).includes(plan) ||
    !(BILLING_PERIODS as readonly unknown[]).includes(period) ||
    !(STATUSES as readonly unknown[]).includes(status)
  ) {
    return null;
  }
  return {
    id,
    plan: plan as PlanId,
    billingPeriod: period as BillingPeriod,
    subscriptionStatus: status as HouseholdForCheckout['subscriptionStatus'],
  };
}

function sessionStatus(status: string | null): SessionSummary['status'] {
  return status === 'open' || status === 'complete' || status === 'expired' ? status : null;
}

export function stripeCheckoutDeps(supabase: ServerSupabaseSettings, stripe: Stripe): CheckoutDeps {
  const db = createClient(supabase.url, supabase.secretKey, NO_SESSION);
  return {
    async household(householdId) {
      const { data, error } = await db
        .from('households')
        .select('id, plan, billing_period, subscription_status')
        .eq('id', householdId)
        .maybeSingle();
      if (error) throw new Error('household_read_failed');
      return toHousehold(data as Record<string, unknown> | null);
    },
    async householdOfUser(authUserId) {
      const { data, error } = await db
        .from('people')
        .select('household_id')
        .eq('auth_user_id', authUserId)
        .maybeSingle();
      if (error) throw new Error('person_read_failed');
      const id = (data as { household_id?: unknown } | null)?.household_id;
      return typeof id === 'string' ? id : null;
    },
    async price(priceId) {
      const price = await stripe.prices.retrieve(priceId);
      const interval: string | undefined = price.recurring?.interval;
      return {
        currency: price.currency,
        recurringInterval: interval === 'month' ? 'month' : interval === 'year' ? 'year' : null,
        active: price.active,
        unitAmount: typeof price.unit_amount === 'number' ? price.unit_amount : null,
        taxBehavior: price.tax_behavior ?? null,
      };
    },
    async createSession(input) {
      const session = await stripe.checkout.sessions.create(
        {
          mode: 'subscription',
          ui_mode: 'hosted_page',
          line_items: [{ price: input.priceId, quantity: 1 }],
          client_reference_id: input.householdId,
          metadata: { household_id: input.householdId },
          subscription_data: { metadata: { household_id: input.householdId } },
          ...(input.email ? { customer_email: input.email } : {}),
          automatic_tax: { enabled: true },
          success_url: input.successUrl,
          cancel_url: input.cancelUrl,
        },
        { idempotencyKey: input.idempotencyKey },
      );
      if (!session.url) throw new Error('no_session_url');
      return { id: session.id, url: session.url };
    },
    async expireSession(sessionId) {
      await stripe.checkout.sessions.expire(sessionId);
    },
    async session(sessionId) {
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      const householdId = session.client_reference_id;
      // The household must be the same in both places the session carries it.
      const consistent = householdId !== null && session.metadata?.household_id === householdId;
      return {
        id: session.id,
        status: sessionStatus(session.status),
        householdId: consistent ? householdId : null,
        email: session.customer_details?.email ?? session.customer_email ?? null,
      };
    },
  };
}

/** The deps and settings when payments are on (free test off and Stripe test settings present). */
export function checkoutSetup(): { deps: CheckoutDeps; settings: PaymentSettings } | null {
  const settings = paymentSettings();
  const supabase = serverSupabase();
  if (!settings || !supabase) return null;
  return { deps: stripeCheckoutDeps(supabase, stripeClient(settings)), settings };
}
