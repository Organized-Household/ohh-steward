import { describe, expect, it } from 'vitest';
import {
  AUTH_MESSAGES,
  checkNewPassword,
  newPasswordMessage,
  normalizeEmail,
  parseRecoveryFragment,
  passwordBreaksRule,
  passwordTooLong,
  resetRedirectUrl,
  resetRequestMessage,
  signInMessage,
} from './auth';

describe('email', () => {
  it('trims and lower-cases a valid address', () => {
    expect(normalizeEmail('  Rana.Haddad@Example.Invalid ')).toBe('rana.haddad@example.invalid');
  });
  it('refuses empty, spaced, partial and over-long addresses', () => {
    for (const bad of ['', '   ', 'rana', 'rana@', '@example.invalid', 'ra na@example.invalid', `${'a'.repeat(250)}@x.io`]) {
      expect(normalizeEmail(bad)).toBeNull();
    }
  });
});

describe('sign-in messages (AC2, AC4)', () => {
  it('says the email or password is wrong, without saying which', () => {
    expect(signInMessage({ status: 400, code: 'invalid_credentials' })).toBe(AUTH_MESSAGES.wrongCredentials);
    expect(signInMessage({ status: 400, code: 'user_not_found' })).toBe(AUTH_MESSAGES.wrongCredentials);
    expect(AUTH_MESSAGES.wrongCredentials).not.toMatch(/no account|not found|not registered/i);
  });
  it('says to try again later when the service limit is reached', () => {
    expect(signInMessage({ status: 429 })).toBe(AUTH_MESSAGES.tooManyTries);
    expect(signInMessage({ status: 429, code: 'over_request_rate_limit' })).toBe(AUTH_MESSAGES.tooManyTries);
  });
  it('asks to confirm the email when Auth says it is not confirmed', () => {
    expect(signInMessage({ status: 400, code: 'email_not_confirmed' })).toBe(AUTH_MESSAGES.emailNotConfirmed);
  });
  it('gives a plain message for anything else', () => {
    expect(signInMessage({})).toBe(AUTH_MESSAGES.failed);
    expect(signInMessage({ status: 500, code: 'unexpected_failure' })).toBe(AUTH_MESSAGES.failed);
  });
});

describe('reset request messages (AC3, AC4)', () => {
  it('shows the same message whether or not the account exists', () => {
    expect(resetRequestMessage(null)).toBe(AUTH_MESSAGES.resetSent);
    expect(resetRequestMessage({ status: 400, code: 'user_not_found' })).toBe(AUTH_MESSAGES.resetSent);
    expect(resetRequestMessage({ status: 422, code: 'validation_failed' })).toBe(AUTH_MESSAGES.resetSent);
    expect(AUTH_MESSAGES.resetSent).toMatch(/^If there is an account/);
  });
  it('says to try again later at the limit, and to check the connection when it fails', () => {
    expect(resetRequestMessage({ status: 429, code: 'over_email_send_rate_limit' })).toBe(AUTH_MESSAGES.emailLimit);
    expect(resetRequestMessage({ status: 429, code: 'over_request_rate_limit' })).toBe(AUTH_MESSAGES.tooManyTries);
    expect(resetRequestMessage({ status: 429 })).toBe(AUTH_MESSAGES.tooManyTries);
    expect(resetRequestMessage({})).toBe(AUTH_MESSAGES.resetFailed);
    expect(resetRequestMessage({ status: 503 })).toBe(AUTH_MESSAGES.resetFailed);
  });
});

describe('reset link', () => {
  it('opens the web app of the same environment', () => {
    expect(resetRedirectUrl('development')).toBe('https://ohh-steward-git-dev-joseph-punzalans-projects.vercel.app/reset-password');
    expect(resetRedirectUrl('preview')).toBe('https://ohh-steward-git-dev-joseph-punzalans-projects.vercel.app/reset-password');
    expect(resetRedirectUrl('production')).toBe('https://ohh-steward.vercel.app/reset-password');
  });
  it('reads a recovery link', () => {
    expect(parseRecoveryFragment('#access_token=aaaaaaaaaa.bbbb.cccc&refresh_token=rrrrrrrrrrrr&type=recovery&expires_in=3600')).toEqual({
      kind: 'session',
      accessToken: 'aaaaaaaaaa.bbbb.cccc',
      refreshToken: 'rrrrrrrrrrrr',
    });
  });
  it('refuses a link that is not a recovery link, or has no usable tokens', () => {
    expect(parseRecoveryFragment('#access_token=aaaaaaaaaa&refresh_token=rrrrrrrrrrrr&type=signup')).toEqual({ kind: 'invalid' });
    expect(parseRecoveryFragment('#access_token=a&refresh_token=rrrrrrrrrrrr&type=recovery')).toEqual({ kind: 'invalid' });
    expect(parseRecoveryFragment('#access_token=<script>xxxxxxxx&refresh_token=rrrrrrrrrrrr&type=recovery')).toEqual({ kind: 'invalid' });
    expect(parseRecoveryFragment('')).toEqual({ kind: 'invalid' });
  });
  it('tells an expired link from a broken one', () => {
    expect(parseRecoveryFragment('#error=access_denied&error_code=otp_expired&error_description=x')).toEqual({ kind: 'expired' });
    expect(parseRecoveryFragment('#error=server_error&error_code=unexpected_failure')).toEqual({ kind: 'invalid' });
  });
});

describe('new password', () => {
  it('needs a password, at most 72 bytes, typed twice the same', () => {
    expect(checkNewPassword('', '')).toBe(AUTH_MESSAGES.passwordMissing);
    expect(checkNewPassword('a'.repeat(73), 'a'.repeat(73))).toBe(AUTH_MESSAGES.passwordTooLong);
    expect(checkNewPassword('é'.repeat(37), 'é'.repeat(37))).toBe(AUTH_MESSAGES.passwordTooLong);
    expect(checkNewPassword('correct horse 1', 'correct house 1')).toBe(AUTH_MESSAGES.passwordsDiffer);
    expect(checkNewPassword('correct horse 1', 'correct horse 1')).toBeNull();
    expect(passwordTooLong('a'.repeat(72))).toBe(false);
  });
  it('STEW-181: needs at least 8 characters, a letter and a number', () => {
    expect(passwordBreaksRule('abc1234')).toBe(true);
    expect(passwordBreaksRule('abcdefgh')).toBe(true);
    expect(passwordBreaksRule('12345678')).toBe(true);
    expect(passwordBreaksRule('abcdefg1')).toBe(false);
    expect(passwordBreaksRule('éèàçùâê1')).toBe(false);
    expect(checkNewPassword('short1', 'short1')).toBe(AUTH_MESSAGES.passwordRule);
    expect(checkNewPassword('nodigitshere', 'nodigitshere')).toBe(AUTH_MESSAGES.passwordRule);
    expect(AUTH_MESSAGES.passwordRule).toBe('Use at least 8 characters, with at least one letter and one number.');
  });
  it('maps Auth refusals to plain messages', () => {
    expect(newPasswordMessage({ status: 422, code: 'weak_password' })).toBe(AUTH_MESSAGES.passwordWeak);
    expect(newPasswordMessage({ status: 422, code: 'same_password' })).toBe(AUTH_MESSAGES.passwordSame);
    expect(newPasswordMessage({ status: 401 })).toBe(AUTH_MESSAGES.changeFailed);
    expect(newPasswordMessage({ status: 429 })).toBe(AUTH_MESSAGES.tooManyTries);
  });
});
