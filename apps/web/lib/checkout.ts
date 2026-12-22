import { PLAN_CURRENCY, PLANS, type BillingPeriod, type PlanId } from '@ohh/shared';
import { jsonResponse, readSmallJson } from './kid-sign-in';
import type { PaymentSettings } from './payments';

// STEW-87 S4.3 checkout (DIP-STEW-87 D-4 to D-6, B-1, B-3). Stripe-hosted Checkout in subscription
// mode, USD prices (the paywall's own numbers, Joseph Dec 21) with automatic tax. The price comes from the household's plan in the database, never
// from the request. Steward never sees card data (AC4). This file only creates and reads Checkout
// Sessions: the household's status is changed by the webhook alone (S4.4).

export interface HouseholdForCheckout {
  id: string;
  plan: PlanId;
  billingPeriod: BillingPeriod;
  subscriptionStatus: 'unpaid' | 'active' | 'lapsed' | 'cancelled';
}

export interface PriceCheck {
  currency: string;
  recurringInterval: 'month' | 'year' | null;
  active: boolean;
  /** The amount in cents; must equal the paywall's own price for the plan and period. */
  unitAmount: number | null;
  /** 'exclusive' = tax added on top, as the paywall says. */
  taxBehavior: string | null;
}

/** The paywall's own price in cents for a plan and period (packages/shared PLANS). */
export function expectedCents(plan: PlanId, period: BillingPeriod): number {
  return period === 'yearly' ? PLANS[plan].yearlyCents : PLANS[plan].monthlyCents;
}

export interface CreateSessionInput {
  householdId: string;
  priceId: string;
  email: string | null;
  successUrl: string;
  cancelUrl: string;
  idempotencyKey: string;
}

export interface SessionSummary {
  id: string;
  status: 'open' | 'complete' | 'expired' | null;
  householdId: string | null;
  email: string | null;
}

export interface CheckoutDeps {
  household(householdId: string): Promise<HouseholdForCheckout | null>;
  householdOfUser(authUserId: string): Promise<string | null>;
  price(priceId: string): Promise<PriceCheck | null>;
  createSession(input: CreateSessionInput): Promise<{ id: string; url: string }>;
  session(sessionId: string): Promise<SessionSummary | null>;
  /** Closes an open Checkout Session so it can no longer be paid. */
  expireSession(sessionId: string): Promise<void>;
}

export const PAID_PATH = '/register/paid';
export const CANCELLED_PATH = '/register?payment=cancelled';

const INTERVAL: Record<BillingPeriod, 'month' | 'year'> = { monthly: 'month', yearly: 'year' };

export type StartOutcome =
  | { ok: true; sessionId: string; url: string }
  | { ok: false; reason: 'no_household' | 'not_unpaid' | 'price_not_ready' | 'unavailable' };

/** A new Checkout Session for an unpaid household, at the price of its own plan and billing period. */
export async function startCheckout(
  deps: CheckoutDeps,
  settings: PaymentSettings,
  input: { householdId: string; email: string | null; origin: string; newKey?: () => string },
): Promise<StartOutcome> {
  const household = await deps.household(input.householdId);
  if (!household) return { ok: false, reason: 'no_household' };
  if (household.subscriptionStatus !== 'unpaid') return { ok: false, reason: 'not_unpaid' };

  const priceId = settings.prices[household.plan][household.billingPeriod];
  const price = await deps.price(priceId);
  // B-1 (Joseph, Dec 21: keep the USD numbers): USD, the paywall's exact amount, tax on top, recurring at
  // the household's own period, and active. Anything else is a setup mistake, so nobody is charged a
  // price the page didn't show.
  if (
    !price ||
    !price.active ||
    price.currency.toLowerCase() !== PLAN_CURRENCY.toLowerCase() ||
    price.unitAmount !== expectedCents(household.plan, household.billingPeriod) ||
    price.taxBehavior !== 'exclusive' ||
    price.recurringInterval !== INTERVAL[household.billingPeriod]
  ) {
    return { ok: false, reason: 'price_not_ready' };
  }

  const newKey = input.newKey ?? (() => crypto.randomUUID());
  const session = await deps.createSession({
    householdId: household.id,
    priceId,
    email: input.email,
    successUrl: `${input.origin}${PAID_PATH}?session_id={CHECKOUT_SESSION_ID}`,
    cancelUrl: `${input.origin}${CANCELLED_PATH}`,
    idempotencyKey: `checkout:${household.id}:${newKey()}`,
  });
  return { ok: true, sessionId: session.id, url: session.url };
}

/** The site's own origin from the request (Vercel gives the deployment's host). */
export function originOf(request: Request): string {
  return new URL(request.url).origin;
}

const SESSION_ID = /^cs_test_[A-Za-z0-9]{10,200}$/;
export const MAX_RETRY_BODY_BYTES = 1024;

/**
 * B-3: "Try again" after leaving the payment page. The browser sends back the Checkout Session id it
 * kept in the tab; the household is the one Stripe has on that session, and it must still be unpaid.
 */
export async function handleCheckoutRetry(
  request: Request,
  deps: CheckoutDeps | null,
  settings: PaymentSettings | null,
): Promise<Response> {
  if (deps === null || settings === null) return jsonResponse(404, { error: 'not_found' });
  const body = await readSmallJson(request, MAX_RETRY_BODY_BYTES);
  const sessionId =
    body.ok && typeof body.value === 'object' && body.value !== null
      ? (body.value as Record<string, unknown>).sessionId
      : undefined;
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) {
    return jsonResponse(400, { error: 'invalid_input' });
  }
  try {
    const old = await deps.session(sessionId);
    if (!old || !old.householdId) return jsonResponse(404, { error: 'not_found' });
    if (old.status === 'complete') return jsonResponse(409, { error: 'already_paid' });
    if (old.status === 'open') {
      // Close the old page first, so one household can't pay two open sessions and hold two
      // subscriptions (coordinator review, PR 143). If closing fails, it may have just been paid.
      try {
        await deps.expireSession(old.id);
      } catch {
        const now = await deps.session(old.id);
        if (now?.status === 'complete') return jsonResponse(409, { error: 'already_paid' });
        if (now?.status !== 'expired') return jsonResponse(503, { error: 'unavailable' });
      }
    }
    const outcome = await startCheckout(deps, settings, {
      householdId: old.householdId,
      email: old.email,
      origin: originOf(request),
    });
    if (outcome.ok) return jsonResponse(200, { status: 'pay', url: outcome.url, sessionId: outcome.sessionId });
    if (outcome.reason === 'not_unpaid') return jsonResponse(409, { error: 'already_paid' });
    if (outcome.reason === 'no_household') return jsonResponse(404, { error: 'not_found' });
    return jsonResponse(503, { error: 'unavailable' });
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }
}

export type PaidPageState = 'paid' | 'not_finished' | 'unavailable';

/** D-5: what the success page shows. It reads the session; it never changes the household. */
export async function paidPageState(
  deps: CheckoutDeps | null,
  sessionId: string | undefined,
): Promise<PaidPageState> {
  if (deps === null) return 'unavailable';
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) return 'not_finished';
  try {
    const session = await deps.session(sessionId);
    return session?.status === 'complete' ? 'paid' : 'not_finished';
  } catch {
    return 'unavailable';
  }
}
