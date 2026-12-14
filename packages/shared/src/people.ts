import { WEB_BASE_URL } from './auth';
import type { AppEnv } from './env';
import { RESET_PIN_PATH, isValidPin, normalizeUsername } from './kid-auth';

// Adding a child (DIP-S5.2 D-1, D-3). Shared by the phone's form and the web route.

export const ADD_CHILD_PATH = '/api/people/add-child';
export const MAX_PERSON_NAME = 60;

/** The sign-in types a parent can choose for a child here; Email comes with S5.1 (B-1). */
export const CHILD_SIGN_IN_TYPES = ['username_pin', 'none'] as const;
export type ChildSignInType = (typeof CHILD_SIGN_IN_TYPES)[number];

export function isChildSignInType(value: unknown): value is ChildSignInType {
  return typeof value === 'string' && (CHILD_SIGN_IN_TYPES as readonly string[]).includes(value);
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar date written YYYY-MM-DD (no 31 February). */
export function isRealIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = ISO_DATE.exec(value);
  if (match === null) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** The three birth date fields (B-5) as YYYY-MM-DD, or null when they don't make a real date. */
export function birthDateFromParts(year: string, month: string, day: string): string | null {
  const y = year.trim();
  const m = month.trim();
  const d = day.trim();
  if (!/^\d{4}$/.test(y) || !/^\d{1,2}$/.test(m) || !/^\d{1,2}$/.test(d)) return null;
  const iso = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  return isRealIsoDate(iso) ? iso : null;
}

export interface AddChildInput {
  displayName: string;
  birthDate: string;
  signInType: ChildSignInType;
  /** Lower-cased; only for username and PIN. */
  username: string | null;
  /** Only for username and PIN. */
  pin: string | null;
}

export type AddChildField = 'displayName' | 'birthDate' | 'signInType' | 'username' | 'pin';

export type AddChildCheck = { ok: true; value: AddChildInput } | { ok: false; fields: AddChildField[] };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The add-child request body, checked and normalized. Only the five fields below are read: any
 * person or household id in the body is ignored, because the database takes both from the
 * parent's own sign-in (R-1).
 */
export function checkAddChild(raw: unknown): AddChildCheck {
  if (!isPlainObject(raw)) return { ok: false, fields: ['displayName', 'birthDate', 'signInType'] };
  const fields: AddChildField[] = [];

  const displayName = typeof raw.displayName === 'string' ? raw.displayName.trim() : '';
  if (displayName.length < 1 || displayName.length > MAX_PERSON_NAME) fields.push('displayName');

  const birthDate = isRealIsoDate(raw.birthDate) ? raw.birthDate : null;
  if (birthDate === null) fields.push('birthDate');

  const signInType = isChildSignInType(raw.signInType) ? raw.signInType : null;
  if (signInType === null) fields.push('signInType');

  let username: string | null = null;
  let pin: string | null = null;
  if (signInType === 'username_pin') {
    username = normalizeUsername(raw.username);
    if (username === null) fields.push('username');
    if (isValidPin(raw.pin)) pin = raw.pin;
    else fields.push('pin');
  }

  if (fields.length > 0 || birthDate === null || signInType === null) return { ok: false, fields };
  return { ok: true, value: { displayName, birthDate, signInType, username, pin } };
}

/** The route's error codes (D-1). */
export type AddChildError =
  | 'invalid_input'
  | 'not_signed_in'
  | 'not_allowed'
  | 'limit_reached'
  | 'username_taken'
  | 'birth_date_out_of_range'
  | 'weak_pin'
  | 'not_configured'
  | 'unavailable';

export const ADD_CHILD_MESSAGES = {
  displayName: 'Enter their name, up to 60 characters.',
  birthDate: 'Enter a real birth date: year, month and day.',
  birthDateRange: "Enter a birth date that isn't in the future and is less than 25 years ago.",
  signInType: 'Choose how they sign in.',
  username: 'Choose a username: 3 to 20 letters, numbers or _.',
  pin: 'Choose a 6-digit PIN.',
  usernameTaken: 'That username is already used in your household.',
  notAllowed: 'Only a parent can add a child.',
  weakPin: 'Choose a different PIN.',
  noPlaces: 'All 5 places are used',
  notConfigured: 'Adding a child is not set up yet.',
  failed: "We couldn't add your child. Check your connection and try again.",
} as const;

/** The message for a refusal; the database's hint is used for limit_reached (D-1). */
export function addChildMessage(error: AddChildError, hint?: string | null): string {
  switch (error) {
    case 'limit_reached':
      return hint === 'This plan is for one person' || hint === 'All 5 places are used' ? `${hint}.` : `${ADD_CHILD_MESSAGES.noPlaces}.`;
    case 'username_taken':
      return ADD_CHILD_MESSAGES.usernameTaken;
    case 'birth_date_out_of_range':
      return ADD_CHILD_MESSAGES.birthDateRange;
    case 'not_allowed':
      return ADD_CHILD_MESSAGES.notAllowed;
    case 'weak_pin':
      return ADD_CHILD_MESSAGES.weakPin;
    case 'not_configured':
      return ADD_CHILD_MESSAGES.notConfigured;
    case 'not_signed_in':
    case 'invalid_input':
    case 'unavailable':
      return ADD_CHILD_MESSAGES.failed;
  }
}

export function addChildUrl(appEnv: AppEnv): string {
  return `${WEB_BASE_URL[appEnv]}${ADD_CHILD_PATH}`;
}

export function resetPinUrl(appEnv: AppEnv): string {
  return `${WEB_BASE_URL[appEnv]}${RESET_PIN_PATH}`;
}

// Remove, restore and delete for good (DIP-S5.5 D-2). Shared by the phone and the web route.

export const PEOPLE_MANAGE_PATH = '/api/people/manage';

export const PEOPLE_MANAGE_ACTIONS = ['remove', 'restore', 'delete'] as const;
export type PeopleManageAction = (typeof PEOPLE_MANAGE_ACTIONS)[number];

export interface PeopleManageBody {
  action: PeopleManageAction;
  /** Lower-cased. */
  personId: string;
}

const MANAGE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The request body, checked; only action and personId are read. Null for anything else. */
export function parsePeopleManageBody(raw: unknown): PeopleManageBody | null {
  if (!isPlainObject(raw) || typeof raw.personId !== 'string' || typeof raw.action !== 'string') return null;
  if (!(PEOPLE_MANAGE_ACTIONS as readonly string[]).includes(raw.action)) return null;
  const personId = raw.personId.toLowerCase();
  if (!MANAGE_UUID.test(personId)) return null;
  return { action: raw.action as PeopleManageAction, personId };
}

/**
 * The route's error codes. auth_retry: the database step was done but the sign-in step was not
 * (remove or restore); a retry repeats only the sign-in step. sign_in_not_deleted: the person was
 * deleted, but their (already blocked) sign-in was not.
 */
export type PeopleManageError =
  | 'invalid_input'
  | 'not_signed_in'
  | 'not_allowed'
  | 'limit_reached'
  | 'auth_retry'
  | 'sign_in_not_deleted'
  | 'not_configured'
  | 'unavailable';

export function peopleManageUrl(appEnv: AppEnv): string {
  return `${WEB_BASE_URL[appEnv]}${PEOPLE_MANAGE_PATH}`;
}
