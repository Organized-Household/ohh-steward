// Logins a parent makes (S3.7; DIP-S3.7 D-5). Calls the four web routes and reads their fixed
// answers, kept apart from the screens so it can be tested without a phone. The phone never holds
// the secret key or anyone's hidden address; the temporary password lives only in screen state.
import {
  addAdultMessage,
  checkAddAdult,
  MEMBER_MESSAGES,
  normalizeHouseholdCode,
  normalizeUsername,
  type AddAdultError,
  type AddAdultField,
  type AdultRole,
  type MemberLogin,
  type MemberSignInResult,
} from '@ohh/shared';
import type { FetchLike } from './kid-sign-in';
import type { PersonRow } from './people';

export const ADD_ADULT_SCREEN_PATH = '/add-adult';

export const ADD_ADULT_TEXT = {
  title: 'Add an adult',
  button: 'Add an adult',
  nameLabel: 'Name',
  roleLabel: 'Their role',
  parent: 'Parent',
  otherAdult: 'Other adult',
  parentHelp: 'Parents can see and manage the household.',
  otherAdultHelp: 'Other adults have their own budget.',
  usernameLabel: 'Username',
  usernameHelp: '3 to 20 letters, numbers or _. They sign in with it and the household code.',
  save: 'Add and make their login',
  saving: 'Adding…',
  ready: (name: string) => `Login ready for ${name}`,
  householdCode: 'Household code',
  username: 'Username',
  temporaryPassword: 'Temporary password',
  shownOnlyNow: MEMBER_MESSAGES.shownOnlyNow,
  done: 'Done',
  nameError: 'Enter a name of 1 to 40 characters.',
  usernameError: 'Use 3 to 20 letters, numbers or _.',
  addedWithoutDetails: 'They were added, but we couldn’t show their login. The account owner can give them a new one with Reset password.',
} as const;

/** The ?only= value People passes when just one adult role has room; anything else offers both. */
export function adultRoleOnly(value: unknown): 'parent' | 'other_adult' | null {
  return value === 'parent' || value === 'other_adult' ? value : null;
}

export const RESET_PASSWORD_TEXT = {
  button: 'Reset password',
  confirm: (name: string) => `Give ${name} a new temporary password? Their current password stops working at once.`,
  yes: 'Reset password',
  cancel: 'Cancel',
  working: 'Resetting…',
  resetWithoutDetails: 'The password was reset, but we couldn’t show the new one. Try Reset password again.',
} as const;

export const FIRST_PASSWORD_TEXT = {
  title: 'Set your own password',
  intro: 'Choose a password only you know. You’ll use it with your username from now on.',
  newPassword: 'New password',
  repeat: 'Type it again',
  emailLabel: 'Email (optional)',
  emailRepeat: 'Type the email again',
  emailHelp: 'Only for resetting your own password. Leave both empty if you prefer.',
  save: 'Save and sign in',
  saving: 'Saving…',
  back: 'Back to sign in',
} as const;

export type PhoneMemberSignInResult =
  | MemberSignInResult
  | { kind: 'invalid_code' }
  | { kind: 'invalid_username' }
  | { kind: 'secret_missing' };

function field(body: unknown, name: string): unknown {
  return typeof body === 'object' && body !== null ? (body as Record<string, unknown>)[name] : undefined;
}

async function post(fetchFn: FetchLike, url: string, payload: unknown, token?: string): Promise<{ status: number; body: unknown } | null> {
  try {
    const response = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(payload),
    });
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as unknown) : null };
  } catch {
    return null;
  }
}

/** A sign-in or first-password answer, read the same way for both routes. */
function readSignIn(answer: { status: number; body: unknown } | null): MemberSignInResult {
  if (answer === null) return { kind: 'failed' };
  const { status, body } = answer;
  const error = field(body, 'error');
  if (status === 200) {
    const accessToken = field(body, 'accessToken');
    const refreshToken = field(body, 'refreshToken');
    const expiresAt = field(body, 'expiresAt');
    if (typeof accessToken === 'string' && typeof refreshToken === 'string' && typeof expiresAt === 'number') {
      return { kind: 'signed_in', accessToken, refreshToken, expiresAt };
    }
    return { kind: 'failed' };
  }
  if (status === 409 && error === 'password_change_required') return { kind: 'password_change_required' };
  if (status === 401 && error === 'wrong_credentials') return { kind: 'wrong_credentials' };
  if (status === 400 && error === 'invalid_input') return { kind: 'invalid_input' };
  if (status === 400 && error === 'weak_password') return { kind: 'weak_password' };
  if (status === 400 && error === 'same_password') return { kind: 'same_password' };
  if (status === 409 && error === 'email_exists') return { kind: 'email_exists' };
  if (status === 409 && error === 'not_needed') return { kind: 'not_needed' };
  if (status === 429 && error === 'paused') {
    const pausedUntil = field(body, 'pausedUntil');
    return typeof pausedUntil === 'string' ? { kind: 'paused', pausedUntil } : { kind: 'too_many_tries' };
  }
  if (status === 429) return { kind: 'too_many_tries' };
  if (status === 503 && error === 'not_configured') return { kind: 'not_configured' };
  return { kind: 'failed' };
}

export interface UsernameSignInInput {
  householdCode: string;
  username: string;
  /** The PIN or the password, as typed. */
  secret: string;
}

/** Username sign-in for a child (PIN) or an adult (password); the server works out which (B-4). */
export async function signInWithUsernameSecret(fetchFn: FetchLike, url: string, input: UsernameSignInInput): Promise<PhoneMemberSignInResult> {
  const householdCode = normalizeHouseholdCode(input.householdCode);
  if (householdCode === null) return { kind: 'invalid_code' };
  const username = normalizeUsername(input.username);
  if (username === null) return { kind: 'invalid_username' };
  if (input.secret === '') return { kind: 'secret_missing' };
  return readSignIn(await post(fetchFn, url, { householdCode, username, secret: input.secret }));
}

export interface FirstPasswordInput {
  householdCode: string;
  username: string;
  temporaryPassword: string;
  newPassword: string;
  /** Empty for none (B-5). */
  email: string;
}

/** Set your own password (D-2, D-4): on success the answer carries a fresh session. */
export async function setFirstPassword(fetchFn: FetchLike, url: string, input: FirstPasswordInput): Promise<MemberSignInResult> {
  const email = input.email.trim();
  return readSignIn(
    await post(fetchFn, url, {
      householdCode: input.householdCode,
      username: input.username,
      temporaryPassword: input.temporaryPassword,
      newPassword: input.newPassword,
      ...(email === '' ? {} : { email }),
    }),
  );
}

export interface AddAdultForm {
  displayName: string;
  role: AdultRole;
  username: string;
}

export type AddAdultErrors = Partial<Record<AddAdultField, string>>;

export type LoginResult = { ok: true; login: MemberLogin } | { ok: false; message: string; errors: AddAdultErrors };

function toLogin(body: unknown): MemberLogin | null {
  const householdCode = field(body, 'householdCode');
  const username = field(body, 'username');
  const temporaryPassword = field(body, 'temporaryPassword');
  if (typeof householdCode !== 'string' || typeof username !== 'string' || typeof temporaryPassword !== 'string') return null;
  return { householdCode, username, temporaryPassword };
}

/** The form's own check, before anything is sent. */
export function checkAddAdultForm(form: AddAdultForm): { ok: true } | { ok: false; errors: AddAdultErrors } {
  const checked = checkAddAdult(form);
  if (checked.ok) return { ok: true };
  const errors: AddAdultErrors = {};
  if (checked.fields.includes('displayName')) errors.displayName = ADD_ADULT_TEXT.nameError;
  if (checked.fields.includes('username')) errors.username = ADD_ADULT_TEXT.usernameError;
  return { ok: false, errors };
}

const ADD_ERRORS: readonly AddAdultError[] = ['invalid_input', 'not_signed_in', 'not_allowed', 'limit_reached', 'username_taken', 'not_configured', 'unavailable'];

/** Add an adult (D-4): the login comes back once, to show and share in person (B-3). */
export async function addAdult(fetchFn: FetchLike, url: string, token: string, form: AddAdultForm): Promise<LoginResult> {
  const checked = checkAddAdultForm(form);
  if (!checked.ok) return { ok: false, message: '', errors: checked.errors };
  const answer = await post(fetchFn, url, { displayName: form.displayName.trim(), role: form.role, username: form.username }, token);
  if (answer === null) return { ok: false, message: MEMBER_MESSAGES.addFailed, errors: {} };
  if (answer.status === 200) {
    const login = toLogin(answer.body);
    return login ? { ok: true, login } : { ok: false, message: ADD_ADULT_TEXT.addedWithoutDetails, errors: {} };
  }
  const error = field(answer.body, 'error');
  if (error === 'added_without_details') return { ok: false, message: ADD_ADULT_TEXT.addedWithoutDetails, errors: {} };
  const known = ADD_ERRORS.find((value) => value === error) ?? 'unavailable';
  const hint = field(answer.body, 'hint');
  const message = addAdultMessage(known, typeof hint === 'string' ? hint : null);
  return { ok: false, message, errors: known === 'username_taken' ? { username: message } : {} };
}

/** Reset an adult's password (owner only, B-2): a new temporary password, shown once. */
export async function resetMemberPassword(fetchFn: FetchLike, url: string, token: string, personId: string): Promise<LoginResult> {
  const answer = await post(fetchFn, url, { personId }, token);
  if (answer === null) return { ok: false, message: MEMBER_MESSAGES.resetFailed, errors: {} };
  if (answer.status === 200) {
    const login = toLogin(answer.body);
    return login ? { ok: true, login } : { ok: false, message: RESET_PASSWORD_TEXT.resetWithoutDetails, errors: {} };
  }
  const error = field(answer.body, 'error');
  if (error === 'reset_without_details') return { ok: false, message: RESET_PASSWORD_TEXT.resetWithoutDetails, errors: {} };
  if (error === 'not_allowed') return { ok: false, message: MEMBER_MESSAGES.resetNotAllowed, errors: {} };
  if (error === 'not_configured') return { ok: false, message: MEMBER_MESSAGES.notConfigured, errors: {} };
  return { ok: false, message: MEMBER_MESSAGES.resetFailed, errors: {} };
}

/** Reset password shows for the owner on another adult with a username login (B-2); the server checks again. */
export function canResetPassword(viewer: { role: string; isOwner: boolean } | null, person: Pick<PersonRow, 'role' | 'signInType' | 'isOwner'>): boolean {
  return viewer !== null && viewer.role === 'parent' && viewer.isOwner && !person.isOwner && person.role !== 'child' && person.signInType === 'username_password';
}
