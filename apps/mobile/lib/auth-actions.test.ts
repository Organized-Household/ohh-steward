import { AUTH_MESSAGES, type AuthErrorLike } from '@ohh/shared';
import { describe, expect, it } from 'vitest';
import { requestPasswordReset, signInWithEmail } from './auth-actions';
import { createSecureStorage, type SecureStoreLike } from './secure-storage';

function signInClient(error: AuthErrorLike | null) {
  const calls: { email: string; password: string }[] = [];
  return {
    calls,
    signInWithPassword: async (c: { email: string; password: string }) => {
      calls.push(c);
      return { error };
    },
  };
}

function resetClient(error: AuthErrorLike | null) {
  const calls: { email: string; redirectTo: string }[] = [];
  return {
    calls,
    resetPasswordForEmail: async (email: string, o: { redirectTo: string }) => {
      calls.push({ email, redirectTo: o.redirectTo });
      return { error };
    },
  };
}

const REDIRECT = 'https://ohh-steward-git-dev-joseph-punzalans-projects.vercel.app/reset-password';

describe('sign in (TC-3.1-1, TC-3.1-2, TC-3.1-4)', () => {
  it('signs in with the trimmed, lower-cased email and the password as typed', async () => {
    const client = signInClient(null);
    expect(await signInWithEmail(client, ' Rana@Example.Invalid ', ' pass word ')).toEqual({ ok: true });
    expect(client.calls).toEqual([{ email: 'rana@example.invalid', password: ' pass word ' }]);
  });
  it('says the email or password is wrong, the same for both', async () => {
    const wrong = await signInWithEmail(signInClient({ status: 400, code: 'invalid_credentials' }), 'rana@example.invalid', 'x');
    expect(wrong).toEqual({ ok: false, message: AUTH_MESSAGES.wrongCredentials });
  });
  it('says to try again later at the service limit', async () => {
    const limited = await signInWithEmail(signInClient({ status: 429, code: 'over_request_rate_limit' }), 'rana@example.invalid', 'x');
    expect(limited).toEqual({ ok: false, message: AUTH_MESSAGES.tooManyTries });
  });
  it('does not call the service for an empty or invalid email, an empty password, or one over 72 bytes', async () => {
    const client = signInClient(null);
    expect(await signInWithEmail(client, 'rana', 'x')).toEqual({ ok: false, message: AUTH_MESSAGES.emailInvalid });
    expect(await signInWithEmail(client, 'rana@example.invalid', '')).toEqual({ ok: false, message: AUTH_MESSAGES.passwordMissing });
    expect(await signInWithEmail(client, 'rana@example.invalid', 'a'.repeat(73))).toEqual({ ok: false, message: AUTH_MESSAGES.wrongCredentials });
    expect(client.calls).toHaveLength(0);
  });
  it('gives a plain message when the call itself fails', async () => {
    const client = { signInWithPassword: async () => { throw new Error('network'); } };
    expect(await signInWithEmail(client, 'rana@example.invalid', 'x')).toEqual({ ok: false, message: AUTH_MESSAGES.failed });
  });
});

describe('forgot password (TC-3.1-3, TC-3.1-4)', () => {
  it('asks for the link to open the web reset page, and shows the same message either way', async () => {
    const exists = resetClient(null);
    const missing = resetClient({ status: 400, code: 'user_not_found' });
    const a = await requestPasswordReset(exists, 'Rana@Example.Invalid', REDIRECT);
    const b = await requestPasswordReset(missing, 'nobody@example.invalid', REDIRECT);
    expect(a).toEqual({ sent: true, message: AUTH_MESSAGES.resetSent });
    expect(b).toEqual(a);
    expect(exists.calls).toEqual([{ email: 'rana@example.invalid', redirectTo: REDIRECT }]);
  });
  it('says to try again later at the limit', async () => {
    expect(await requestPasswordReset(resetClient({ status: 429 }), 'rana@example.invalid', REDIRECT)).toEqual({
      sent: false,
      message: AUTH_MESSAGES.tooManyTries,
    });
  });
  it("says the email can't go yet when Auth's email limit is used up (STEW-165)", async () => {
    const limited = resetClient({ status: 429, code: 'over_email_send_rate_limit' });
    expect(await requestPasswordReset(limited, 'rana@example.invalid', REDIRECT)).toEqual({
      sent: false,
      message: AUTH_MESSAGES.emailLimit,
    });
  });
  it('refuses an invalid email without calling the service', async () => {
    const client = resetClient(null);
    expect(await requestPasswordReset(client, ' ', REDIRECT)).toEqual({ sent: false, message: AUTH_MESSAGES.emailInvalid });
    expect(client.calls).toHaveLength(0);
  });
});

describe('session storage', () => {
  it('keeps the session in the secure store, this device only', async () => {
    const seen: string[] = [];
    const store: SecureStoreLike = {
      getItemAsync: async (k, o) => { seen.push(`get ${k} ${o?.keychainAccessible}`); return 'v'; },
      setItemAsync: async (k, _v, o) => { seen.push(`set ${k} ${o?.keychainAccessible}`); },
      deleteItemAsync: async (k, o) => { seen.push(`del ${k} ${o?.keychainAccessible}`); },
    };
    const storage = createSecureStorage(store, 7);
    await storage.setItem('sb-poqvothxwmjbtitqtbgh-auth-token', '{}');
    expect(await storage.getItem('sb-poqvothxwmjbtitqtbgh-auth-token')).toBe('v');
    await storage.removeItem('sb-poqvothxwmjbtitqtbgh-auth-token');
    expect(seen).toEqual([
      'set sb-poqvothxwmjbtitqtbgh-auth-token 7',
      'get sb-poqvothxwmjbtitqtbgh-auth-token 7',
      'del sb-poqvothxwmjbtitqtbgh-auth-token 7',
    ]);
  });
  it('refuses a key the secure store cannot hold', async () => {
    const store: SecureStoreLike = { getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} };
    expect(() => createSecureStorage(store, 0).getItem('bad key/1')).toThrow('invalid_storage_key');
  });
});
