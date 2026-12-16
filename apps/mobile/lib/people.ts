// People and Add a child on the phone (S5.2; DIP-S5.2 B-3, B-5, B-6, D-1, D-2, R-3). Every decision
// the two screens make is here, so it can be tested without a phone. The database is the real gate:
// household_people returns sign-in details only to parents, and the web routes re-check the
// parent's role and household. Hiding an action here is convenience only.
import {
  FAMILY_MAX_NON_PARENTS,
  FAMILY_MAX_PARENTS,
  PLANS,
  PLACE_LIMIT_HINTS,
  ADD_CHILD_MESSAGES,
  addChildMessage,
  birthMonthFromParts,
  checkAddChild,
  isValidPin,
  type AddChildError,
  type AddChildField,
  type AddChildInput,
  type ChildSignInType,
} from '@ohh/shared';
import type { RpcClient } from './idle-settings';
import type { FetchLike } from './kid-sign-in';
import { PERSON_ROLES, type PersonRole } from './me';

export const PEOPLE_PATH = '/people';
export const ADD_CHILD_SCREEN_PATH = '/add-child';

export const SIGN_IN_TYPES = ['email', 'username_pin', 'username_password', 'none'] as const;
export type SignInType = (typeof SIGN_IN_TYPES)[number];

export interface PersonRow {
  id: string;
  displayName: string;
  role: PersonRole;
  isOwner: boolean;
  /** Only filled for a parent viewer; null otherwise (the database leaves it out). */
  signInType: SignInType | null;
  username: string | null;
}

export type Plan = 'family' | 'individual';

export type PeopleState =
  | {
      status: 'ok';
      people: PersonRow[];
      maxPlaces: number;
      householdCode: string | null;
      /** The household's plan (DIP-STEW-143 D-6: Delete account words the last parent's page by it). */
      plan: Plan;
      /** The household's id and whether parents see each other's personal budgets (DIP-S5.3 D-5). */
      household: { id: string; parentVisibility: boolean };
    }
  | { status: 'error' };

export const PEOPLE_TEXT = {
  title: 'People',
  addChild: 'Add a child',
  resetPin: 'Reset PIN',
  newPin: 'New 6-digit PIN',
  savePin: 'Save PIN',
  saving: 'Saving…',
  cancel: 'Cancel',
  owner: 'Account owner',
  loadFailed: "Couldn't load the people in your household. Check your connection and try again.",
  tryAgain: 'Try again',
  parentsOnly: 'Only parents can add people.',
  pinSaved: (name: string) => `${name}'s PIN is changed.`,
  usernameLine: (username: string) => `Username: ${username}`,
  noAppAccess: 'No app access',
} as const;

const ROLE_NAMES: Readonly<Record<PersonRole, string>> = {
  parent: 'Parent',
  other_adult: 'Other adult',
  child: 'Child',
};

export function roleName(person: Pick<PersonRow, 'role' | 'isOwner'>): string {
  return person.role === 'parent' && person.isOwner ? `${ROLE_NAMES.parent} · ${PEOPLE_TEXT.owner.toLowerCase()}` : ROLE_NAMES[person.role];
}

/** Places a plan has (OC-3, STEW-161): Individual is one person, Family is seven. */
export function maxPlacesFor(plan: Plan): number {
  return plan === 'individual' ? PLANS.individual.maxPeople : PLANS.family.maxPeople;
}

export function placesLine(used: number, max: number): string {
  return `${used} of ${max} places used`;
}

/** Who a parent can still add: the same limits as private.check_places, open invites included. */
export interface AddChoices {
  child: boolean;
  parent: boolean;
  otherAdult: boolean;
  /** The plan's words when Add a child is hidden for a parent; null when it shows. */
  message: string | null;
}

/**
 * DIP-STEW-161: hides Add a child once a family has 5 children or other adults or 7 people, and offers
 * Parent only while fewer than 2 parents are active or invited. The database still checks every add.
 */
export function addChoices(viewerRole: PersonRole | null, plan: Plan, roles: readonly PersonRole[]): AddChoices {
  const none = { child: false, parent: false, otherAdult: false };
  if (viewerRole !== 'parent') return { ...none, message: null };
  const max = maxPlacesFor(plan);
  if (roles.length >= max) return { ...none, message: fullMessage(max) };
  const parents = roles.filter((role) => role === 'parent').length;
  const othersFree = roles.length - parents < FAMILY_MAX_NON_PARENTS;
  return {
    child: othersFree,
    parent: parents < FAMILY_MAX_PARENTS,
    otherAdult: othersFree,
    message: othersFree ? null : `${PLACE_LIMIT_HINTS[2]}.`,
  };
}

/** What a parent sees instead of the button when the plan is full (D-1: the trigger's own words). */
export function fullMessage(max: number): string {
  return max === 1 ? 'This plan is for one person.' : `${ADD_CHILD_MESSAGES.noPlaces}.`;
}

/**
 * Reset PIN shows only to a parent, and only on a child who signs in with a username and PIN (R-3).
 * A child or other adult never sees it; the route refuses them anyway.
 */
export function canResetPin(viewerRole: PersonRole | null, person: Pick<PersonRow, 'role' | 'signInType'>): boolean {
  return viewerRole === 'parent' && person.role === 'child' && person.signInType === 'username_pin';
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRole(value: unknown): value is PersonRole {
  return typeof value === 'string' && (PERSON_ROLES as readonly string[]).includes(value);
}

function isSignInType(value: unknown): value is SignInType {
  return typeof value === 'string' && (SIGN_IN_TYPES as readonly string[]).includes(value);
}

function toPerson(value: unknown): PersonRow | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== 'string' || !UUID.test(row.id)) return null;
  if (typeof row.display_name !== 'string' || row.display_name.trim() === '') return null;
  if (!isRole(row.role) || typeof row.is_owner !== 'boolean') return null;
  const signInType = isSignInType(row.sign_in_type) ? row.sign_in_type : null;
  const username = typeof row.username === 'string' && row.username !== '' ? row.username : null;
  return { id: row.id, displayName: row.display_name, role: row.role, isOwner: row.is_owner, signInType, username };
}

export interface PeopleClient extends RpcClient {
  from(table: 'households'): {
    select(columns: typeof HOUSEHOLD_COLUMNS): PromiseLike<{ data: unknown; error: unknown }>;
  };
}

/** The household columns People reads (S5.2 plan and code; S5.3 id and parent visibility). */
export const HOUSEHOLD_COLUMNS = 'id, plan, login_code, parent_visibility';

const LOGIN_CODE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/;

/** The people list, the plan's places and the household code. Any unexpected answer is an error. */
export async function loadPeople(client: PeopleClient): Promise<PeopleState> {
  try {
    const [peopleAnswer, householdAnswer] = await Promise.all([
      client.rpc('household_people'),
      client.from('households').select(HOUSEHOLD_COLUMNS),
    ]);
    if (peopleAnswer.error || !Array.isArray(peopleAnswer.data)) return { status: 'error' };
    if (householdAnswer.error || !Array.isArray(householdAnswer.data) || householdAnswer.data.length !== 1) return { status: 'error' };
    const people: PersonRow[] = [];
    for (const row of peopleAnswer.data) {
      const person = toPerson(row);
      if (person === null) return { status: 'error' };
      people.push(person);
    }
    const household = householdAnswer.data[0] as Record<string, unknown> | null;
    const plan = household?.plan;
    if (plan !== 'family' && plan !== 'individual') return { status: 'error' };
    const code = household?.login_code;
    const id = household?.id;
    const parentVisibility = household?.parent_visibility;
    if (typeof id !== 'string' || !UUID.test(id) || typeof parentVisibility !== 'boolean') return { status: 'error' };
    return {
      status: 'ok',
      people,
      maxPlaces: maxPlacesFor(plan),
      plan,
      householdCode: typeof code === 'string' && LOGIN_CODE.test(code) ? code : null,
      household: { id, parentVisibility },
    };
  } catch {
    return { status: 'error' };
  }
}

/** What the parent typed into Add a child. */
export interface ChildForm {
  displayName: string;
  year: string;
  month: string;
  signInType: ChildSignInType;
  username: string;
  pin: string;
}

export type FieldErrors = Partial<Record<AddChildField, string>>;

const FIELD_MESSAGES: Readonly<Record<AddChildField, string>> = {
  displayName: ADD_CHILD_MESSAGES.displayName,
  birthMonth: ADD_CHILD_MESSAGES.birthMonth,
  signInType: ADD_CHILD_MESSAGES.signInType,
  username: ADD_CHILD_MESSAGES.username,
  pin: ADD_CHILD_MESSAGES.pin,
};

function errorsFor(fields: readonly AddChildField[]): FieldErrors {
  const errors: FieldErrors = {};
  for (const field of fields) errors[field] = FIELD_MESSAGES[field];
  return errors;
}

/** The form checked with the same rules as the route (D-3), so most mistakes need no call. */
export function checkChildForm(form: ChildForm): { ok: true; input: AddChildInput } | { ok: false; errors: FieldErrors } {
  const birth = birthMonthFromParts(form.year, form.month);
  const usesPin = form.signInType === 'username_pin';
  const check = checkAddChild({
    displayName: form.displayName,
    birthYear: birth?.year ?? null,
    birthMonth: birth?.month ?? null,
    signInType: form.signInType,
    username: usesPin ? form.username : null,
    pin: usesPin ? form.pin : null,
  });
  return check.ok ? { ok: true, input: check.value } : { ok: false, errors: errorsFor(check.fields) };
}

function field(body: unknown, name: string): unknown {
  return typeof body === 'object' && body !== null ? (body as Record<string, unknown>)[name] : undefined;
}

async function postWithToken(fetchFn: FetchLike, url: string, token: string, payload: unknown): Promise<{ status: number; body: unknown } | null> {
  try {
    const response = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
    });
    const text = await response.text();
    let body: unknown = null;
    try {
      body = text ? (JSON.parse(text) as unknown) : null;
    } catch {
      body = null;
    }
    return { status: response.status, body };
  } catch {
    return null;
  }
}

const ADD_CHILD_ERRORS: readonly AddChildError[] = [
  'invalid_input',
  'not_signed_in',
  'not_allowed',
  'limit_reached',
  'username_taken',
  'birth_date_out_of_range',
  'weak_pin',
  'not_configured',
  'unavailable',
];

export type AddChildResult = { ok: true; personId: string } | { ok: false; message: string; errors: FieldErrors };

/** Sends the checked form to the web route with the parent's own token. Only these six fields go. */
export async function addChild(fetchFn: FetchLike, url: string, token: string, input: AddChildInput): Promise<AddChildResult> {
  const answer = await postWithToken(fetchFn, url, token, {
    displayName: input.displayName,
    birthYear: input.birthYear,
    birthMonth: input.birthMonth,
    signInType: input.signInType,
    username: input.username,
    pin: input.pin,
  });
  if (answer === null) return { ok: false, message: ADD_CHILD_MESSAGES.failed, errors: {} };
  const personId = field(answer.body, 'personId');
  if (answer.status === 201 && typeof personId === 'string' && UUID.test(personId)) return { ok: true, personId };
  const error = field(answer.body, 'error');
  const code: AddChildError = typeof error === 'string' && (ADD_CHILD_ERRORS as readonly string[]).includes(error) ? (error as AddChildError) : 'unavailable';
  const hint = field(answer.body, 'hint');
  const message = addChildMessage(code, typeof hint === 'string' ? hint : null);
  if (code === 'birth_date_out_of_range') return { ok: false, message, errors: { birthMonth: message } };
  if (code === 'username_taken') return { ok: false, message, errors: { username: message } };
  if (code === 'weak_pin') return { ok: false, message, errors: { pin: message } };
  if (code === 'invalid_input') {
    const fields = field(answer.body, 'fields');
    const known = Array.isArray(fields) ? fields.filter((f): f is AddChildField => typeof f === 'string' && f in FIELD_MESSAGES) : [];
    if (known.length > 0) return { ok: false, message: FIELD_MESSAGES[known[0]!], errors: errorsFor(known) };
  }
  return { ok: false, message, errors: {} };
}

export const RESET_PIN_MESSAGES = {
  pin: ADD_CHILD_MESSAGES.pin,
  weakPin: ADD_CHILD_MESSAGES.weakPin,
  notAllowed: 'Only a parent can reset this PIN.',
  notConfigured: 'Resetting a PIN is not set up yet.',
  failed: "We couldn't change the PIN. Check your connection and try again.",
  historyNotSaved: 'The PIN is changed, but we couldn’t save it to the history.',
} as const;

export type ResetPinResult = { ok: true; message?: string } | { ok: false; message: string };

/** Resets a child's PIN through the existing route (DIP-S3.2 D-11; B-6). */
export async function resetChildPin(fetchFn: FetchLike, url: string, token: string, personId: string, pin: string): Promise<ResetPinResult> {
  if (!isValidPin(pin)) return { ok: false, message: RESET_PIN_MESSAGES.pin };
  const answer = await postWithToken(fetchFn, url, token, { personId, pin });
  if (answer === null) return { ok: false, message: RESET_PIN_MESSAGES.failed };
  if (answer.status === 204) return { ok: true };
  const error = field(answer.body, 'error');
  if (answer.status === 500 && error === 'history_not_saved') return { ok: true, message: RESET_PIN_MESSAGES.historyNotSaved };
  if (error === 'weak_pin') return { ok: false, message: RESET_PIN_MESSAGES.weakPin };
  if (error === 'not_allowed') return { ok: false, message: RESET_PIN_MESSAGES.notAllowed };
  if (error === 'not_configured') return { ok: false, message: RESET_PIN_MESSAGES.notConfigured };
  return { ok: false, message: RESET_PIN_MESSAGES.failed };
}

/** The after-save text (D-2). The PIN is never shown back. */
export const ADD_CHILD_TEXT = {
  title: 'Add a child',
  nameLabel: 'Name',
  birthMonthLabel: 'Birth month and year',
  year: 'Year',
  month: 'Month',
  signInLabel: 'How they sign in',
  usernamePin: 'Username and PIN',
  none: 'No app access',
  noneHelp: 'You run their budget for them.',
  usernameLabel: 'Username',
  pinLabel: '6-digit PIN',
  save: 'Add child',
  saving: 'Adding…',
  done: 'Done',
  giveThese: (name: string) => `Give ${name} these to sign in`,
  householdCode: 'Household code',
  username: 'Username',
  pinNote: 'Use the PIN you just chose. We don’t show it again.',
  addedNoAccess: (name: string) => `${name} is added. You can run their budget.`,
} as const;
