import { describe, expect, it } from 'vitest';
import {
  MAX_AUTHENTICATORS,
  REMOVE_TWO_STEP_PATH,
  TWO_STEP_CODE_TEXT,
  parseRemoveTwoStepBody,
  removeTwoStepUrl,
  needsTwoStepCode,
  twoStepCode,
  twoStepCodeMessage,
  verifyTwoStepCode,
  type TwoStepCodeClient,
} from './two-step';

describe('two-step sign-in, shared (DIP-S3.6)', () => {
  it('names the removal route on the web app', () => {
    expect(REMOVE_TWO_STEP_PATH).toBe('/api/people/remove-two-step');
    expect(removeTwoStepUrl('development').endsWith(REMOVE_TWO_STEP_PATH)).toBe(true);
  });

  it('allows one authenticator and one backup', () => {
    expect(MAX_AUTHENTICATORS).toBe(2);
  });

  it('reads a removal body: one person id, lower-cased', () => {
    expect(parseRemoveTwoStepBody({ personId: '0F8A2C4E-1111-4222-8333-444455556666' })).toEqual({
      personId: '0f8a2c4e-1111-4222-8333-444455556666',
    });
    expect(parseRemoveTwoStepBody({ personId: 'nope' })).toBeNull();
    expect(parseRemoveTwoStepBody({})).toBeNull();
    expect(parseRemoveTwoStepBody([])).toBeNull();
    expect(parseRemoveTwoStepBody(null)).toBeNull();
  });

  it('takes six digits, with the spaces and dashes authenticators show', () => {
    expect(twoStepCode('123456')).toBe('123456');
    expect(twoStepCode(' 123 456 ')).toBe('123456');
    expect(twoStepCode('123-456')).toBe('123456');
    expect(twoStepCode('12345')).toBeNull();
    expect(twoStepCode('1234567')).toBeNull();
    expect(twoStepCode('12a456')).toBeNull();
    expect(twoStepCode('')).toBeNull();
  });

  it('words a wrong code, too many tries and anything else', () => {
    expect(twoStepCodeMessage({ status: 422, code: 'mfa_verification_failed' })).toBe(TWO_STEP_CODE_TEXT.wrongCode);
    expect(twoStepCodeMessage({ code: 'mfa_challenge_expired' })).toBe(TWO_STEP_CODE_TEXT.wrongCode);
    expect(twoStepCodeMessage({ status: 429 })).toBe(TWO_STEP_CODE_TEXT.tooManyTries);
    expect(twoStepCodeMessage({ status: 500 })).toBe(TWO_STEP_CODE_TEXT.failed);
    expect(twoStepCodeMessage(null)).toBe(TWO_STEP_CODE_TEXT.failed);
  });
});

describe('the code step (D-3, D-6)', () => {
  it('asks for a code only when the sign-in has a confirmed authenticator and has not passed it', () => {
    expect(needsTwoStepCode({ currentLevel: 'aal1', nextLevel: 'aal2' })).toBe(true);
    expect(needsTwoStepCode({ currentLevel: 'aal1', nextLevel: 'aal1' })).toBe(false);
    expect(needsTwoStepCode({ currentLevel: 'aal2', nextLevel: 'aal2' })).toBe(false);
    expect(needsTwoStepCode({ currentLevel: 'aal2', nextLevel: 'aal1' })).toBe(false);
    expect(needsTwoStepCode(null)).toBe(false);
  });

  function fakeMfa(answers: Record<string, 'ok' | 'wrong' | 'limit' | 'throw'>, factors = [
    { id: 'main', status: 'verified' },
    { id: 'half', status: 'unverified' },
    { id: 'backup', status: 'verified' },
  ]) {
    const tried: [string, string][] = [];
    const mfa: TwoStepCodeClient = {
      listFactors: async () => ({ data: { totp: factors }, error: null }),
      challengeAndVerify: async ({ factorId, code }) => {
        tried.push([factorId, code]);
        const answer = answers[factorId] ?? 'wrong';
        if (answer === 'throw') throw new Error('down');
        if (answer === 'ok') return { data: { access_token: `token-${factorId}` }, error: null };
        return { data: null, error: answer === 'limit' ? { status: 429 } : { status: 422, code: 'mfa_verification_failed' } };
      },
    };
    return { mfa, tried };
  }

  it('tries the main authenticator, then the backup, never a half-set-up one', async () => {
    const { mfa, tried } = fakeMfa({ main: 'wrong', backup: 'ok' });
    expect(await verifyTwoStepCode(mfa, '123 456')).toEqual({ ok: true, accessToken: 'token-backup' });
    expect(tried).toEqual([
      ['main', '123456'],
      ['backup', '123456'],
    ]);
  });

  it('stops at the first that passes', async () => {
    const { mfa, tried } = fakeMfa({ main: 'ok' });
    expect(await verifyTwoStepCode(mfa, '123456')).toEqual({ ok: true, accessToken: 'token-main' });
    expect(tried).toHaveLength(1);
  });

  it('says the code did not work, or to wait, or to try again', async () => {
    expect(await verifyTwoStepCode(fakeMfa({}).mfa, '123456')).toEqual({ ok: false, message: TWO_STEP_CODE_TEXT.wrongCode });
    const limited = fakeMfa({ main: 'limit' });
    expect(await verifyTwoStepCode(limited.mfa, '123456')).toEqual({ ok: false, message: TWO_STEP_CODE_TEXT.tooManyTries });
    expect(limited.tried).toHaveLength(1);
    expect(await verifyTwoStepCode(fakeMfa({ main: 'throw', backup: 'throw' }).mfa, '123456')).toEqual({ ok: false, message: TWO_STEP_CODE_TEXT.failed });
    expect(await verifyTwoStepCode(fakeMfa({}, []).mfa, '123456')).toEqual({ ok: false, message: TWO_STEP_CODE_TEXT.failed });
  });

  it('checks the shape first and asks Auth nothing for a bad one', async () => {
    const { mfa, tried } = fakeMfa({ main: 'ok' });
    expect(await verifyTwoStepCode(mfa, '12345')).toEqual({ ok: false, message: TWO_STEP_CODE_TEXT.codeShape });
    expect(tried).toEqual([]);
  });
});
