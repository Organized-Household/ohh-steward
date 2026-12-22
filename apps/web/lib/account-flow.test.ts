import { AUTH_MESSAGES, TWO_STEP_CODE_TEXT } from '@ohh/shared';
import { describe, expect, it, vi } from 'vitest';
import { ACCOUNT_TEXT, accountWithCode, askPortal, portalUrlFrom, signInForAccount, type AccountAuth, type FetchLike } from './account-flow';

// STEW-89 (DIP-STEW-89 D-2, D-6). Invented accounts only.
const PORTAL = 'https://billing.stripe.com/p/session/test_YWNjdF8xMjM0';

function answer(status: number, body: unknown = {}): FetchLike {
  return vi.fn(async () => ({ status, json: async () => body }));
}

function fakeAuth(over: { signIn?: AccountAuth['signInWithPassword']; levels?: { currentLevel: string; nextLevel: string } } = {}) {
  const signOut = vi.fn(async () => undefined);
  const auth: AccountAuth = {
    signInWithPassword: over.signIn ?? (async () => ({ data: { session: { access_token: 'token.one' } }, error: null })),
    signOut,
    mfa: {
      getAuthenticatorAssuranceLevel: async () => ({ data: over.levels ?? { currentLevel: 'aal1', nextLevel: 'aal1' }, error: null }),
      listFactors: async () => ({ data: { totp: [{ id: 'factor-1', status: 'verified' }] }, error: null }),
      challengeAndVerify: async ({ code }) =>
        code === '123456'
          ? { data: { access_token: 'token.two' }, error: null }
          : { data: null, error: { status: 422, code: 'mfa_verification_failed' } },
    },
  };
  return { auth, signOut };
}

describe('askPortal', () => {
  it('maps each server answer to what the page shows', async () => {
    expect(await askPortal('t', answer(200, { url: PORTAL }))).toEqual({ kind: 'owner', url: PORTAL });
    expect(await askPortal('t', answer(403))).toEqual({ kind: 'not_owner' });
    expect(await askPortal('t', answer(409))).toEqual({ kind: 'no_subscription' });
    expect(await askPortal('t', answer(503))).toEqual({ kind: 'retry', message: ACCOUNT_TEXT.failed });
  });

  it('follows only a billing.stripe.com address', async () => {
    expect(await askPortal('t', answer(200, { url: 'https://evil.example/p' }))).toEqual({ kind: 'retry', message: ACCOUNT_TEXT.failed });
    expect(portalUrlFrom('https://billing.stripe.com.evil.example/p')).toBeNull();
    expect(portalUrlFrom('javascript:alert(1)')).toBeNull();
    expect(portalUrlFrom(PORTAL)).toBe(PORTAL);
  });

  it('sends the token and nothing about the household', async () => {
    const fetchImpl = answer(200, { url: PORTAL });
    await askPortal('token.one', fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith('/api/billing/portal', {
      method: 'POST',
      headers: { authorization: 'Bearer token.one', 'content-type': 'application/json' },
      body: '{}',
    });
  });
});

describe('signInForAccount', () => {
  it('signs in, gets Stripe\'s page for the owner, then signs out', async () => {
    const { auth, signOut } = fakeAuth();
    expect(await signInForAccount('Owner@Example.test ', 'pass1234', auth, answer(200, { url: PORTAL }))).toEqual({ kind: 'owner', url: PORTAL });
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('shows no controls to another parent (AC2)', async () => {
    const { auth } = fakeAuth();
    expect(await signInForAccount('parent@example.test', 'pass1234', auth, answer(403))).toEqual({ kind: 'not_owner' });
  });

  it('asks for the two-step code and keeps the sign-in until then', async () => {
    const { auth, signOut } = fakeAuth({ levels: { currentLevel: 'aal1', nextLevel: 'aal2' } });
    const fetchImpl = answer(200, { url: PORTAL });
    expect(await signInForAccount('owner@example.test', 'pass1234', auth, fetchImpl)).toEqual({ kind: 'code' });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
    expect(await accountWithCode('000 000', auth, fetchImpl)).toEqual({ kind: 'retry', message: TWO_STEP_CODE_TEXT.wrongCode });
    expect(await accountWithCode('123 456', auth, fetchImpl)).toEqual({ kind: 'owner', url: PORTAL });
    expect(fetchImpl).toHaveBeenCalledWith('/api/billing/portal', expect.objectContaining({ headers: expect.objectContaining({ authorization: 'Bearer token.two' }) }));
    expect(signOut).toHaveBeenCalled();
  });

  it('words a wrong password and empty fields', async () => {
    const { auth } = fakeAuth({ signIn: async () => ({ data: { session: null }, error: { status: 400, code: 'invalid_credentials' } }) });
    expect(await signInForAccount('owner@example.test', 'nope', auth, answer(200))).toEqual({ kind: 'retry', message: AUTH_MESSAGES.wrongCredentials });
    expect(await signInForAccount('', 'x', auth, answer(200))).toEqual({ kind: 'retry', message: AUTH_MESSAGES.emailInvalid });
    expect(await signInForAccount('owner@example.test', '', auth, answer(200))).toEqual({ kind: 'retry', message: AUTH_MESSAGES.passwordMissing });
  });
});
