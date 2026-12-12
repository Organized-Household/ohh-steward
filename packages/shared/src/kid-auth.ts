// Child sign-in with household code, username and PIN (S3.2, DIP-S3.2 D-1, D-3, D-6, D-9).
// The same rules run on the phone, again at the web route (the trust boundary) and again in
// the database functions. Messages never tell an unknown household or username from a wrong PIN.
import { AUTH_MESSAGES, WEB_BASE_URL } from './auth';
import type { AppEnv } from './env';

/** Hidden Supabase Auth address of a child: `<random UUID>@kids.ohh-steward.invalid` (D-1). */
export const HIDDEN_CHILD_EMAIL_DOMAIN = 'kids.ohh-steward.invalid';

export function isHiddenChildEmail(email: string | null | undefined): boolean {
  return typeof email === 'string' && email.toLowerCase().endsWith(`@${HIDDEN_CHILD_EMAIL_DOMAIN}`);
}

export const KID_SIGN_IN_PATH = '/api/auth/kid-sign-in';
export const RESET_PIN_PATH = '/api/auth/reset-pin';

export const HOUSEHOLD_CODE_LENGTH = 6;
export const PIN_LENGTH = 6;
/** Largest request body either route reads (D-6). */
export const MAX_KID_BODY_BYTES = 1024;

// The database's login_code alphabet: no 0, 1, I, L or O.
const HOUSEHOLD_CODE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/;
const USERNAME = /^[a-z0-9_]{3,20}$/;
const PIN = /^[0-9]{6}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Spaces removed, upper-cased; null unless exactly six characters of the alphabet. */
export function normalizeHouseholdCode(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const code = input.replace(/\s+/g, '').toUpperCase();
  return HOUSEHOLD_CODE.test(code) ? code : null;
}

/** Trimmed, lower-cased; null unless 3 to 20 of a-z, 0-9 and _. */
export function normalizeUsername(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const username = input.trim().toLowerCase();
  return USERNAME.test(username) ? username : null;
}

/** Exactly six digits 0-9, nothing trimmed. */
export function isValidPin(input: unknown): input is string {
  return typeof input === 'string' && PIN.test(input);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface KidSignInBody {
  householdCode: string;
  username: string;
  pin: string;
}

/** The sign-in request body, normalized; null for anything else. Unknown fields are ignored. */
export function parseKidSignInBody(raw: unknown): KidSignInBody | null {
  if (!isPlainObject(raw)) return null;
  const householdCode = normalizeHouseholdCode(raw.householdCode);
  const username = normalizeUsername(raw.username);
  if (householdCode === null || username === null || !isValidPin(raw.pin)) return null;
  return { householdCode, username, pin: raw.pin };
}

export interface ResetPinBody {
  personId: string;
  pin: string;
}

/** The reset request body with a lower-cased UUID; null for anything else. */
export function parseResetPinBody(raw: unknown): ResetPinBody | null {
  if (!isPlainObject(raw) || typeof raw.personId !== 'string') return null;
  const personId = raw.personId.toLowerCase();
  if (!UUID.test(personId) || !isValidPin(raw.pin)) return null;
  return { personId, pin: raw.pin };
}

/** What a child sign-in attempt came to, on the phone (D-2). */
export type KidSignInResult =
  | { kind: 'signed_in'; accessToken: string; refreshToken: string; expiresAt: number }
  | { kind: 'wrong_credentials' }
  | { kind: 'invalid_input' }
  | { kind: 'paused'; pausedUntil: string }
  | { kind: 'too_many_tries' }
  | { kind: 'not_configured' }
  | { kind: 'failed' };

export const KID_MESSAGES = {
  householdCodeInvalid: 'Enter your household code: 6 letters and numbers.',
  usernameInvalid: 'Enter your username.',
  pinInvalid: 'Enter your 6-digit PIN.',
  wrongCredentials: 'The household code, username or PIN is wrong.',
  notConfigured: 'Sign-in with a username is not set up yet.',
} as const;

export function pausedMessage(time: string): string {
  return `Too many wrong PINs. Sign-in for this username is paused until ${time}. Try again then, or ask a parent to reset your PIN.`;
}

/** The message for a result, with the pause time written by the phone's own clock format; null on success. */
export function kidSignInMessage(result: KidSignInResult, formatTime: (date: Date) => string): string | null {
  switch (result.kind) {
    case 'signed_in':
      return null;
    case 'wrong_credentials':
    case 'invalid_input':
      return KID_MESSAGES.wrongCredentials;
    case 'paused': {
      const until = new Date(result.pausedUntil);
      return Number.isNaN(until.getTime()) ? AUTH_MESSAGES.tooManyTries : pausedMessage(formatTime(until));
    }
    case 'too_many_tries':
      return AUTH_MESSAGES.tooManyTries;
    case 'not_configured':
      return KID_MESSAGES.notConfigured;
    case 'failed':
      return AUTH_MESSAGES.failed;
  }
}

/** The web route the phone calls, in the same environment (S3.1's base URLs). */
export function kidSignInUrl(appEnv: AppEnv): string {
  return `${WEB_BASE_URL[appEnv]}${KID_SIGN_IN_PATH}`;
}
