// Owner-made logins for every member (S3.7, DIP-S3.7 D-1, D-4, D-5). Shared by the phone's
// forms and the web routes. The same rules run again in the database functions. Messages never
// tell an unknown household or username from a wrong PIN or password.
import { AUTH_MESSAGES, WEB_BASE_URL, normalizeEmail, passwordBreaksRule, passwordTooLong } from './auth';
import type { AppEnv } from './env';
import { ADD_CHILD_MESSAGES, MAX_PERSON_NAME } from './people';
import { normalizeHouseholdCode, normalizeUsername } from './kid-auth';
import { placeLimitMessage } from './plans';

/** Hidden Supabase Auth address of an adult made by a parent: `<random UUID>@members.ohh-steward.invalid` (D-1). */
export const HIDDEN_MEMBER_EMAIL_DOMAIN = 'members.ohh-steward.invalid';

export function isHiddenMemberEmail(email: string | null | undefined): boolean {
  return typeof email === 'string' && email.toLowerCase().endsWith(`@${HIDDEN_MEMBER_EMAIL_DOMAIN}`);
}

export const ADD_ADULT_PATH = '/api/people/add-adult';
export const USERNAME_SIGN_IN_PATH = '/api/auth/username-sign-in';
export const FIRST_PASSWORD_PATH = '/api/auth/first-password';
export const RESET_MEMBER_PASSWORD_PATH = '/api/people/reset-password';

/** Largest request body any of the four routes reads. */
export const MAX_MEMBER_BODY_BYTES = 1024;

/** The temporary password (B-3): 10 characters of the household-code alphabet (no 0, 1, I, L or O). */
export const TEMPORARY_PASSWORD_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const TEMPORARY_PASSWORD_LENGTH = 10;
const TEMPORARY_PASSWORD = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{10}$/;

/** Spaces removed and upper-cased, as a person may type it from the card; null unless it has the shape. */
export function normalizeTemporaryPassword(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const value = input.replace(/\s+/g, '').toUpperCase();
  return TEMPORARY_PASSWORD.test(value) ? value : null;
}

/** Makes a temporary password with the given random-integer source (Node's crypto.randomInt on the server). */
export function makeTemporaryPassword(randomInt: (max: number) => number): string {
  let value = '';
  for (let i = 0; i < TEMPORARY_PASSWORD_LENGTH; i += 1) {
    value += TEMPORARY_PASSWORD_ALPHABET[randomInt(TEMPORARY_PASSWORD_ALPHABET.length)];
  }
  return value;
}

export const ADULT_ROLES = ['parent', 'other_adult'] as const;
export type AdultRole = (typeof ADULT_ROLES)[number];

export function isAdultRole(value: unknown): value is AdultRole {
  return typeof value === 'string' && (ADULT_ROLES as readonly string[]).includes(value);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A PIN or password as typed: not empty and within Supabase Auth's 72 bytes. Nothing is trimmed. */
function isSecret(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !passwordTooLong(value);
}

// Add an adult ---------------------------------------------------------------------------

export interface AddAdultInput {
  displayName: string;
  role: AdultRole;
  /** Lower-cased. */
  username: string;
}

export type AddAdultField = 'displayName' | 'role' | 'username';

export type AddAdultCheck = { ok: true; value: AddAdultInput } | { ok: false; fields: AddAdultField[] };

/** The add-adult request body: only these three fields are read; the household and the parent come from the token. */
export function checkAddAdult(raw: unknown): AddAdultCheck {
  if (!isPlainObject(raw)) return { ok: false, fields: ['displayName', 'role', 'username'] };
  const fields: AddAdultField[] = [];
  const displayName = typeof raw.displayName === 'string' ? raw.displayName.trim() : '';
  if (displayName.length < 1 || displayName.length > MAX_PERSON_NAME) fields.push('displayName');
  const role = isAdultRole(raw.role) ? raw.role : null;
  if (role === null) fields.push('role');
  const username = normalizeUsername(raw.username);
  if (username === null) fields.push('username');
  if (fields.length > 0 || role === null || username === null) return { ok: false, fields };
  return { ok: true, value: { displayName, role, username } };
}

export type AddAdultError =
  | 'invalid_input'
  | 'not_signed_in'
  | 'not_allowed'
  | 'limit_reached'
  | 'username_taken'
  | 'not_configured'
  | 'unavailable';

/** What add-adult and reset-password hand back, shown once (B-3). */
export interface MemberLogin {
  householdCode: string;
  username: string;
  temporaryPassword: string;
}

// Username sign-in ------------------------------------------------------------------------

export interface UsernameSignInBody {
  householdCode: string;
  username: string;
  /** The PIN or the password, as typed. */
  secret: string;
}

export function parseUsernameSignInBody(raw: unknown): UsernameSignInBody | null {
  if (!isPlainObject(raw)) return null;
  const householdCode = normalizeHouseholdCode(raw.householdCode);
  const username = normalizeUsername(raw.username);
  if (householdCode === null || username === null || !isSecret(raw.secret)) return null;
  return { householdCode, username, secret: raw.secret };
}

export interface FirstPasswordBody {
  householdCode: string;
  username: string;
  temporaryPassword: string;
  newPassword: string;
  /** Normalized, or null when none was given. */
  email: string | null;
}

/** The first-password body; null for anything else. An empty email counts as none (B-5). */
export function parseFirstPasswordBody(raw: unknown): FirstPasswordBody | null {
  if (!isPlainObject(raw)) return null;
  const householdCode = normalizeHouseholdCode(raw.householdCode);
  const username = normalizeUsername(raw.username);
  const temporaryPassword = normalizeTemporaryPassword(raw.temporaryPassword);
  if (householdCode === null || username === null || temporaryPassword === null || !isSecret(raw.newPassword)) return null;
  let email: string | null = null;
  if (raw.email !== undefined && raw.email !== null && raw.email !== '') {
    if (typeof raw.email !== 'string') return null;
    email = normalizeEmail(raw.email);
    if (email === null || isHiddenMemberEmail(email) || email.endsWith('.invalid')) return null;
  }
  return { householdCode, username, temporaryPassword, newPassword: raw.newPassword, email };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function parseResetMemberPasswordBody(raw: unknown): { personId: string } | null {
  if (!isPlainObject(raw) || typeof raw.personId !== 'string') return null;
  const personId = raw.personId.toLowerCase();
  return UUID.test(personId) ? { personId } : null;
}

// The phone -------------------------------------------------------------------------------

/** What a username sign-in or first-password try came to, on the phone. */
export type MemberSignInResult =
  | { kind: 'signed_in'; accessToken: string; refreshToken: string; expiresAt: number }
  | { kind: 'password_change_required' }
  | { kind: 'wrong_credentials' }
  | { kind: 'invalid_input' }
  | { kind: 'paused'; pausedUntil: string }
  | { kind: 'too_many_tries' }
  | { kind: 'weak_password' }
  | { kind: 'same_password' }
  | { kind: 'email_exists' }
  | { kind: 'not_needed' }
  | { kind: 'not_configured' }
  | { kind: 'failed' };

export const MEMBER_MESSAGES = {
  secretMissing: 'Enter your PIN or password.',
  wrongCredentials: 'The household code, username, PIN or password is wrong.',
  setOwnPassword: 'Set your own password to finish signing in. Only you will know it.',
  emailsDiffer: 'The two email addresses are not the same.',
  emailInvalid: 'Enter an email address, or leave both email boxes empty.',
  emailExists: 'That email is already used for another sign-in. Use another, or leave it empty.',
  passwordSameAsTemporary: 'Choose a password different from the temporary one.',
  notNeeded: 'Your password is already set. Sign in with it.',
  notConfigured: 'Sign-in with a username is not set up yet.',
  addNotAllowed: 'Only a parent can add an adult.',
  resetNotAllowed: 'Only the account owner can reset an adult’s password.',
  addFailed: "We couldn't add them. Check your connection and try again.",
  resetFailed: "We couldn't reset the password. Check your connection and try again.",
  shownOnlyNow: 'Share these in person. They set their own password when they first sign in. This password is shown only now.',
} as const;

export function memberPausedMessage(time: string): string {
  return `Too many wrong tries. Sign-in for this username is paused until ${time}. Try again then, or ask a parent for help.`;
}

/** The message for a sign-in or first-password result; null on success. */
export function memberSignInMessage(result: MemberSignInResult, formatTime: (date: Date) => string): string | null {
  switch (result.kind) {
    case 'signed_in':
      return null;
    case 'password_change_required':
      return MEMBER_MESSAGES.setOwnPassword;
    case 'wrong_credentials':
    case 'invalid_input':
      return MEMBER_MESSAGES.wrongCredentials;
    case 'paused': {
      const until = new Date(result.pausedUntil);
      return Number.isNaN(until.getTime()) ? AUTH_MESSAGES.tooManyTries : memberPausedMessage(formatTime(until));
    }
    case 'too_many_tries':
      return AUTH_MESSAGES.tooManyTries;
    case 'weak_password':
      return AUTH_MESSAGES.passwordWeak;
    case 'same_password':
      return MEMBER_MESSAGES.passwordSameAsTemporary;
    case 'email_exists':
      return MEMBER_MESSAGES.emailExists;
    case 'not_needed':
      return MEMBER_MESSAGES.notNeeded;
    case 'not_configured':
      return MEMBER_MESSAGES.notConfigured;
    case 'failed':
      return AUTH_MESSAGES.failed;
  }
}

/** The Set your own password form (D-5): the password typed twice, and an optional email typed twice. */
export function checkFirstPasswordForm(form: {
  newPassword: string;
  repeat: string;
  email: string;
  emailRepeat: string;
  temporaryPassword: string;
}): string | null {
  if (form.newPassword === '') return AUTH_MESSAGES.passwordMissing;
  if (passwordTooLong(form.newPassword)) return AUTH_MESSAGES.passwordTooLong;
  if (passwordBreaksRule(form.newPassword)) return AUTH_MESSAGES.passwordRule;
  if (form.newPassword !== form.repeat) return AUTH_MESSAGES.passwordsDiffer;
  if (normalizeTemporaryPassword(form.newPassword) === normalizeTemporaryPassword(form.temporaryPassword) &&
      normalizeTemporaryPassword(form.newPassword) !== null) {
    return MEMBER_MESSAGES.passwordSameAsTemporary;
  }
  const email = form.email.trim();
  const emailRepeat = form.emailRepeat.trim();
  if (email === '' && emailRepeat === '') return null;
  if (email.toLowerCase() !== emailRepeat.toLowerCase()) return MEMBER_MESSAGES.emailsDiffer;
  const normalized = normalizeEmail(email);
  if (normalized === null || normalized.endsWith('.invalid')) return MEMBER_MESSAGES.emailInvalid;
  return null;
}

/** The message for an add-adult or reset-password refusal; the database's hint is used for limit_reached. */
export function addAdultMessage(error: AddAdultError, hint?: string | null): string {
  switch (error) {
    case 'limit_reached':
      return placeLimitMessage(hint);
    case 'username_taken':
      return ADD_CHILD_MESSAGES.usernameTaken;
    case 'not_allowed':
      return MEMBER_MESSAGES.addNotAllowed;
    case 'not_configured':
      return MEMBER_MESSAGES.notConfigured;
    case 'not_signed_in':
    case 'invalid_input':
    case 'unavailable':
      return MEMBER_MESSAGES.addFailed;
  }
}

export function addAdultUrl(appEnv: AppEnv): string {
  return `${WEB_BASE_URL[appEnv]}${ADD_ADULT_PATH}`;
}

export function usernameSignInUrl(appEnv: AppEnv): string {
  return `${WEB_BASE_URL[appEnv]}${USERNAME_SIGN_IN_PATH}`;
}

export function firstPasswordUrl(appEnv: AppEnv): string {
  return `${WEB_BASE_URL[appEnv]}${FIRST_PASSWORD_PATH}`;
}

export function resetMemberPasswordUrl(appEnv: AppEnv): string {
  return `${WEB_BASE_URL[appEnv]}${RESET_MEMBER_PASSWORD_PATH}`;
}
