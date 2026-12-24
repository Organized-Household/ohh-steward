import { describe, expect, it } from 'vitest';
import { paymentProblems, paymentSettings, paymentsOffLine, stripeTestMode } from './payments';

// Why payments are off on the stories/stripe preview, by setting name only (never a value).
const KEY = 'sk_test_' + 'A1b2C3d4E5f6G7h8I9j0';
const good = {
  VERCEL_ENV: 'preview',
  STRIPE_SECRET_KEY: KEY,
  STRIPE_PRICE_FAMILY_MONTHLY: 'price_1UpJcGDxyi6ez7ZB',
  STRIPE_PRICE_FAMILY_YEARLY: 'price_1UpJeTDxyi6ez7ZB',
  STRIPE_PRICE_INDIVIDUAL_MONTHLY: 'price_1UpJfLDxyi6ez7ZB',
  STRIPE_PRICE_INDIVIDUAL_YEARLY: 'price_1UpJgGDxyi6ez7ZB',
};

describe('paymentsOffLine', () => {
  it('says nothing when everything is set', () => {
    expect(paymentsOffLine(true, good, false)).toBeNull();
  });

  it('says nothing in production or while the free test is on', () => {
    expect(paymentsOffLine(true, { ...good, VERCEL_ENV: 'production', STRIPE_SECRET_KEY: '' }, false)).toBeNull();
    expect(paymentsOffLine(true, { VERCEL_ENV: 'preview' }, true)).toBeNull();
  });

  it('names each missing or malformed setting and never prints a value', () => {
    const publishable = 'pk_test_' + 'Z9y8X7w6V5u4T3s2R1q0';
    const line = paymentsOffLine(false, { ...good, STRIPE_SECRET_KEY: publishable, STRIPE_PRICE_FAMILY_YEARLY: undefined, STRIPE_PRICE_INDIVIDUAL_MONTHLY: 'prod_123' }, false);
    expect(line).toBe(
      '[register] payments are off on this preview: STRIPE_SECRET_KEY is not a secret test key (looks like a publishable key); STRIPE_PRICE_FAMILY_YEARLY missing; STRIPE_PRICE_INDIVIDUAL_MONTHLY is not a price id; SUPABASE_SECRET_KEY missing or malformed',
    );
    expect(line).not.toContain(publishable);
    expect(line).not.toContain('prod_123');
  });
});

describe('paymentProblems', () => {
  it('tells apart a restricted key, a live key and a missing key', () => {
    expect(paymentProblems({ ...good, STRIPE_SECRET_KEY: 'rk_test_' + 'abcdefghij12' }, false)[0]).toContain('restricted key');
    expect(paymentProblems({ ...good, STRIPE_SECRET_KEY: 'sk_live_' + 'abcdefghij12' }, false)[0]).toContain('live key');
    expect(paymentProblems({ ...good, STRIPE_SECRET_KEY: undefined }, false)).toEqual(['STRIPE_SECRET_KEY missing']);
    expect(paymentProblems(good, false)).toEqual([]);
  });

  it('ignores spaces and line breaks around the key and the price ids', () => {
    const padded = {
      ...good,
      STRIPE_SECRET_KEY: ` ${KEY}\n`,
      STRIPE_PRICE_FAMILY_MONTHLY: ' price_1UpJcGDxyi6ez7ZB ',
      STRIPE_PRICE_INDIVIDUAL_YEARLY: 'price_1UpJgGDxyi6ez7ZB\r\n',
    };
    expect(paymentProblems(padded, false)).toEqual([]);
    expect(paymentSettings(padded, false)).toEqual({
      secretKey: KEY,
      prices: {
        family: { monthly: 'price_1UpJcGDxyi6ez7ZB', yearly: 'price_1UpJeTDxyi6ez7ZB' },
        individual: { monthly: 'price_1UpJfLDxyi6ez7ZB', yearly: 'price_1UpJgGDxyi6ez7ZB' },
      },
    });
  });

  it('still refuses a value with the setting name pasted in front, or only spaces', () => {
    expect(paymentProblems({ ...good, STRIPE_PRICE_FAMILY_YEARLY: 'STRIPE_PRICE_FAMILY_YEARLY = price_1UpJeTDxyi6ez7ZB' }, false)).toEqual([
      'STRIPE_PRICE_FAMILY_YEARLY is not a price id',
    ]);
    expect(paymentProblems({ ...good, STRIPE_SECRET_KEY: '   ' }, false)).toEqual(['STRIPE_SECRET_KEY missing']);
    expect(paymentSettings({ ...good, STRIPE_PRICE_FAMILY_YEARLY: '"price_1UpJeTDxyi6ez7ZB"' }, false)).toBeNull();
  });
});

describe('stripeTestMode (test-card banner)', () => {
  it('is on only with test-mode Stripe settings and the free test off', () => {
    expect(stripeTestMode(good, false)).toBe(true);
    expect(stripeTestMode(good, true)).toBe(false);
    expect(stripeTestMode({ ...good, STRIPE_SECRET_KEY: 'sk_live_' + 'A1b2C3d4E5f6G7h8I9j0' }, false)).toBe(false);
    expect(stripeTestMode({}, false)).toBe(false);
  });
});
