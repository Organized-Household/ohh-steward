import Stripe from 'stripe';
import type { BillingPeriod, PlanId } from '@ohh/shared';
import { FREE_TEST } from '../app/home-content';

// STEW-87 (DIP-STEW-87 D-2, D-3): the Stripe settings, read at request time from the server
// environment (set by the owner in Vercel). Test mode only: a key that isn't sk_test_ turns payments
// off, so live mode can't run by mistake. Any missing or malformed value also turns payments off.

export interface PaymentSettings {
  secretKey: string;
  prices: Record<PlanId, Record<BillingPeriod, string>>;
}

const TEST_KEY = /^sk_test_[A-Za-z0-9]{10,}$/;
const PRICE_ID = /^price_[A-Za-z0-9]{8,}$/;

type Env = Record<string, string | undefined>;

/** The settings, or null when the free test is on or any Stripe setting is missing or not test mode. */
export function paymentSettings(env: Env = process.env, freeTest: boolean = FREE_TEST): PaymentSettings | null {
  if (freeTest) return null;
  const secretKey = env.STRIPE_SECRET_KEY;
  if (!secretKey || !TEST_KEY.test(secretKey)) return null;
  const ids = {
    family: { monthly: env.STRIPE_PRICE_FAMILY_MONTHLY, yearly: env.STRIPE_PRICE_FAMILY_YEARLY },
    individual: { monthly: env.STRIPE_PRICE_INDIVIDUAL_MONTHLY, yearly: env.STRIPE_PRICE_INDIVIDUAL_YEARLY },
  };
  for (const plan of Object.values(ids)) {
    for (const id of Object.values(plan)) if (!id || !PRICE_ID.test(id)) return null;
  }
  return { secretKey, prices: ids as PaymentSettings['prices'] };
}

/** The Stripe API version this code was written and tested against (stripe-node 23.4.0). */
export const STRIPE_API_VERSION = '2026-12-16.endive';

export function stripeClient(settings: PaymentSettings): Stripe {
  return new Stripe(settings.secretKey, {
    apiVersion: STRIPE_API_VERSION as Stripe.LatestApiVersion,
    maxNetworkRetries: 2,
    telemetry: false,
  });
}
