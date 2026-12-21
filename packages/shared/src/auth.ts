// Email sign-in and password reset rules shared by the phone and the web (S3.1).
// Messages never say whether an email has an account (Backlog S3.1 AC2, AC3).
import type { AppEnv } from './env';

export const RESET_PASSWORD_PATH = '/reset-password';

// Where the reset link opens: the web app of the same environment (DIP-S3.1 D-4).
export const WEB_BASE_URL: Readonly<Record<AppEnv, string>> = {
  development: 'https://ohh-steward-git-dev-joseph-punzalans-projects.vercel.app',
  preview: 'https://ohh-steward-git-dev-joseph-punzalans-projects.vercel.app',
  production: 'https://ohh-steward.vercel.app',
};

export function resetRedirectUrl(appEnv: AppEnv): string {
  return `${WEB_BASE_URL[appEnv]}${RESET_PASSWORD_PATH}`;
}

export const AUTH_MESSAGES = {
  emailInvalid: 'Enter your email address.',
  passwordMissing: 'Enter your password.',
  wrongCredentials: 'The email or password is wrong.',
  emailNotConfirmed: 'Confirm your email first, using the link we sent you.',
  tooManyTries: 'Too many tries. Wait a few minutes, then try again.',
  failed: 'We could not sign you in. Check your connection and try again.',
  resetSent: 'If there is an account for that email, we have sent it a link to reset the password.',
  resetFailed: 'We could not send the link. Check your connection and try again.',
  emailLimit: "We couldn't send the email right now. Try again in an hour.",
  linkExpired: 'This link has expired or was already used. Ask for a new one in the app.',
  linkInvalid: 'This link is not valid. Ask for a new one in the app.',
  passwordTooLong: 'Use 72 characters or fewer.',
  passwordsDiffer: 'The two passwords are not the same.',
  passwordWeak: 'Choose a stronger password: longer, or mixed letters, numbers and symbols.',
  /** STEW-181 (owner, Dec 21): shown before typing and when a new password breaks the rule. */
  passwordRule: 'Use at least 8 characters, with at least one letter and one number.',
  passwordSame: 'Choose a password different from the old one.',
  passwordChanged: 'Your password is changed, and you are signed out on every device. Go back to the app and sign in.',
  passwordChangedNotSignedOut:
    'Your password is changed, but we could not sign you out on your other devices. Sign out on them yourself, then sign in again in the app.',
  changeFailed: 'We could not change the password. Ask for a new link in the app.',
} as const;

export type AuthMessage = (typeof AUTH_MESSAGES)[keyof typeof AUTH_MESSAGES];

// The parts of a Supabase Auth error the app reads; nothing else is shown.
export interface AuthErrorLike {
  status?: number;
  code?: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL = 254;
// Supabase Auth hashes at most 72 bytes; longer passwords are refused, not cut.
const MAX_PASSWORD_BYTES = 72;

export function normalizeEmail(input: string): string | null {
  if (typeof input !== 'string') return null;
  const email = input.trim().toLowerCase();
  if (email.length < 3 || email.length > MAX_EMAIL || !EMAIL_PATTERN.test(email)) return null;
  return email;
}

export function passwordTooLong(password: string): boolean {
  return new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES;
}

/** STEW-181 (owner, Dec 21): a new password has at least 8 characters, a letter and a number. */
export const PASSWORD_MIN_LENGTH = 8;

/** True when a new password an adult picks breaks the rule. Sign-in never uses this. */
export function passwordBreaksRule(password: string): boolean {
  return [...password].length < PASSWORD_MIN_LENGTH || !/\p{L}/u.test(password) || !/\p{Nd}/u.test(password);
}

function rateLimited(error: AuthErrorLike): boolean {
  return (
    error.status === 429 ||
    error.code === 'over_request_rate_limit' ||
    error.code === 'over_email_send_rate_limit'
  );
}

export function signInMessage(error: AuthErrorLike): AuthMessage {
  if (rateLimited(error)) return AUTH_MESSAGES.tooManyTries;
  if (error.code === 'invalid_credentials' || error.code === 'user_not_found') return AUTH_MESSAGES.wrongCredentials;
  if (error.code === 'email_not_confirmed') return AUTH_MESSAGES.emailNotConfirmed;
  return AUTH_MESSAGES.failed;
}

// The same message whether or not the account exists; only a limit or no network differs.
export function resetRequestMessage(error: AuthErrorLike | null): AuthMessage {
  if (error === null) return AUTH_MESSAGES.resetSent;
  // Auth's hourly limit on emails it sends: no try was wasted, the mail just can't go yet (STEW-165).
  if (error.code === 'over_email_send_rate_limit') return AUTH_MESSAGES.emailLimit;
  if (rateLimited(error)) return AUTH_MESSAGES.tooManyTries;
  if (error.status !== undefined && error.status >= 400 && error.status < 500) return AUTH_MESSAGES.resetSent;
  return AUTH_MESSAGES.resetFailed;
}

export function newPasswordMessage(error: AuthErrorLike): AuthMessage {
  if (rateLimited(error)) return AUTH_MESSAGES.tooManyTries;
  if (error.code === 'weak_password') return AUTH_MESSAGES.passwordWeak;
  if (error.code === 'same_password') return AUTH_MESSAGES.passwordSame;
  return AUTH_MESSAGES.changeFailed;
}

export type RecoveryLink =
  | { kind: 'session'; accessToken: string; refreshToken: string }
  | { kind: 'expired' }
  | { kind: 'invalid' };

const TOKEN_PATTERN = /^[A-Za-z0-9._-]{10,4096}$/;

// Reads the part after # of the reset link (Supabase's implicit flow, DIP-S3.1 D-3).
export function parseRecoveryFragment(hash: string): RecoveryLink {
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  if (params.has('error') || params.has('error_code')) {
    return params.get('error_code') === 'otp_expired' ? { kind: 'expired' } : { kind: 'invalid' };
  }
  const accessToken = params.get('access_token') ?? '';
  const refreshToken = params.get('refresh_token') ?? '';
  if (params.get('type') !== 'recovery' || !TOKEN_PATTERN.test(accessToken) || !TOKEN_PATTERN.test(refreshToken)) {
    return { kind: 'invalid' };
  }
  return { kind: 'session', accessToken, refreshToken };
}

export function checkNewPassword(password: string, repeat: string): AuthMessage | null {
  if (password === '') return AUTH_MESSAGES.passwordMissing;
  if (passwordTooLong(password)) return AUTH_MESSAGES.passwordTooLong;
  if (passwordBreaksRule(password)) return AUTH_MESSAGES.passwordRule;
  if (password !== repeat) return AUTH_MESSAGES.passwordsDiffer;
  return null;
}
