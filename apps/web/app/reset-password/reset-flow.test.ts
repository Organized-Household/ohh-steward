import { AUTH_MESSAGES, type AuthErrorLike } from '@ohh/shared';
import { describe, expect, it } from 'vitest';
import { changePassword, openRecoveryLink, type RecoveryAuth } from './reset-flow';

const AT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.sig-part_1';
const RT = 'refresh-token-abc123';

function fakeAuth(
  results: { setSession?: AuthErrorLike | null; updateUser?: AuthErrorLike | null; signOut?: AuthErrorLike | null | 'throw' } = {},
) {
  const calls: string[] = [];
  const auth: RecoveryAuth = {
    setSession: async (t) => {
      calls.push(`setSession ${t.access_token} ${t.refresh_token}`);
      return { error: results.setSession ?? null };
    },
    updateUser: async (a) => {
      calls.push(`updateUser ${a.password}`);
      return { error: results.updateUser ?? null };
    },
    signOut: async (o) => {
      calls.push(`signOut ${o.scope}`);
      if (results.signOut === 'throw') throw new Error('network');
      return { error: results.signOut ?? null };
    },
  };
  return { auth, calls };
}

describe('opening the reset link (TC-3.1-3)', () => {
  it('uses the recovery tokens from the link', async () => {
    const { auth, calls } = fakeAuth();
    expect(await openRecoveryLink(auth, `#access_token=${AT}&refresh_token=${RT}&type=recovery&expires_in=3600`)).toEqual({ ready: true });
    expect(calls).toEqual([`setSession ${AT} ${RT}`]);
  });
  it('says the link has expired or was used', async () => {
    const { auth, calls } = fakeAuth();
    expect(await openRecoveryLink(auth, '#error=access_denied&error_code=otp_expired&error_description=x')).toEqual({
      ready: false,
      message: AUTH_MESSAGES.linkExpired,
    });
    expect(calls).toEqual([]);
  });
  it('refuses a link that is not a recovery link, without calling the service', async () => {
    const { auth, calls } = fakeAuth();
    for (const hash of ['', `#access_token=${AT}&refresh_token=${RT}&type=signup`, '#access_token=<script>&refresh_token=x&type=recovery']) {
      expect(await openRecoveryLink(auth, hash)).toEqual({ ready: false, message: AUTH_MESSAGES.linkInvalid });
    }
    expect(calls).toEqual([]);
  });
  it('treats tokens the service refuses as expired', async () => {
    const { auth } = fakeAuth({ setSession: { status: 401, code: 'session_expired' } });
    expect(await openRecoveryLink(auth, `#access_token=${AT}&refresh_token=${RT}&type=recovery`)).toEqual({
      ready: false,
      message: AUTH_MESSAGES.linkExpired,
    });
  });
  // DIP-STEW-139 D-7: no answer from the server is "offline", so the page offers Try again with the
  // tokens it still holds; an expired link keeps its message (above).
  it('answers offline when the connection dropped, and tries again with the same tokens', async () => {
    const link = `#access_token=${AT}&refresh_token=${RT}&type=recovery`;
    const dropped = fakeAuth({ setSession: { status: 0, code: undefined } as AuthErrorLike });
    expect(await openRecoveryLink(dropped.auth, link)).toEqual({ ready: false, offline: true });
    const thrown: RecoveryAuth = {
      ...fakeAuth().auth,
      setSession: async () => {
        throw new TypeError('Failed to fetch');
      },
    };
    expect(await openRecoveryLink(thrown, link)).toEqual({ ready: false, offline: true });
    const back = fakeAuth();
    expect(await openRecoveryLink(back.auth, link)).toEqual({ ready: true });
    expect(back.calls).toEqual([`setSession ${AT} ${RT}`]);
  });
});

describe('choosing the new password (TC-3.1-3)', () => {
  it('saves it, signs out every device, and sends the person back to the app', async () => {
    const { auth, calls } = fakeAuth();
    expect(await changePassword(auth, 'new pass 2026!', 'new pass 2026!')).toEqual({ changed: true, message: AUTH_MESSAGES.passwordChanged });
    expect(calls).toEqual(['updateUser new pass 2026!', 'signOut global']);
  });
  it('says so when the other devices could not be signed out, with the password still changed', async () => {
    for (const signOut of [{ status: 500 }, 'throw'] as const) {
      const { auth, calls } = fakeAuth({ signOut });
      expect(await changePassword(auth, 'new pass 2026!', 'new pass 2026!')).toEqual({
        changed: true,
        message: AUTH_MESSAGES.passwordChangedNotSignedOut,
      });
      expect(calls).toEqual(['updateUser new pass 2026!', 'signOut global']);
    }
  });
  it('checks the two entries and the length before calling the service', async () => {
    const { auth, calls } = fakeAuth();
    expect(await changePassword(auth, '', '')).toEqual({ changed: false, message: AUTH_MESSAGES.passwordMissing });
    expect(await changePassword(auth, 'abcdefg1', 'abcdefg2')).toEqual({ changed: false, message: AUTH_MESSAGES.passwordsDiffer });
    expect(await changePassword(auth, 'abcdefgh', 'abcdefgh')).toEqual({ changed: false, message: AUTH_MESSAGES.passwordRule });
    expect(await changePassword(auth, 'é'.repeat(37), 'é'.repeat(37))).toEqual({ changed: false, message: AUTH_MESSAGES.passwordTooLong });
    expect(calls).toEqual([]);
  });
  it('passes on what the service says about the password', async () => {
    expect(await changePassword(fakeAuth({ updateUser: { status: 422, code: 'weak_password' } }).auth, 'abcdefg1', 'abcdefg1')).toEqual({
      changed: false,
      message: AUTH_MESSAGES.passwordWeak,
    });
    expect(await changePassword(fakeAuth({ updateUser: { status: 422, code: 'same_password' } }).auth, 'abcdefg1', 'abcdefg1')).toEqual({
      changed: false,
      message: AUTH_MESSAGES.passwordSame,
    });
  });
});

describe('reset page', () => {
  it('is never indexed', async () => {
    const page = await import('./page');
    expect(page.metadata.robots).toEqual({ index: false, follow: false });
    expect(page.dynamic).toBe('force-dynamic');
  });
});
