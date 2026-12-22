import { describe, expect, it } from 'vitest';
import {
  CANCELLED_PATH,
  PAID_PATH,
  handleCheckoutRetry,
  paidPageState,
  startCheckout,
  type CheckoutDeps,
  type CreateSessionInput,
  type HouseholdForCheckout,
  type PriceCheck,
  type SessionSummary,
} from './checkout';
import { CHECKOUT_TEXT, retryCheckout } from './checkout-client';
import { paymentSettings, type PaymentSettings } from './payments';
import { handleRegister, RegisterLimiter, type RegisterDeps, type StartPayment } from './register';
import { payAnswer } from './register-form';

// STEW-87 S4.3 (DIP-STEW-87). Stripe and the database are faked; invented ids only. No real key:
// the "sk_test_" values below are made-up shapes that only pass the format check.

const HOUSEHOLD = '11111111-1111-4111-8111-111111111111';
const SESSION = 'cs_test_a1B2c3D4e5F6g7H8';
const NEW_SESSION = 'cs_test_z9Y8x7W6v5U4t3S2';
const STRIPE_URL = 'https://checkout.stripe.com/c/pay/cs_test_z9Y8x7W6v5U4t3S2';

const settings: PaymentSettings = {
  secretKey: 'sk_test_madeUpForTests000',
  prices: {
    family: { monthly: 'price_famMonthly01', yearly: 'price_famYearly001' },
    individual: { monthly: 'price_indMonthly01', yearly: 'price_indYearly001' },
  },
};

const unpaidFamilyYearly: HouseholdForCheckout = {
  id: HOUSEHOLD,
  plan: 'family',
  billingPeriod: 'yearly',
  subscriptionStatus: 'unpaid',
};

// Family yearly is $54.89 USD (499 x 11), tax on top (Joseph, Dec 21: keep the USD numbers).
const usdFamilyYear: PriceCheck = { currency: 'usd', recurringInterval: 'year', active: true, unitAmount: 5489, taxBehavior: 'exclusive' };

function fakeDeps(
  options: {
    household?: HouseholdForCheckout | null;
    price?: PriceCheck | null;
    session?: SessionSummary | null;
    householdOfUser?: string | null;
  } = {},
) {
  const created: CreateSessionInput[] = [];
  const prices: string[] = [];
  const steps: string[] = [];
  const deps: CheckoutDeps = {
    household: async (id) => {
      const h = options.household === undefined ? unpaidFamilyYearly : options.household;
      return h && h.id === id ? h : null;
    },
    householdOfUser: async () => (options.householdOfUser === undefined ? HOUSEHOLD : options.householdOfUser),
    price: async (id) => {
      prices.push(id);
      return options.price === undefined ? usdFamilyYear : options.price;
    },
    createSession: async (input) => {
      steps.push('create');
      created.push(input);
      return { id: NEW_SESSION, url: STRIPE_URL };
    },
    session: async () =>
      options.session === undefined
        ? { id: SESSION, status: 'open', householdId: HOUSEHOLD, email: 'rowan@example.com' }
        : options.session,
    expireSession: async (id) => {
      steps.push(`expire:${id}`);
    },
  };
  return { deps, created, prices, steps };
}

const ORIGIN = 'https://ohh-steward-git-stories-stripe.example.invalid';

describe('payment settings (D-2, D-3)', () => {
  const env = {
    STRIPE_SECRET_KEY: 'sk_test_madeUpForTests000',
    STRIPE_PRICE_FAMILY_MONTHLY: 'price_famMonthly01',
    STRIPE_PRICE_FAMILY_YEARLY: 'price_famYearly001',
    STRIPE_PRICE_INDIVIDUAL_MONTHLY: 'price_indMonthly01',
    STRIPE_PRICE_INDIVIDUAL_YEARLY: 'price_indYearly001',
  };

  it('are off while the free test is on, whatever is set', () => {
    expect(paymentSettings(env, true)).toBeNull();
  });

  it('are on with the free test off and every test-mode value present', () => {
    expect(paymentSettings(env, false)).toEqual(settings);
  });

  it('refuse a live key, so live mode cannot run by mistake', () => {
    expect(paymentSettings({ ...env, STRIPE_SECRET_KEY: 'sk_live_madeUpForTests000' }, false)).toBeNull();
    expect(paymentSettings({ ...env, STRIPE_SECRET_KEY: 'rk_live_madeUpForTests000' }, false)).toBeNull();
  });

  it('are off when any price id is missing or malformed', () => {
    expect(paymentSettings({ ...env, STRIPE_PRICE_INDIVIDUAL_YEARLY: undefined }, false)).toBeNull();
    expect(paymentSettings({ ...env, STRIPE_PRICE_FAMILY_MONTHLY: 'prod_notAPrice001' }, false)).toBeNull();
  });
});

describe('starting checkout (D-4, B-1)', () => {
  it('uses the price of the household plan and period from the database, USD with the household in the session', async () => {
    const { deps, created, prices } = fakeDeps();
    const outcome = await startCheckout(deps, settings, {
      householdId: HOUSEHOLD,
      email: 'rowan@example.com',
      origin: ORIGIN,
      newKey: () => 'attempt-1',
    });
    expect(outcome).toEqual({ ok: true, sessionId: NEW_SESSION, url: STRIPE_URL });
    expect(prices).toEqual(['price_famYearly001']);
    expect(created).toEqual([
      {
        householdId: HOUSEHOLD,
        priceId: 'price_famYearly001',
        email: 'rowan@example.com',
        successUrl: `${ORIGIN}${PAID_PATH}?session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${ORIGIN}${CANCELLED_PATH}`,
        idempotencyKey: `checkout:${HOUSEHOLD}:attempt-1`,
      },
    ]);
  });

  it('picks each plan and period price', async () => {
    for (const [plan, period, interval, id, cents] of [
      ['family', 'monthly', 'month', 'price_famMonthly01', 499],
      ['individual', 'monthly', 'month', 'price_indMonthly01', 199],
      ['individual', 'yearly', 'year', 'price_indYearly001', 2189],
    ] as const) {
      const { deps, created } = fakeDeps({
        household: { ...unpaidFamilyYearly, plan, billingPeriod: period },
        price: { currency: 'usd', recurringInterval: interval, active: true, unitAmount: cents, taxBehavior: 'exclusive' },
      });
      await startCheckout(deps, settings, { householdId: HOUSEHOLD, email: null, origin: ORIGIN });
      expect(created[0]?.priceId).toBe(id);
    }
  });

  it('refuses a price that is not USD, not the paywall amount, not tax on top, not recurring at the plan period, or not active', async () => {
    for (const price of [
      { ...usdFamilyYear, currency: 'cad' },
      { ...usdFamilyYear, unitAmount: 5490 },
      { ...usdFamilyYear, unitAmount: null },
      { ...usdFamilyYear, taxBehavior: 'inclusive' },
      { ...usdFamilyYear, taxBehavior: 'unspecified' },
      { ...usdFamilyYear, recurringInterval: 'month' },
      { ...usdFamilyYear, recurringInterval: null },
      { ...usdFamilyYear, active: false },
      null,
    ] as (PriceCheck | null)[]) {
      const { deps, created } = fakeDeps({ price });
      const outcome = await startCheckout(deps, settings, { householdId: HOUSEHOLD, email: null, origin: ORIGIN });
      expect(outcome).toEqual({ ok: false, reason: 'price_not_ready' });
      expect(created).toEqual([]);
    }
  });

  it('makes no session for a household that is already paid, lapsed, cancelled or missing', async () => {
    for (const status of ['active', 'lapsed', 'cancelled'] as const) {
      const { deps, created } = fakeDeps({ household: { ...unpaidFamilyYearly, subscriptionStatus: status } });
      expect(await startCheckout(deps, settings, { householdId: HOUSEHOLD, email: null, origin: ORIGIN })).toEqual({
        ok: false,
        reason: 'not_unpaid',
      });
      expect(created).toEqual([]);
    }
    const { deps } = fakeDeps({ household: null });
    expect(await startCheckout(deps, settings, { householdId: HOUSEHOLD, email: null, origin: ORIGIN })).toEqual({
      ok: false,
      reason: 'no_household',
    });
  });
});

const retryRequest = (body: unknown) =>
  new Request(`${ORIGIN}/api/checkout/retry`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

describe('try again after leaving the payment page (B-3, AC3)', () => {
  it('makes a new session for the household Stripe has on the old one', async () => {
    const { deps, created } = fakeDeps();
    const response = await handleCheckoutRetry(retryRequest({ sessionId: SESSION }), deps, settings);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'pay', url: STRIPE_URL, sessionId: NEW_SESSION });
    expect(created[0]?.householdId).toBe(HOUSEHOLD);
    expect(created[0]?.email).toBe('rowan@example.com');
  });

  it('closes the old page before making the new one, so two sessions are never open at once', async () => {
    const { deps, steps } = fakeDeps();
    expect((await handleCheckoutRetry(retryRequest({ sessionId: SESSION }), deps, settings)).status).toBe(200);
    expect(steps).toEqual([`expire:${SESSION}`, 'create']);
  });

  it('does not close an already expired page, and still makes a new one', async () => {
    const { deps, steps } = fakeDeps({ session: { id: SESSION, status: 'expired', householdId: HOUSEHOLD, email: null } });
    expect((await handleCheckoutRetry(retryRequest({ sessionId: SESSION }), deps, settings)).status).toBe(200);
    expect(steps).toEqual(['create']);
  });

  it('makes no new page when the old one can\u2019t be closed, or was paid meanwhile', async () => {
    const stillOpen = fakeDeps();
    stillOpen.deps.expireSession = async () => {
      throw new Error('stripe down');
    };
    expect((await handleCheckoutRetry(retryRequest({ sessionId: SESSION }), stillOpen.deps, settings)).status).toBe(503);
    expect(stillOpen.created).toEqual([]);

    const paidMeanwhile = fakeDeps();
    let reads = 0;
    paidMeanwhile.deps.session = async () => {
      reads += 1;
      return { id: SESSION, status: reads === 1 ? 'open' : 'complete', householdId: HOUSEHOLD, email: null };
    };
    paidMeanwhile.deps.expireSession = async () => {
      throw new Error('session is not open');
    };
    expect((await handleCheckoutRetry(retryRequest({ sessionId: SESSION }), paidMeanwhile.deps, settings)).status).toBe(409);
    expect(paidMeanwhile.created).toEqual([]);
  });

  it('is not there while payments are off', async () => {
    const { deps } = fakeDeps();
    expect((await handleCheckoutRetry(retryRequest({ sessionId: SESSION }), null, null)).status).toBe(404);
    expect((await handleCheckoutRetry(retryRequest({ sessionId: SESSION }), deps, null)).status).toBe(404);
  });

  it('refuses a malformed id, a live id, or a session that is not ours', async () => {
    const { deps, created } = fakeDeps({ session: { id: SESSION, status: 'open', householdId: null, email: null } });
    for (const body of [{}, { sessionId: 'cs_live_a1B2c3D4e5F6g7H8' }, { sessionId: 42 }, 'nope']) {
      expect((await handleCheckoutRetry(retryRequest(body), deps, settings)).status).toBe(400);
    }
    expect((await handleCheckoutRetry(retryRequest({ sessionId: SESSION }), deps, settings)).status).toBe(404);
    expect(created).toEqual([]);
  });

  it('does not start a second payment once paid', async () => {
    const paidSession = fakeDeps({ session: { id: SESSION, status: 'complete', householdId: HOUSEHOLD, email: null } });
    const response = await handleCheckoutRetry(retryRequest({ sessionId: SESSION }), paidSession.deps, settings);
    expect(response.status).toBe(409);
    expect(paidSession.created).toEqual([]);
    const activeHousehold = fakeDeps({ household: { ...unpaidFamilyYearly, subscriptionStatus: 'active' } });
    expect((await handleCheckoutRetry(retryRequest({ sessionId: SESSION }), activeHousehold.deps, settings)).status).toBe(409);
    expect(activeHousehold.created).toEqual([]);
  });

  it('says unavailable when Stripe fails, and changes nothing', async () => {
    const { deps } = fakeDeps();
    deps.session = async () => {
      throw new Error('stripe down');
    };
    expect((await handleCheckoutRetry(retryRequest({ sessionId: SESSION }), deps, settings)).status).toBe(503);
  });
});

describe('the success page state (D-5, AC2, AC3)', () => {
  it('is paid only for a complete session', async () => {
    expect(await paidPageState(fakeDeps({ session: { id: SESSION, status: 'complete', householdId: HOUSEHOLD, email: null } }).deps, SESSION)).toBe('paid');
    expect(await paidPageState(fakeDeps().deps, SESSION)).toBe('not_finished');
    expect(await paidPageState(fakeDeps().deps, undefined)).toBe('not_finished');
    expect(await paidPageState(fakeDeps().deps, 'cs_live_a1B2c3D4e5F6g7H8')).toBe('not_finished');
    expect(await paidPageState(null, SESSION)).toBe('unavailable');
  });

  it('only reads: the fakes have no way to change the household', async () => {
    const { deps, created } = fakeDeps({ session: { id: SESSION, status: 'complete', householdId: HOUSEHOLD, email: null } });
    await paidPageState(deps, SESSION);
    expect(created).toEqual([]);
    expect(Object.keys(deps).sort()).toEqual([
      'createSession',
      'expireSession',
      'household',
      'householdOfUser',
      'price',
      'session',
    ]);
  });
});

describe('the browser follows only Stripe Checkout (D-4)', () => {
  it('accepts a checkout.stripe.com address with a test session id', () => {
    expect(payAnswer(200, { status: 'pay', url: STRIPE_URL, sessionId: NEW_SESSION })).toEqual({
      kind: 'pay',
      url: STRIPE_URL,
      sessionId: NEW_SESSION,
    });
  });

  it('refuses any other address or a malformed session id', () => {
    for (const body of [
      { status: 'pay', url: 'https://evil.example.invalid/pay', sessionId: NEW_SESSION },
      { status: 'pay', url: 'http://checkout.stripe.com/c/pay/x', sessionId: NEW_SESSION },
      { status: 'pay', url: 'https://checkout.stripe.com.evil.example/x', sessionId: NEW_SESSION },
      { status: 'pay', url: 'javascript:alert(1)', sessionId: NEW_SESSION },
      { status: 'pay', url: STRIPE_URL, sessionId: 'cs_live_a1B2c3D4e5F6g7H8' },
      { status: 'check_email', url: STRIPE_URL, sessionId: NEW_SESSION },
    ]) {
      expect(payAnswer(200, body)).toBeNull();
    }
    expect(payAnswer(201, { status: 'pay', url: STRIPE_URL, sessionId: NEW_SESSION })).toBeNull();
  });

  it('try again in the browser: no kept id, already paid, and success', async () => {
    expect(await retryCheckout(null, async () => new Response('{}'))).toEqual({ kind: 'message', message: CHECKOUT_TEXT.noSession });
    expect(
      await retryCheckout(SESSION, async () => Response.json({ error: 'already_paid' }, { status: 409 })),
    ).toEqual({ kind: 'message', message: CHECKOUT_TEXT.alreadyPaid });
    expect(
      await retryCheckout(SESSION, async () => Response.json({ status: 'pay', url: STRIPE_URL, sessionId: NEW_SESSION })),
    ).toEqual({ kind: 'pay', url: STRIPE_URL, sessionId: NEW_SESSION });
    expect(
      await retryCheckout(SESSION, async () => {
        throw new Error('offline');
      }),
    ).toEqual({ kind: 'message', message: CHECKOUT_TEXT.retryFailed });
  });
});

describe('registration goes on to checkout only when payments are on (D-4)', () => {
  const USER = '33333333-3333-4333-8333-333333333333';
  const good = {
    firstName: 'Rowan',
    lastName: 'Fernwood',
    email: 'rowan@example.com',
    password: 'Correct horse 9',
    plan: 'family',
    period: 'yearly',
    timeZone: 'America/Vancouver',
    ageConfirmed: true,
  };
  const post = () =>
    new Request('https://example.invalid/api/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '203.0.113.9' },
      body: JSON.stringify(good),
    });
  const deps = (household: 'created' | 'already_registered'): RegisterDeps => ({
    signUp: async () => ({ ok: true, user: { id: USER, createdAt: new Date().toISOString(), identityCount: 1 } }),
    createHousehold: async () => household,
    deleteUser: async () => {},
  });

  it('keeps today\u2019s answer when payments are off', async () => {
    const response = await handleRegister(post(), deps('created'), { limiter: new RegisterLimiter(), checkout: null });
    expect(await response.json()).toEqual({ status: 'check_email' });
  });

  it('sends a new household to Stripe, for the user just made', async () => {
    const seen: [string, string][] = [];
    const checkout: StartPayment = async (userId, email) => {
      seen.push([userId, email]);
      return { ok: true, url: STRIPE_URL, sessionId: NEW_SESSION };
    };
    const response = await handleRegister(post(), deps('created'), { limiter: new RegisterLimiter(), checkout });
    expect(await response.json()).toEqual({ status: 'pay', url: STRIPE_URL, sessionId: NEW_SESSION });
    expect(seen).toEqual([[USER, 'rowan@example.com']]);
  });

  it('starts no checkout for an address that already has a household (nothing revealed)', async () => {
    let called = false;
    const checkout: StartPayment = async () => {
      called = true;
      return { ok: true, url: STRIPE_URL, sessionId: NEW_SESSION };
    };
    const response = await handleRegister(post(), deps('already_registered'), { limiter: new RegisterLimiter(), checkout });
    expect(await response.json()).toEqual({ status: 'check_email' });
    expect(called).toBe(false);
  });

  it('keeps the household and says so when the payment page could not open', async () => {
    const failing: StartPayment = async () => {
      throw new Error('stripe down');
    };
    const response = await handleRegister(post(), deps('created'), { limiter: new RegisterLimiter(), checkout: failing });
    expect(await response.json()).toEqual({ status: 'check_email', payment: 'not_started' });
  });
});
