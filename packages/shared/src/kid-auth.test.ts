import { describe, expect, it } from 'vitest';
import { AUTH_MESSAGES } from './auth';
import {
  HIDDEN_CHILD_EMAIL_DOMAIN,
  KID_MESSAGES,
  KID_SIGN_IN_PATH,
  MAX_KID_BODY_BYTES,
  RESET_PIN_PATH,
  isHiddenChildEmail,
  isValidPin,
  kidSignInMessage,
  kidSignInUrl,
  normalizeHouseholdCode,
  normalizeUsername,
  parseKidSignInBody,
  parseResetPinBody,
  pausedMessage,
} from './kid-auth';

describe('hidden child address (D-1)', () => {
  it('uses the .invalid domain', () => {
    expect(HIDDEN_CHILD_EMAIL_DOMAIN).toBe('kids.ohh-steward.invalid');
  });
  it('recognises only addresses at that domain', () => {
    expect(isHiddenChildEmail('0f8a2c4e-1111-4222-8333-444455556666@kids.ohh-steward.invalid')).toBe(true);
    expect(isHiddenChildEmail('0F8A@KIDS.OHH-STEWARD.INVALID')).toBe(true);
    for (const other of ['rana@example.invalid', 'kids.ohh-steward.invalid', 'x@evil-kids.ohh-steward.invalid.com', '', null, undefined]) {
      expect(isHiddenChildEmail(other)).toBe(false);
    }
  });
});

describe('household code (D-6)', () => {
  it('removes spaces and upper-cases', () => {
    expect(normalizeHouseholdCode(' k7m 2qp ')).toBe('K7M2QP');
    expect(normalizeHouseholdCode('K7M2QP')).toBe('K7M2QP');
  });
  it('refuses the wrong length and letters outside the alphabet', () => {
    for (const bad of ['', 'K7M2Q', 'K7M2QPX', 'K7M2Q0', 'K7M2QI', 'K7M2QL', 'K7M2Q1', 'K7M2QO', 'K7M-2Q', 42, null, undefined]) {
      expect(normalizeHouseholdCode(bad)).toBeNull();
    }
  });
});

describe('username (D-6)', () => {
  it('trims and lower-cases', () => {
    expect(normalizeUsername('  Sam_2 ')).toBe('sam_2');
  });
  it('refuses short, long, spaced and other characters', () => {
    for (const bad of ['', 'sa', 'a'.repeat(21), 'sam lee', 'sam-lee', 'sàm', 'sam!', 7, null]) {
      expect(normalizeUsername(bad)).toBeNull();
    }
  });
});

describe('PIN (D-6, AC5)', () => {
  it('takes exactly six digits, untrimmed', () => {
    expect(isValidPin('042917')).toBe(true);
    for (const bad of ['', '12345', '1234567', '12345a', ' 123456', '123456 ', '١٢٣٤٥٦', 123456, null]) {
      expect(isValidPin(bad)).toBe(false);
    }
  });
});

describe('request bodies (D-6)', () => {
  it('parses a sign-in body and ignores unknown fields', () => {
    expect(parseKidSignInBody({ householdCode: 'k7m 2qp', username: 'Sam', pin: '042917', extra: true })).toEqual({
      householdCode: 'K7M2QP',
      username: 'sam',
      pin: '042917',
    });
  });
  it('refuses anything that is not a plain object with the three fields', () => {
    for (const bad of [null, 'x', 3, [], ['K7M2QP', 'sam', '042917'], {}, { householdCode: 'K7M2QP', username: 'sam' },
      { householdCode: 'K7M2QP', username: 'sam', pin: 42917 }, { householdCode: 'K7M2Q', username: 'sam', pin: '042917' }]) {
      expect(parseKidSignInBody(bad)).toBeNull();
    }
  });
  it('parses a reset body with a UUID, lower-cased', () => {
    expect(parseResetPinBody({ personId: '0F8A2C4E-1111-4222-8333-444455556666', pin: '553100' })).toEqual({
      personId: '0f8a2c4e-1111-4222-8333-444455556666',
      pin: '553100',
    });
  });
  it('refuses a reset body without a UUID or a valid PIN', () => {
    for (const bad of [null, [], { personId: 'abc', pin: '553100' }, { personId: '0f8a2c4e-1111-4222-8333-444455556666' },
      { personId: '0f8a2c4e-1111-4222-8333-444455556666', pin: '55310' }]) {
      expect(parseResetPinBody(bad)).toBeNull();
    }
  });
  it('caps bodies at 1 KB', () => {
    expect(MAX_KID_BODY_BYTES).toBe(1024);
  });
});

describe('paths', () => {
  it('names the two routes and builds the sign-in URL per environment', () => {
    expect(KID_SIGN_IN_PATH).toBe('/api/auth/kid-sign-in');
    expect(RESET_PIN_PATH).toBe('/api/auth/reset-pin');
    expect(kidSignInUrl('preview')).toBe('https://ohh-steward-git-dev-joseph-punzalans-projects.vercel.app/api/auth/kid-sign-in');
    expect(kidSignInUrl('production')).toBe('https://ohh-steward.vercel.app/api/auth/kid-sign-in');
  });
});

describe('messages (D-3, D-9, AC4)', () => {
  const formatTime = (date: Date) => `at ${date.toISOString().slice(11, 16)}`;

  it('gives one message for every wrong-credentials case', () => {
    expect(KID_MESSAGES.wrongCredentials).toBe('The household code, username or PIN is wrong.');
    expect(kidSignInMessage({ kind: 'wrong_credentials' }, formatTime)).toBe(KID_MESSAGES.wrongCredentials);
    expect(kidSignInMessage({ kind: 'invalid_input' }, formatTime)).toBe(KID_MESSAGES.wrongCredentials);
  });
  it('names the time of a pause in plain words', () => {
    const message = kidSignInMessage({ kind: 'paused', pausedUntil: '2026-12-12T18:45:00.000Z' }, formatTime);
    expect(message).toBe(
      'Too many wrong PINs. Sign-in for this username is paused until at 18:45. Try again then, or ask a parent to reset your PIN.',
    );
    expect(pausedMessage('5:45 PM')).toContain('paused until 5:45 PM.');
  });
  it('falls back to the S3.1 limit message when the pause time cannot be read', () => {
    expect(kidSignInMessage({ kind: 'paused', pausedUntil: 'soon' }, formatTime)).toBe(AUTH_MESSAGES.tooManyTries);
  });
  it('uses S3.1 messages for the limit and for anything else', () => {
    expect(kidSignInMessage({ kind: 'too_many_tries' }, formatTime)).toBe(AUTH_MESSAGES.tooManyTries);
    expect(kidSignInMessage({ kind: 'failed' }, formatTime)).toBe(AUTH_MESSAGES.failed);
    expect(kidSignInMessage({ kind: 'not_configured' }, formatTime)).toBe('Sign-in with a username is not set up yet.');
  });
  it('has no message for a successful sign-in', () => {
    expect(kidSignInMessage({ kind: 'signed_in', accessToken: 'a', refreshToken: 'r', expiresAt: 1 }, formatTime)).toBeNull();
  });
});
