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

/** A child's birth month and year (DIP-S5.7 B-4): no day is ever kept. */
export interface BirthMonth {
  year: number;
  month: number;
}

function isBirthYear(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1000 && value <= 9999;
}

function isBirthMonthNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 12;
}

/** The Month and Year boxes (DIP-S5.7 D-3) as numbers, or null when they don't make a real month. */
export function birthMonthFromParts(year: string, month: string): BirthMonth | null {
  const y = year.trim();
  const m = month.trim();
  if (!/^\d{4}$/.test(y) || !/^\d{1,2}$/.test(m)) return null;
  const value = { year: Number(y), month: Number(m) };
  return isBirthYear(value.year) && isBirthMonthNumber(value.month) ? value : null;
}

/** birthYear and birthMonth from a request body; null when either is wrong or a full birthDate was sent (B-4). */
export function birthMonthFromBody(body: Record<string, unknown>): BirthMonth | null {
  if ('birthDate' in body) return null;
  return isBirthYear(body.birthYear) && isBirthMonthNumber(body.birthMonth)
    ? { year: body.birthYear, month: body.birthMonth }
    : null;
}

export interface AddChildInput {
  displayName: string;
  birthYear: number;
  /** 1 to 12. */
  birthMonth: number;
  signInType: ChildSignInType;
  /** Lower-cased; only for username and PIN. */
  username: string | null;
  /** Only for username and PIN. */
  pin: string | null;
}

export type AddChildField = 'displayName' | 'birthMonth' | 'signInType' | 'username' | 'pin';

export type AddChildCheck = { ok: true; value: AddChildInput } | { ok: false; fields: AddChildField[] };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The add-child request body, checked and normalized. Only the six fields below are read: any
 * person or household id in the body is ignored, because the database takes both from the
 * parent's own sign-in (R-1). A body that sends a full birthDate is refused (DIP-S5.7 B-4).
 */
export function checkAddChild(raw: unknown): AddChildCheck {
  if (!isPlainObject(raw)) return { ok: false, fields: ['displayName', 'birthMonth', 'signInType'] };
  const fields: AddChildField[] = [];

  const displayName = typeof raw.displayName === 'string' ? raw.displayName.trim() : '';
  if (displayName.length < 1 || displayName.length > MAX_PERSON_NAME) fields.push('displayName');

  const birth = birthMonthFromBody(raw);
  if (birth === null) fields.push('birthMonth');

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

  if (fields.length > 0 || birth === null || signInType === null) return { ok: false, fields };
  return { ok: true, value: { displayName, birthYear: birth.year, birthMonth: birth.month, signInType, username, pin } };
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
  birthMonth: 'Enter their birth month and year.',
  birthMonthRange: "Enter a birth month that isn't in the future and is less than 25 years ago.",
  signInType: 'Choose how they sign in.',
  username: 'Choose a username: 3 to 20 letters, numbers or _.',
  pin: 'Choose a 6-digit PIN.',
  // A removed person keeps their username, so the way back is Restore (owner, Dec 15).
  usernameTaken: 'That username is already used in your household. If it belongs to someone you removed, restore them from Removed on People.',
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
      return ADD_CHILD_MESSAGES.birthMonthRange;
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
