import { describe, expect, it } from 'vitest';
import { answerCode, checkoutFailureKind, registerTraceLine } from './register-trace';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('registerTraceLine', () => {
  const trace = { paymentsOn: true, httpStatus: 200, answer: 'check_email', checkout: 'no_household' };

  it('names the branch, payments, the answer code and the checkout step on a preview', () => {
    expect(registerTraceLine({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'stories/stripe' }, trace)).toBe(
      '[register] preview stories/stripe: payments on; answer 200 check_email; checkout no_household',
    );
  });

  it('says nothing in production or locally', () => {
    expect(registerTraceLine({ VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main' }, trace)).toBeNull();
    expect(registerTraceLine({}, trace)).toBeNull();
  });

  it('prints no odd branch text', () => {
    expect(registerTraceLine({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'a b\nc' }, trace)).toContain('preview unknown:');
  });
});

describe('answerCode', () => {
  it('reads the fixed status or error code only', async () => {
    expect(await answerCode(json(200, { status: 'pay', url: 'https://checkout.stripe.com/x', sessionId: 'cs_test_x' }))).toBe('pay');
    expect(await answerCode(json(200, { status: 'check_email', payment: 'not_started' }))).toBe('check_email (payment not_started)');
    expect(await answerCode(json(503, { error: 'unavailable' }))).toBe('unavailable');
    expect(await answerCode(json(200, { status: 'someone@example.com' }))).toBe('other');
    expect(await answerCode(new Response('not json', { status: 500 }))).toBe('other');
  });

  it('leaves the response readable for the browser', async () => {
    const response = json(200, { status: 'check_email' });
    await answerCode(response);
    expect(await response.json()).toEqual({ status: 'check_email' });
  });
});

describe('checkoutFailureKind', () => {
  it('names our own errors and Stripe error types, nothing else', () => {
    expect(checkoutFailureKind(new Error('person_read_failed'))).toBe('person_read_failed');
    expect(checkoutFailureKind(Object.assign(new Error('No such price: price_123'), { type: 'StripeInvalidRequestError', code: 'resource_missing' }))).toBe(
      'StripeInvalidRequestError resource_missing',
    );
    expect(checkoutFailureKind(Object.assign(new Error('x'), { type: 'StripeAuthenticationError', code: 'Bad Code!' }))).toBe('StripeAuthenticationError');
    expect(checkoutFailureKind(new Error('No such customer: someone@example.com'))).toBe('error');
    expect(checkoutFailureKind('boom')).toBe('error');
  });
});
