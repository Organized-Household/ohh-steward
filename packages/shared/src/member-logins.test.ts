import { describe, expect, it } from 'vitest';
import { randomInt } from 'node:crypto';
import {
  MEMBER_MESSAGES,
  TEMPORARY_PASSWORD_ALPHABET,
  addAdultMessage,
  checkAddAdult,
  checkFirstPasswordForm,
  isHiddenMemberEmail,
  makeTemporaryPassword,
  memberSignInMessage,
  normalizeTemporaryPassword,
  parseFirstPasswordBody,
  parseResetMemberPasswordBody,
  parseUsernameSignInBody,
} from './member-logins';
import { AUTH_MESSAGES } from './auth';

describe('temporary passwords (B-3)', () => {
  it('are 10 characters of the household-code alphabet', () => {
    for (let i = 0; i < 50; i += 1) {
      const value = makeTemporaryPassword((max) => randomInt(max));
      expect(value).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{10}$/);
    }
    expect(TEMPORARY_PASSWORD_ALPHABET).not.toMatch(/[01ILO]/);
  });

  it('are read back with spaces removed and in capitals', () => {
    expect(normalizeTemporaryPassword(' k7m2 qpx9ab ')).toBe('K7M2QPX9AB');
    expect(normalizeTemporaryPassword('K7M2QPX9A')).toBeNull();
    expect(normalizeTemporaryPassword('K7M2QPX9A0')).toBeNull();
    expect(normalizeTemporaryPassword(42)).toBeNull();
  });
});

describe('hidden member addresses (D-1)', () => {
  it('are recognized in any case', () => {
    expect(isHiddenMemberEmail('abc@Members.OHH-steward.invalid')).toBe(true);
    expect(isHiddenMemberEmail('abc@kids.ohh-steward.invalid')).toBe(false);
    expect(isHiddenMemberEmail(null)).toBe(false);
  });
});

describe('add an adult input', () => {
  it('reads only name, role and username', () => {
    expect(checkAddAdult({ displayName: ' Test Auntie ', role: 'parent', username: ' Test_Auntie ', householdId: 'x' }))
      .toEqual({ ok: true, value: { displayName: 'Test Auntie', role: 'parent', username: 'test_auntie' } });
  });

  it('names every wrong field', () => {
    expect(checkAddAdult({ displayName: '', role: 'child', username: 'a' })).toEqual({ ok: false, fields: ['displayName', 'role', 'username'] });
    expect(checkAddAdult(null)).toEqual({ ok: false, fields: ['displayName', 'role', 'username'] });
  });
});

describe('sign-in bodies', () => {
  it('takes a PIN or a password as the secret, untrimmed', () => {
    expect(parseUsernameSignInBody({ householdCode: 'k7m 2qp', username: 'Sam', secret: ' pass word ' }))
      .toEqual({ householdCode: 'K7M2QP', username: 'sam', secret: ' pass word ' });
    expect(parseUsernameSignInBody({ householdCode: 'K7M2QP', username: 'sam', secret: '' })).toBeNull();
    expect(parseUsernameSignInBody({ householdCode: 'K7M2QP', username: 'sam', secret: 'x'.repeat(73) })).toBeNull();
  });

  it('takes an optional email at first password, never a hidden one', () => {
    const base = { householdCode: 'K7M2QP', username: 'test_auntie', temporaryPassword: 'k7m2qpx9ab', newPassword: 'river-lantern-42' };
    expect(parseFirstPasswordBody(base)).toEqual({ ...base, temporaryPassword: 'K7M2QPX9AB', email: null });
    expect(parseFirstPasswordBody({ ...base, email: '' })?.email).toBeNull();
    expect(parseFirstPasswordBody({ ...base, email: ' A@Example.com ' })?.email).toBe('a@example.com');
    expect(parseFirstPasswordBody({ ...base, email: 'x@members.ohh-steward.invalid' })).toBeNull();
    expect(parseFirstPasswordBody({ ...base, email: 'nope' })).toBeNull();
    expect(parseFirstPasswordBody({ ...base, newPassword: '' })).toBeNull();
  });

  it('reads a lower-cased person id for a reset', () => {
    expect(parseResetMemberPasswordBody({ personId: '0F8A2C4E-1111-4222-8333-444455556666' }))
      .toEqual({ personId: '0f8a2c4e-1111-4222-8333-444455556666' });
    expect(parseResetMemberPasswordBody({ personId: 'x' })).toBeNull();
  });
});

describe('the Set your own password form (D-5)', () => {
  const form = { newPassword: 'river-lantern-42', repeat: 'river-lantern-42', email: '', emailRepeat: '', temporaryPassword: 'K7M2QPX9AB' };

  it('needs the password twice and allows no email', () => {
    expect(checkFirstPasswordForm(form)).toBeNull();
    expect(checkFirstPasswordForm({ ...form, newPassword: '' })).toBe(AUTH_MESSAGES.passwordMissing);
    expect(checkFirstPasswordForm({ ...form, repeat: 'river-lantern-43' })).toBe(AUTH_MESSAGES.passwordsDiffer);
    expect(checkFirstPasswordForm({ ...form, newPassword: 'k7m2qpx9ab', repeat: 'k7m2qpx9ab' })).toBe(MEMBER_MESSAGES.passwordSameAsTemporary);
  });

  it('needs an email typed twice the same, when one is given', () => {
    expect(checkFirstPasswordForm({ ...form, email: 'a@example.com', emailRepeat: 'A@example.com ' })).toBeNull();
    expect(checkFirstPasswordForm({ ...form, email: 'a@example.com', emailRepeat: '' })).toBe(MEMBER_MESSAGES.emailsDiffer);
    expect(checkFirstPasswordForm({ ...form, email: 'nope', emailRepeat: 'nope' })).toBe(MEMBER_MESSAGES.emailInvalid);
  });
});

describe('messages', () => {
  it('never tell an unknown username from a wrong secret', () => {
    const format = () => '3:15 PM';
    expect(memberSignInMessage({ kind: 'wrong_credentials' }, format)).toBe(MEMBER_MESSAGES.wrongCredentials);
    expect(memberSignInMessage({ kind: 'invalid_input' }, format)).toBe(MEMBER_MESSAGES.wrongCredentials);
    expect(memberSignInMessage({ kind: 'paused', pausedUntil: '2026-12-14T20:15:00Z' }, format)).toContain('paused until 3:15 PM');
    expect(memberSignInMessage({ kind: 'signed_in', accessToken: 'a', refreshToken: 'r', expiresAt: 1 }, format)).toBeNull();
  });

  it('uses the database hint for a full household', () => {
    expect(addAdultMessage('limit_reached', 'This plan is for one person')).toBe('This plan is for one person.');
    expect(addAdultMessage('limit_reached', 'A family can have 2 parents')).toBe('A family can have 2 parents.');
    expect(addAdultMessage('limit_reached', 'other')).toBe('All 7 places are used.');
    expect(addAdultMessage('username_taken')).toBe(
      'That username is already used in your household. If it belongs to someone you removed, restore them from Removed on People.',
    );
    expect(addAdultMessage('not_allowed')).toBe(MEMBER_MESSAGES.addNotAllowed);
  });
});
