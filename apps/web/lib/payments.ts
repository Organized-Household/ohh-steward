import Stripe from 'stripe';
import type { BillingPeriod, PlanId } from '@ohh/shared';
import { FREE_TEST } from '../app/home-content';

// STEW-87 (DIP-STEW-87 D-2, D-3): the Stripe settings, read at request time from the server
// environment (set by the owner in Vercel). Test mode only: a key that isn't sk_test_ turns payments
// off, so live mode can't run by mistake. Any missing or malformed value also turns payments off.
// Spaces and line breaks around a value (easy to paste into Vercel by accident) are ignored.

export interface PaymentSettings {
  secretKey: string;
  prices: Record<PlanId, Record<BillingPeriod, string>>;
}

const TEST_KEY = /^sk_test_[A-Za-z0-9]{10,}$/;
const PRICE_ID = /^price_[A-Za-z0-9]{8,}$/;

type Env = Record<string, string | undefined>;

/** The setting with spaces and line breaks around it removed; undefined when empty. */
function setting(env: Env, name: string): string | undefined {
  const value = env[name]?.trim();
  return value ? value : undefined;
}

/** The settings, or null when the free test is on or any Stripe setting is missing or not test mode. */
export function paymentSettings(env: Env = process.env, freeTest: boolean = FREE_TEST): PaymentSettings | null {
  if (freeTest) return null;
  const secretKey = setting(env, 'STRIPE_SECRET_KEY');
  if (!secretKey || !TEST_KEY.test(secretKey)) return null;
  const ids = {
    family: { monthly: setting(env, 'STRIPE_PRICE_FAMILY_MONTHLY'), yearly: setting(env, 'STRIPE_PRICE_FAMILY_YEARLY') },
    individual: {
      monthly: setting(env, 'STRIPE_PRICE_INDIVIDUAL_MONTHLY'),
      yearly: setting(env, 'STRIPE_PRICE_INDIVIDUAL_YEARLY'),
    },
  };
  for (const plan of Object.values(ids)) {
    for (const id of Object.values(plan)) if (!id || !PRICE_ID.test(id)) return null;
  }
  return { secretKey, prices: ids as PaymentSettings['prices'] };
}

/** True while Stripe runs in test mode (payments on with an sk_test_ key): the test-card banner shows. */
export function stripeTestMode(env: Env = process.env, freeTest: boolean = FREE_TEST): boolean {
  return paymentSettings(env, freeTest) !== null;
}

/**
 * Why payments are off, for one server log line on a preview (never a value): each setting that is
 * missing or malformed, by name. Empty when paymentSettings() would return settings.
 */
export function paymentProblems(env: Env = process.env, freeTest: boolean = FREE_TEST): string[] {
  if (freeTest) return ['NEXT_PUBLIC_FREE_TEST is not "off"'];
  const problems: string[] = [];
  const key = setting(env, 'STRIPE_SECRET_KEY');
  if (!key) problems.push('STRIPE_SECRET_KEY missing');
  else if (!TEST_KEY.test(key)) problems.push(`STRIPE_SECRET_KEY is not a secret test key (${keyKind(key)})`);
  for (const name of PRICE_SETTINGS) {
    const id = setting(env, name);
    if (!id) problems.push(`${name} missing`);
    else if (!PRICE_ID.test(id)) problems.push(`${name} is not a price id`);
  }
  return problems;
}

const PRICE_SETTINGS = [
  'STRIPE_PRICE_FAMILY_MONTHLY',
  'STRIPE_PRICE_FAMILY_YEARLY',
  'STRIPE_PRICE_INDIVIDUAL_MONTHLY',
  'STRIPE_PRICE_INDIVIDUAL_YEARLY',
] as const;

/** What kind of key it looks like, from its prefix only; never any part of the key itself. */
function keyKind(key: string): string {
  if (key.startsWith('pk_')) return 'looks like a publishable key';
  if (key.startsWith('rk_')) return 'looks like a restricted key';
  if (key.startsWith('sk_live_')) return 'looks like a live key';
  return 'unrecognised format';
}

/**
 * The one log line for /api/register when payments are off on a preview with the free test off;
 * null anywhere else (production, dev with the free test on), so normal sign-ups log nothing.
 */
export function paymentsOffLine(
  supabaseReady: boolean,
  env: Env = process.env,
  freeTest: boolean = FREE_TEST,
): string | null {
  if (env.VERCEL_ENV !== 'preview' || freeTest) return null;
  const problems = paymentProblems(env, freeTest);
  if (!supabaseReady) problems.push('SUPABASE_SECRET_KEY missing or malformed');
  return problems.length ? `[register] payments are off on this preview: ${problems.join('; ')}` : null;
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
