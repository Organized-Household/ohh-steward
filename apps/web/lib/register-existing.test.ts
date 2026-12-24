import { describe, expect, it } from 'vitest';
import { RegisterLimiter } from './register';
import { handleRegisterExisting, type ExistingLogin, type RegisterExistingDeps } from './register-existing';
import { checkExistingRegisterForm } from './register-form';

const LOGIN: ExistingLogin = { id: '7a1b2c3d-0000-4000-8000-000000000009', email: 'kit@example.com', emailConfirmed: true };
const FORM = { firstName: 'Kit', lastName: 'Rowe', plan: 'family', period: 'monthly', timeZone: 'Asia/Manila', currency: 'PHP', ageConfirmed: true };

function post(body: unknown, token: string | null = 'kit-token', ip = '203.0.113.9'): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-real-ip': ip };
  if (token) headers.authorization = `Bearer ${token}`;
  return new Request('https://example.invalid/api/register/existing', { method: 'POST', headers, body: JSON.stringify(body) });
}

function fakeDeps(over: Partial<RegisterExistingDeps> = {}) {
  const calls: string[] = [];
  const deps: RegisterExistingDeps = {
    getLogin: async (token) => (token === 'kit-token' ? LOGIN : null),
    signInHasPerson: async () => false,
    createHousehold: async (id, input) => {
      calls.push(`create:${id}:${input.email}:${input.plan}:${input.currency}`);
      return 'created';
    },
    ...over,
  };
  return { calls, deps };
}

const fresh = () => ({ byAddress: new RegisterLimiter(), byUser: new RegisterLimiter() });

describe('checkExistingRegisterForm', () => {
  it('keeps the sign-up rules without email and password', () => {
    const check = checkExistingRegisterForm(FORM);
    expect(check.ok && check.value).toEqual({ firstName: 'Kit', lastName: 'Rowe', plan: 'family', period: 'monthly', timeZone: 'Asia/Manila', currency: 'PHP', ageConfirmed: true });
    const bad = checkExistingRegisterForm({ ...FORM, ageConfirmed: false, email: 'nope' });
    expect(bad.ok).toBe(false);
    expect(!bad.ok && Object.keys(bad.errors)).toEqual(['ageConfirmed']);
  });
});

describe('POST /api/register/existing (STEW-193)', () => {
  it('makes the household for the login in the token only', async () => {
    const { calls, deps } = fakeDeps();
    const res = await handleRegisterExisting(post({ ...FORM, authUserId: 'someone-else' }), deps, fresh());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'created' });
    expect(calls).toEqual([`create:${LOGIN.id}:kit@example.com:family:PHP`]);
  });

  it('goes on to Stripe when payments are on', async () => {
    const { deps } = fakeDeps();
    const res = await handleRegisterExisting(post(FORM), deps, {
      ...fresh(),
      checkout: async () => ({ ok: true, url: 'https://checkout.stripe.com/c/pay/x', sessionId: 'cs_test_1' }),
    });
    expect(await res.json()).toEqual({ status: 'pay', url: 'https://checkout.stripe.com/c/pay/x', sessionId: 'cs_test_1' });
  });

  it('refuses without a valid token', async () => {
    const { calls, deps } = fakeDeps();
    expect((await handleRegisterExisting(post(FORM, null), deps, fresh())).status).toBe(401);
    expect((await handleRegisterExisting(post(FORM, 'other-token'), deps, fresh())).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it('refuses an unconfirmed email (condition 1)', async () => {
    const { calls, deps } = fakeDeps({ getLogin: async () => ({ ...LOGIN, emailConfirmed: false }) });
    const res = await handleRegisterExisting(post(FORM), deps, fresh());
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'email_not_confirmed' });
    expect(calls).toEqual([]);
  });

  it('a login any Steward person uses never starts a new household (condition 2)', async () => {
    const { calls, deps } = fakeDeps({ signInHasPerson: async () => true });
    const res = await handleRegisterExisting(post(FORM), deps, fresh());
    expect(res.status).toBe(409);
    expect(calls).toEqual([]);
  });

  it('maps the database answers', async () => {
    expect((await handleRegisterExisting(post(FORM), fakeDeps({ createHousehold: async () => 'already_registered' }).deps, fresh())).status).toBe(409);
    expect((await handleRegisterExisting(post(FORM), fakeDeps({ createHousehold: async () => 'failed' }).deps, fresh())).status).toBe(503);
    expect((await handleRegisterExisting(post({ ...FORM, plan: 'team' }), fakeDeps().deps, fresh())).status).toBe(400);
  });

  it('is rate limited by address and by user id (condition 3)', async () => {
    const limits = fresh();
    const { deps } = fakeDeps({ createHousehold: async () => 'failed' });
    for (let i = 0; i < 5; i++) await handleRegisterExisting(post(FORM, 'kit-token', `198.51.100.${i}`), deps, limits);
    expect((await handleRegisterExisting(post(FORM, 'kit-token', '198.51.100.99'), deps, limits)).status).toBe(429);
    const byIp = fresh();
    for (let i = 0; i < 5; i++) await handleRegisterExisting(post(FORM, 'nobody'), deps, byIp);
    expect((await handleRegisterExisting(post(FORM), deps, byIp)).status).toBe(429);
  });
});
