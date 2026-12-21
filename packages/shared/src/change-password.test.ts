import { describe, expect, it } from 'vitest';
import { AUTH_MESSAGES } from './auth';
import {
  CHANGE_PASSWORD_MESSAGES,
  CHANGE_PASSWORD_PATH,
  changePasswordMessage,
  changePasswordUrl,
  checkChangePasswordForm,
  newSecretFits,
  parseChangePasswordBody,
  type ChangePasswordResult,
} from './change-password';

const time = () => '3:45 PM';

describe('parseChangePasswordBody (STEW-164 D-1)', () => {
  it('reads the two secrets as typed', () => {
    expect(parseChangePasswordBody({ currentSecret: ' old pass ', newSecret: 'new-pass-1', extra: 1 }))
      .toEqual({ currentSecret: ' old pass ', newSecret: 'new-pass-1' });
  });
  it('refuses anything else', () => {
    for (const raw of [null, [], 'x', {}, { currentSecret: 'a' }, { currentSecret: '', newSecret: 'b' },
      { currentSecret: 'a', newSecret: 5 }, { currentSecret: 'a', newSecret: 'é'.repeat(37) }]) {
      expect(parseChangePasswordBody(raw)).toBeNull();
    }
  });
  it('allows 72 bytes and no more', () => {
    expect(parseChangePasswordBody({ currentSecret: 'a', newSecret: 'b'.repeat(72) })).not.toBeNull();
    expect(parseChangePasswordBody({ currentSecret: 'a', newSecret: 'b'.repeat(73) })).toBeNull();
  });
});

describe('newSecretFits (D-4)', () => {
  it('needs exactly 6 digits for a PIN', () => {
    expect(newSecretFits('pin', '042917')).toBe(true);
    for (const pin of ['04291', '0429170', '04291a', ' 42917', '']) expect(newSecretFits('pin', pin)).toBe(false);
  });
  it('takes any password of 1 to 72 bytes', () => {
    expect(newSecretFits('password', 'x')).toBe(true);
    expect(newSecretFits('password', '')).toBe(false);
    expect(newSecretFits('password', 'x'.repeat(73))).toBe(false);
  });
});

describe('checkChangePasswordForm (D-4)', () => {
  const p = CHANGE_PASSWORD_MESSAGES.password;
  const n = CHANGE_PASSWORD_MESSAGES.pin;
  it('checks a password form in order', () => {
    expect(checkChangePasswordForm('password', { current: '', next: 'a', repeat: 'a' })).toBe(p.currentMissing);
    expect(checkChangePasswordForm('password', { current: 'old', next: '', repeat: '' })).toBe(p.newMissing);
    expect(checkChangePasswordForm('password', { current: 'old', next: 'x'.repeat(73), repeat: 'x'.repeat(73) })).toBe(AUTH_MESSAGES.passwordTooLong);
    expect(checkChangePasswordForm('password', { current: 'old', next: 'new-one', repeat: 'new-one' })).toBe(AUTH_MESSAGES.passwordRule);
    expect(checkChangePasswordForm('password', { current: 'old', next: 'new-one-1', repeat: 'new-two-2' })).toBe(AUTH_MESSAGES.passwordsDiffer);
    expect(checkChangePasswordForm('password', { current: 'same-one-1', next: 'same-one-1', repeat: 'same-one-1' })).toBe(AUTH_MESSAGES.passwordSame);
    expect(checkChangePasswordForm('password', { current: 'old', next: 'new-one-1', repeat: 'new-one-1' })).toBeNull();
  });
  it('checks a PIN form: 6 digits, typed twice, not the old one', () => {
    expect(checkChangePasswordForm('pin', { current: '', next: '123456', repeat: '123456' })).toBe(n.currentMissing);
    expect(checkChangePasswordForm('pin', { current: '111111', next: '12345', repeat: '12345' })).toBe(n.tooLong);
    expect(checkChangePasswordForm('pin', { current: '111111', next: '123456', repeat: '123465' })).toBe(n.differ);
    expect(checkChangePasswordForm('pin', { current: '111111', next: '111111', repeat: '111111' })).toBe(n.same);
    expect(checkChangePasswordForm('pin', { current: '111111', next: '123456', repeat: '123456' })).toBeNull();
  });
});

describe('changePasswordMessage (D-7)', () => {
  it('says what happened, with password or PIN wording', () => {
    const cases: Array<[ChangePasswordResult, string, string]> = [
      [{ kind: 'changed' }, 'Your password is changed. Your other devices are signed out.', 'Your PIN is changed. Your other devices are signed out.'],
      [{ kind: 'wrong_current' }, 'Your current password is wrong.', 'Your current PIN is wrong.'],
      [{ kind: 'sign_in_again' }, 'For your safety, sign out, sign in again, then change your password.', 'For your safety, sign out, sign in again, then change your PIN.'],
      [{ kind: 'failed' }, 'We could not change your password. Check your connection and try again.', 'We could not change your PIN. Check your connection and try again.'],
      [{ kind: 'changed_not_signed_out' },
        'Your password is changed, but we could not sign you out on your other devices. Sign out on them yourself.',
        'Your PIN is changed, but we could not sign you out on your other devices. Sign out on them yourself.'],
    ];
    for (const [result, password, pin] of cases) {
      expect(changePasswordMessage('password', result, time)).toBe(password);
      expect(changePasswordMessage('pin', result, time)).toBe(pin);
    }
  });
  it('gives the pause time, or the general wait when the time is unreadable', () => {
    expect(changePasswordMessage('password', { kind: 'paused', pausedUntil: '2026-12-16T20:45:00Z' }, time))
      .toBe('Too many wrong tries. Changing your password is paused until 3:45 PM. Try again then.');
    expect(changePasswordMessage('pin', { kind: 'paused', pausedUntil: 'soon' }, time)).toBe(AUTH_MESSAGES.tooManyTries);
  });
  it('reuses the existing password rules', () => {
    expect(changePasswordMessage('password', { kind: 'weak_password' }, time)).toBe(AUTH_MESSAGES.passwordWeak);
    expect(changePasswordMessage('password', { kind: 'same_password' }, time)).toBe(AUTH_MESSAGES.passwordSame);
    expect(changePasswordMessage('password', { kind: 'too_many_tries' }, time)).toBe(AUTH_MESSAGES.tooManyTries);
  });
});

describe('changePasswordUrl', () => {
  it('points at the web route', () => {
    expect(changePasswordUrl('preview')).toMatch(new RegExp(`${CHANGE_PASSWORD_PATH}$`));
  });
});
