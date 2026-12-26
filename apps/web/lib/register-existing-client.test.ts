import { describe, expect, it } from 'vitest';
import { EXISTING_TEXT, sendExisting, signInExisting, verifyExistingCode, type ExistingAuth } from './register-existing-client';
import { REGISTER_MESSAGES } from './register-form';

function auth(over: Partial<{ signIn: unknown; level: unknown; factors: unknown; verify: unknown; session: unknown }> = {}): ExistingAuth {
  return {
    signInWithPassword: async () => (over.signIn ?? { data: { session: { access_token: 'aal1' } }, error: null }) as never,
    getSession: async () => (over.session ?? { data: { session: { access_token: 'aal2' } } }) as never,
    mfa: {
      getAuthenticatorAssuranceLevel: async () => (over.level ?? { data: { currentLevel: 'aal1', nextLevel: 'aal1' }, error: null }) as never,
      listFactors: async () => (over.factors ?? { data: { totp: [{ id: 'f1', status: 'verified' }] }, error: null }) as never,
      challengeAndVerify: async () => (over.verify ?? { data: {}, error: null }) as never,
    },
  };
}

const FIELDS = { firstName: 'Kit', lastName: 'Rowe', plan: 'family' as const, period: 'monthly' as const, timeZone: 'Asia/Manila', currency: 'PHP', ageConfirmed: true as const };
const answer = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });

describe('signing in with an existing OHh login', () => {
  it('answers the token, or asks for the two-step code', async () => {
    expect(await signInExisting('kit@example.com', 'pw', auth())).toEqual({ kind: 'token', token: 'aal1' });
    expect(await signInExisting('kit@example.com', 'pw', auth({ level: { data: { currentLevel: 'aal1', nextLevel: 'aal2' }, error: null } }))).toEqual({ kind: 'code' });
    expect(await verifyExistingCode('123456', auth())).toEqual({ kind: 'token', token: 'aal2' });
  });

  it('says why it failed, in plain words', async () => {
    expect(await signInExisting('a@b.co', 'x', auth({ signIn: { data: null, error: { code: 'invalid_credentials', status: 400 } } }))).toEqual({ kind: 'message', message: EXISTING_TEXT.wrongLogin });
    expect(await signInExisting('a@b.co', 'x', auth({ signIn: { data: null, error: { code: 'email_not_confirmed', status: 400 } } }))).toEqual({ kind: 'message', message: EXISTING_TEXT.notConfirmed });
    expect(await verifyExistingCode('000000', auth({ verify: { data: null, error: { code: 'mfa_verification_failed' } } }))).toEqual({ kind: 'message', message: EXISTING_TEXT.wrongCode });
  });
});

describe('sending the short form', () => {
  it('follows only Stripe checkout and maps the answers', async () => {
    expect(await sendExisting(FIELDS, 't', answer(200, { status: 'pay', url: 'https://checkout.stripe.com/c/pay/cs_test_a1b2c3d4e5f6', sessionId: 'cs_test_a1b2c3d4e5f6' }))).toMatchObject({ kind: 'pay' });
    expect(await sendExisting(FIELDS, 't', answer(200, { status: 'pay', url: 'https://evil.example/x', sessionId: 'cs_test_a1b2c3d4e5f6' }))).toEqual({ kind: 'message', message: REGISTER_MESSAGES.failed });
    expect(await sendExisting(FIELDS, 't', answer(200, { status: 'created' }))).toEqual({ kind: 'created' });
    expect(await sendExisting(FIELDS, 't', answer(409, { error: 'already_registered' }))).toEqual({ kind: 'message', message: EXISTING_TEXT.alreadyHas });
    expect(await sendExisting(FIELDS, 't', answer(403, { error: 'email_not_confirmed' }))).toEqual({ kind: 'message', message: EXISTING_TEXT.notConfirmed });
    // STEW-194 D-3: a token that ran out sends the page back to the sign-in step.
    expect(await sendExisting(FIELDS, 't', answer(401, { error: 'not_signed_in' }))).toEqual({ kind: 'signed_out', message: EXISTING_TEXT.signInAgain });
    expect(await sendExisting(FIELDS, 't', answer(400, { fields: { firstName: REGISTER_MESSAGES.firstName, plan: 'injected text' } }))).toEqual({ kind: 'fields', errors: { firstName: REGISTER_MESSAGES.firstName } });
  });

  it('sends the token as a bearer header', async () => {
    let seen = '';
    await sendExisting(FIELDS, 'tok', async (_url, init) => {
      seen = new Headers(init.headers).get('authorization') ?? '';
      return new Response('{}', { status: 200 });
    });
    expect(seen).toBe('Bearer tok');
  });
});
