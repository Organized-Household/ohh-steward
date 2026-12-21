import { WEB_BASE_URL, normalizeEmail, passwordBreaksRule, passwordTooLong } from './auth';
import type { AppEnv } from './env';
import { MAX_PERSON_NAME, birthMonthFromBody, type BirthMonth } from './people';

// Inviting a person by email (DIP-S5.1 D-4). Shared by the phone, the web routes and the accept page.

export const INVITE_PAGE_PATH = '/invite';
export const SEND_INVITE_PATH = '/api/people/send-invite';
export const LOOKUP_INVITE_PATH = '/api/invites/lookup';
export const ACCEPT_INVITE_PATH = '/api/invites/accept';
export const INVITE_DAYS = 7;

/** The roles an invite can carry. Parent and Other adult come from Invite an adult; Child only from Add a child (B-6). */
export const INVITE_ROLES = ['parent', 'other_adult', 'child'] as const;
export type InviteRole = (typeof INVITE_ROLES)[number];
export const ADULT_INVITE_ROLES = ['parent', 'other_adult'] as const;
export type AdultInviteRole = (typeof ADULT_INVITE_ROLES)[number];

export function isInviteRole(value: unknown): value is InviteRole {
  return typeof value === 'string' && (INVITE_ROLES as readonly string[]).includes(value);
}

/** 32 random bytes written base64url without padding (B-2). */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export function isInviteToken(value: unknown): value is string {
  return typeof value === 'string' && TOKEN.test(value);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/** The send-invite route on the web app of the same environment. */
export function sendInviteUrl(appEnv: AppEnv): string {
  return `${WEB_BASE_URL[appEnv]}${SEND_INVITE_PATH}`;
}

/** The link a person opens. The token is after #, so it never reaches a server log (B-2). */
export function inviteLink(appEnv: AppEnv, token: string): string {
  return `${WEB_BASE_URL[appEnv]}${INVITE_PAGE_PATH}#${token}`;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "December 20" for an expiry time, in the device's or server's own time. */
export function inviteEndDate(expiresAt: string): string {
  const date = new Date(expiresAt);
  if (Number.isNaN(date.getTime())) return '';
  return `${MONTHS[date.getMonth()]} ${date.getDate()}`;
}

export interface InviteShare {
  inviterName: string;
  householdName: string;
  link: string;
  expiresAt: string;
}

/** The text for the share sheet and the email (B-4). */
export function inviteShareText(share: InviteShare): string {
  return (
    `${share.inviterName} invited you to ${share.householdName} on Steward. ` +
    `Set your password here: ${share.link}. The link works once and ends on ${inviteEndDate(share.expiresAt)}.`
  );
}

export interface InviteInput {
  displayName: string;
  /** Lower-cased. */
  email: string;
  role: InviteRole;
  /** For a child, null for an adult (DIP-S5.7: month and year only). */
  birthYear: number | null;
  /** 1 to 12 for a child, null for an adult. */
  birthMonth: number | null;
}

export type InviteField = 'displayName' | 'email' | 'role' | 'birthMonth';
export type InviteCheck = { ok: true; value: InviteInput } | { ok: false; fields: InviteField[] };

/** The invite form, checked and normalized. The database checks everything again. */
export function checkInvite(raw: unknown): InviteCheck {
  const body = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const fields: InviteField[] = [];

  const displayName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
  if (displayName.length < 1 || displayName.length > MAX_PERSON_NAME) fields.push('displayName');

  const email = typeof body.email === 'string' ? normalizeEmail(body.email) : null;
  if (email === null) fields.push('email');

  const role = isInviteRole(body.role) ? body.role : null;
  if (role === null) fields.push('role');

  // A full birth date is refused for anyone (DIP-S5.7 B-4); an adult's month and year are dropped.
  let birth: BirthMonth | null = null;
  if (role === 'child') {
    birth = birthMonthFromBody(body);
    if (birth === null) fields.push('birthMonth');
  } else if ('birthDate' in body) {
    fields.push('birthMonth');
  }

  if (fields.length > 0 || email === null || role === null) return { ok: false, fields };
  return {
    ok: true,
    value: { displayName, email, role, birthYear: birth?.year ?? null, birthMonth: birth?.month ?? null },
  };
}

/** The new password on the accept page: present and within Auth's 72 bytes. Auth checks its strength. */
export function checkInvitePassword(password: unknown): 'missing' | 'too_long' | 'weak' | null {
  if (typeof password !== 'string' || password.length === 0) return 'missing';
  if (passwordTooLong(password)) return 'too_long';
  return passwordBreaksRule(password) ? 'weak' : null;
}

export const INVITE_MESSAGES = {
  limitFamily: 'All 7 places are used.',
  limitIndividual: 'This plan is for one person.',
  notAllowed: 'Only a parent can invite people.',
  alreadyMember: '{email} is already in your household.',
  emailInvalid: 'Enter a real email address.',
  nameInvalid: 'Enter a name, up to 60 characters.',
  birthMonthInvalid: 'Enter their birth month and year. A child must be under 18.',
  emailNotSetUp: "Email isn't set up yet. Share the link instead.",
  emailFailed: "We couldn't send the email. Share the link instead.",
  emailSent: 'Invite email sent to {email}.',
  inviteClosed: 'This invite has ended, was used, or was cancelled. Ask for a new one.',
  emailExists: 'This email already has a Steward account. Sign in instead.',
  alreadyInHousehold: 'This email already belongs to a household.',
  wrongAccount: 'You signed in with a different email. Sign in with {email}.',
  notMe: 'Nothing was changed. You can close this page.',
  failed: 'Something went wrong. Check your connection and try again.',
} as const;

/** A message with {email} filled in. */
export function withEmail(message: string, email: string): string {
  return message.replace('{email}', email);
}

export const ROLE_NAMES: Readonly<Record<InviteRole, string>> = {
  parent: 'Parent',
  other_adult: 'Other adult',
  child: 'Child',
};
