import Stripe from 'stripe';
import { describe, expect, it, vi } from 'vitest';
import {
  handleStripeWebhook,
  MAX_BODY_BYTES,
  subjectOf,
  type ApplyInput,
  type SubscriptionNow,
  type VerifiedEvent,
  type WebhookDeps,
} from './stripe-webhook';
import { periodEndOf, priceOf, stripeWebhookDeps, webhookSecret } from './stripe-webhook-stripe';

// STEW-88 (DIP-STEW-88 D-4). Stripe is mocked; made-up ids only.
const HOUSEHOLD = '0b6b2a52-3d1e-4c7a-9f0e-2b1c3d4e5f60';
const SUB = 'sub_TestSub000001';
const SECRET = 'whsec_TestSecretForUnitTests0001';
const PRICES = {
  family: { monthly: 'price_FamMonth', yearly: 'price_FamYear' },
  individual: { monthly: 'price_IndMonth', yearly: 'price_IndYear' },
};

function fakeDeps(over: Partial<WebhookDeps> & { event?: VerifiedEvent | null; now?: Partial<SubscriptionNow> } = {}) {
  const applied: ApplyInput[] = [];
  const logs: string[] = [];
  const deps: WebhookDeps = {
    verify: over.verify ?? (() => (over.event === undefined ? event('customer.subscription.updated', { id: SUB }) : over.event)),
    subscription:
      over.subscription ??
      (async (id) => ({
        id,
        status: 'active',
        customerId: 'cus_TestCustomer1',
        householdId: HOUSEHOLD,
        periodEnd: new Date('2027-01-21T00:00:00Z'),
        price: { plan: 'family' as const, period: 'yearly' as const },
        ...over.now,
      })),
    apply:
      over.apply ??
      (async (input) => {
        applied.push(input);
        return 'updated';
      }),
    log: (line) => logs.push(line),
  };
  return { deps, applied, logs };
}

function event(type: string, object: Record<string, unknown>, id = 'evt_TestEvent0001', livemode = false): VerifiedEvent {
  return { id, type, livemode, object };
}

function post(body = '{}', headers: Record<string, string> = { 'stripe-signature': 't=1,v1=abc' }) {
  return new Request('https://example.test/api/stripe/webhook', { method: 'POST', body, headers });
}

describe('handleStripeWebhook', () => {
  it('answers 404 while payments are off', async () => {
    expect((await handleStripeWebhook(post(), null)).status).toBe(404);
  });

  it('rejects a missing signature with 400 and touches nothing (AC3)', async () => {
    const { deps, applied } = fakeDeps();
    const verify = vi.spyOn(deps, 'verify');
    const res = await handleStripeWebhook(post('{}', {}), deps);
    expect(res.status).toBe(400);
    expect(verify).not.toHaveBeenCalled();
    expect(applied).toEqual([]);
  });

  it('rejects a bad signature with 400 and touches nothing (AC3)', async () => {
    const { deps, applied } = fakeDeps({ event: null });
    const subscription = vi.spyOn(deps, 'subscription');
    const res = await handleStripeWebhook(post(), deps);
    expect(res.status).toBe(400);
    expect(subscription).not.toHaveBeenCalled();
    expect(applied).toEqual([]);
  });

  it('refuses a body over the limit', async () => {
    const { deps } = fakeDeps();
    const res = await handleStripeWebhook(post('x'.repeat(MAX_BODY_BYTES + 1)), deps);
    expect(res.status).toBe(413);
  });

  it('ignores events it doesn\'t handle with 200', async () => {
    const { deps, applied } = fakeDeps({ event: event('customer.created', { id: 'cus_TestCustomer1' }) });
    const res = await handleStripeWebhook(post(), deps);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, outcome: 'ignored' });
    expect(applied).toEqual([]);
  });

  it('ignores a live-mode event', async () => {
    const { deps, applied } = fakeDeps({ event: event('customer.subscription.updated', { id: SUB }, 'evt_TestEvent0001', true) });
    expect((await (await handleStripeWebhook(post(), deps)).json()).outcome).toBe('ignored');
    expect(applied).toEqual([]);
  });

  it('applies what Stripe says now, not what the event says', async () => {
    const { deps, applied } = fakeDeps({
      event: event('customer.subscription.updated', { id: SUB, status: 'active' }),
      now: { status: 'past_due' },
    });
    const res = await handleStripeWebhook(post(), deps);
    expect(res.status).toBe(200);
    expect(applied).toEqual([
      {
        eventId: 'evt_TestEvent0001',
        eventType: 'customer.subscription.updated',
        householdId: HOUSEHOLD,
        subscriptionId: SUB,
        customerId: 'cus_TestCustomer1',
        stripeStatus: 'past_due',
        periodEnd: new Date('2027-01-21T00:00:00Z'),
        plan: 'family',
        billingPeriod: 'yearly',
      },
    ]);
  });

  it('writes the current truth when events arrive out of order', async () => {
    const { deps, applied } = fakeDeps({ now: { status: 'canceled' } });
    deps.verify = vi
      .fn()
      .mockReturnValueOnce(event('customer.subscription.deleted', { id: SUB, status: 'canceled' }, 'evt_TestEvent0002'))
      .mockReturnValueOnce(event('customer.subscription.updated', { id: SUB, status: 'active' }, 'evt_TestEvent0001'));
    await handleStripeWebhook(post(), deps);
    await handleStripeWebhook(post(), deps);
    expect(applied.map((a) => a.stripeStatus)).toEqual(['canceled', 'canceled']);
  });

  it.each([
    ['checkout.session.completed', { mode: 'subscription', subscription: SUB, client_reference_id: HOUSEHOLD, metadata: { household_id: HOUSEHOLD } }],
    ['customer.subscription.created', { id: SUB }],
    ['customer.subscription.updated', { id: SUB }],
    ['customer.subscription.deleted', { id: SUB }],
    ['invoice.paid', { parent: { type: 'subscription_details', subscription_details: { subscription: SUB } } }],
    ['invoice.payment_failed', { parent: { type: 'subscription_details', subscription_details: { subscription: { id: SUB } } } }],
  ])('%s re-reads the subscription', async (type, object) => {
    const { deps, applied } = fakeDeps({ event: event(type, object) });
    const subscription = vi.spyOn(deps, 'subscription');
    expect((await handleStripeWebhook(post(), deps)).status).toBe(200);
    expect(subscription).toHaveBeenCalledWith(SUB);
    expect(applied).toHaveLength(1);
  });

  it('falls back to the checkout session\'s household when the subscription has none', async () => {
    const { deps, applied } = fakeDeps({
      event: event('checkout.session.completed', {
        mode: 'subscription',
        subscription: SUB,
        client_reference_id: HOUSEHOLD,
        metadata: { household_id: HOUSEHOLD },
      }),
      now: { householdId: null },
    });
    await handleStripeWebhook(post(), deps);
    expect(applied[0]?.householdId).toBe(HOUSEHOLD);
  });

  it("passes the price's plan and period, or nulls for a price we don't sell (STEW-202 D-1)", async () => {
    const known = fakeDeps();
    await handleStripeWebhook(post(), known.deps);
    expect([known.applied[0]?.plan, known.applied[0]?.billingPeriod]).toEqual(['family', 'yearly']);
    const unknown = fakeDeps({ now: { price: null } });
    await handleStripeWebhook(post(), unknown.deps);
    expect([unknown.applied[0]?.plan, unknown.applied[0]?.billingPeriod]).toEqual([null, null]);
  });

  it('answers 500 so Stripe retries when Stripe fails', async () => {
    const { deps, applied } = fakeDeps({
      subscription: async () => {
        throw new Error('stripe down');
      },
    });
    expect((await handleStripeWebhook(post(), deps)).status).toBe(500);
    expect(applied).toEqual([]);
  });

  it('answers 500 so Stripe retries when the database fails', async () => {
    const { deps } = fakeDeps({
      apply: async () => {
        throw new Error('db down');
      },
    });
    expect((await handleStripeWebhook(post(), deps)).status).toBe(500);
  });

  it('logs a second subscription with Stripe ids only', async () => {
    const { deps, logs } = fakeDeps({
      apply: async () => 'second_subscription',
      now: { customerId: 'cus_TestCustomer1' },
    });
    const res = await handleStripeWebhook(post(), deps);
    expect(await res.json()).toEqual({ received: true, outcome: 'second_subscription' });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain(SUB);
    expect(logs[0]).not.toMatch(/@|cus_/);
  });
});

describe('subjectOf', () => {
  it('ignores a checkout that isn\'t a subscription', () => {
    expect(subjectOf(event('checkout.session.completed', { mode: 'payment', subscription: null }))).toEqual({
      subscriptionId: null,
      sessionHousehold: null,
    });
  });

  it('trusts the session\'s household only when both places agree', () => {
    const other = '11111111-2222-4333-8444-555555555555';
    const subject = subjectOf(
      event('checkout.session.completed', {
        mode: 'subscription',
        subscription: SUB,
        client_reference_id: HOUSEHOLD,
        metadata: { household_id: other },
      }),
    );
    expect(subject.sessionHousehold).toBeNull();
  });
});

describe('priceOf (STEW-202 D-1)', () => {
  const sub = (priceId: unknown) => ({ items: { data: priceId === undefined ? [] : [{ price: { id: priceId } }] } }) as unknown as Stripe.Subscription;
  it('maps each of the four price ids to its plan and period', () => {
    expect(priceOf(sub('price_FamMonth'), PRICES)).toEqual({ plan: 'family', period: 'monthly' });
    expect(priceOf(sub('price_FamYear'), PRICES)).toEqual({ plan: 'family', period: 'yearly' });
    expect(priceOf(sub('price_IndMonth'), PRICES)).toEqual({ plan: 'individual', period: 'monthly' });
    expect(priceOf(sub('price_IndYear'), PRICES)).toEqual({ plan: 'individual', period: 'yearly' });
  });
  it('is null for an unknown price or no item', () => {
    expect(priceOf(sub('price_Other'), PRICES)).toBeNull();
    expect(priceOf(sub(undefined), PRICES)).toBeNull();
    expect(priceOf(sub(42), PRICES)).toBeNull();
  });
});

describe('real signature check', () => {
  const stripe = new Stripe('sk_test_UnitTestKeyNotReal000', { telemetry: false });
  const deps = stripeWebhookDeps(
    { url: 'https://example.supabase.co', publishableKey: 'sb_publishable_x', secretKey: 'sb_secret_unittest00' },
    stripe,
    SECRET,
    PRICES,
  );
  const payload = JSON.stringify({
    id: 'evt_TestEvent0001',
    object: 'event',
    type: 'customer.subscription.updated',
    livemode: false,
    data: { object: { id: SUB, object: 'subscription' } },
  });

  it('accepts a body signed with the secret', () => {
    const header = stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
    expect(deps.verify(payload, header)?.id).toBe('evt_TestEvent0001');
  });

  it('refuses a body signed with another secret or changed after signing', () => {
    const wrong = stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_SomeOtherSecret000000' });
    expect(deps.verify(payload, wrong)).toBeNull();
    const header = stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
    expect(deps.verify(payload.replace('updated', 'deleted'), header)).toBeNull();
  });
});

describe('settings', () => {
  it('needs a whsec_ secret', () => {
    expect(webhookSecret({ STRIPE_WEBHOOK_SECRET: SECRET })).toBe(SECRET);
    expect(webhookSecret({ STRIPE_WEBHOOK_SECRET: 'sk_test_nope' })).toBeNull();
    expect(webhookSecret({})).toBeNull();
  });

  it('takes the latest period end over the items', () => {
    const subscription = {
      items: { data: [{ current_period_end: 1800000000 }, { current_period_end: 1800000500 }] },
    } as unknown as Stripe.Subscription;
    expect(periodEndOf(subscription)?.getTime()).toBe(1800000500 * 1000);
  });
});
