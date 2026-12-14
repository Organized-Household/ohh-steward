// Invites on the phone (S5.1; DIP-S5.1 B-4, B-6, B-8, D-3, R-4, R-5). Every decision the screens make
// is here, so it can be tested without a phone. The database is the real gate: the invite functions
// refuse anyone but an active parent of the household. Hiding an action here is convenience only.
import {
  INVITE_MESSAGES,
  ROLE_NAMES,
  checkInvite,
  inviteEndDate,
  inviteLink,
  inviteShareText,
  isInviteRole,
  isInviteToken,
  withEmail,
  type AppEnv,
  type InviteField,
  type InviteInput,
  type InviteRole,
} from '@ohh/shared';
import type { RpcClient } from './idle-settings';
import type { FetchLike } from './kid-sign-in';

export const INVITE_ADULT_SCREEN_PATH = '/invite-adult';

export interface OpenInvite {
  id: string;
  displayName: string;
  role: InviteRole;
  email: string;
  expiresAt: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toInvite(value: unknown): OpenInvite | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== 'string' || !UUID.test(row.id)) return null;
  if (typeof row.display_name !== 'string' || row.display_name.trim() === '') return null;
  if (!isInviteRole(row.role) || typeof row.email !== 'string' || typeof row.expires_at !== 'string') return null;
  return { id: row.id, displayName: row.display_name, role: row.role, email: row.email, expiresAt: row.expires_at };
}

/** The household's open invites; empty for anyone but a parent (the database decides). Null on any odd answer. */
export async function loadInvites(client: RpcClient): Promise<OpenInvite[] | null> {
  try {
    const { data, error } = await client.rpc('household_invites');
    if (error || !Array.isArray(data)) return null;
    const invites: OpenInvite[] = [];
    for (const row of data) {
      const invite = toInvite(row);
      if (invite === null) return null;
      invites.push(invite);
    }
    return invites;
  } catch {
    return null;
  }
}

/** "{name} · Invited · {role} · ends {date}" (B-8). */
export function invitedLine(invite: OpenInvite): string {
  const ends = inviteEndDate(invite.expiresAt);
  return `Invited · ${ROLE_NAMES[invite.role]}${ends ? ` · ends ${ends}` : ''}`;
}

export const INVITE_TEXT = {
  title: 'Invite an adult',
  button: 'Invite an adult',
  nameLabel: 'Name',
  emailLabel: 'Email',
  roleLabel: 'Their role',
  parent: 'Parent',
  otherAdult: 'Other adult',
  parentHelp: 'Parents can see and manage the household.',
  otherAdultHelp: 'Other adults have their own budget.',
  next: 'Next',
  checkEmail: (email: string) => `Check the email: ${email}`,
  checkNote: 'Whoever opens the link with this email joins your household.',
  create: 'Create invite',
  creating: 'Creating…',
  edit: 'Change details',
  ready: (name: string) => `Invite ready for ${name}`,
  readyNote: 'The link works once and ends in 7 days.',
  sendEmail: 'Send invite email',
  sending: 'Sending…',
  shareLink: 'Share link',
  shareAgain: 'Share link again',
  sendAgain: 'Send again',
  cancelInvite: 'Cancel invite',
  cancelled: (name: string) => `${name}'s invite is cancelled.`,
  done: 'Done',
  invites: 'Invites',
  childEmail: 'Email',
  childEmailHelp: 'They get an invite link and sign in with their own email and password.',
  childEmailLabel: 'Their email',
  childInvite: 'Create invite',
} as const;

/** What the parent typed into Invite an adult. */
export interface AdultInviteForm {
  displayName: string;
  email: string;
  role: 'parent' | 'other_adult';
}

export type InviteErrors = Partial<Record<InviteField, string>>;

const FIELD_MESSAGES: Readonly<Record<InviteField, string>> = {
  displayName: INVITE_MESSAGES.nameInvalid,
  email: INVITE_MESSAGES.emailInvalid,
  role: INVITE_MESSAGES.failed,
  birthMonth: INVITE_MESSAGES.birthMonthInvalid,
};

function errorsFor(fields: readonly InviteField[]): InviteErrors {
  const errors: InviteErrors = {};
  for (const field of fields) errors[field] = FIELD_MESSAGES[field];
  return errors;
}

export function checkAdultInviteForm(form: AdultInviteForm): { ok: true; input: InviteInput } | { ok: false; errors: InviteErrors } {
  const check = checkInvite({ displayName: form.displayName, email: form.email, role: form.role });
  return check.ok ? { ok: true, input: check.value } : { ok: false, errors: errorsFor(check.fields) };
}

export function checkChildInviteForm(form: {
  displayName: string;
  email: string;
  birth: { year: number; month: number } | null;
}): { ok: true; input: InviteInput } | { ok: false; errors: InviteErrors } {
  const check = checkInvite({
    displayName: form.displayName,
    email: form.email,
    role: 'child',
    birthYear: form.birth?.year ?? null,
    birthMonth: form.birth?.month ?? null,
  });
  return check.ok ? { ok: true, input: check.value } : { ok: false, errors: errorsFor(check.fields) };
}

type RpcError = { message?: string; hint?: string } | null;

/** A database refusal in the screen's own words; nothing from the database is shown as is. */
export function inviteRefusalMessage(error: RpcError, email: string): { message: string; errors: InviteErrors } {
  switch (error?.message) {
    case 'limit_reached':
      return {
        message: error.hint === 'This plan is for one person' ? INVITE_MESSAGES.limitIndividual : INVITE_MESSAGES.limitFamily,
        errors: {},
      };
    case 'not_allowed':
      return { message: INVITE_MESSAGES.notAllowed, errors: {} };
    case 'already_member':
      return { message: withEmail(INVITE_MESSAGES.alreadyMember, email), errors: { email: withEmail(INVITE_MESSAGES.alreadyMember, email) } };
    case 'email_invalid':
      return { message: INVITE_MESSAGES.emailInvalid, errors: { email: INVITE_MESSAGES.emailInvalid } };
    case 'name_out_of_range':
      return { message: INVITE_MESSAGES.nameInvalid, errors: { displayName: INVITE_MESSAGES.nameInvalid } };
    case 'birth_date_out_of_range':
    case 'details_missing':
      return { message: INVITE_MESSAGES.birthMonthInvalid, errors: { birthMonth: INVITE_MESSAGES.birthMonthInvalid } };
    default:
      return { message: INVITE_MESSAGES.failed, errors: {} };
  }
}

export interface MadeLink {
  inviteId: string;
  token: string;
  expiresAt: string;
}

export type CreateInviteResult = ({ ok: true } & MadeLink) | { ok: false; message: string; errors: InviteErrors };

function firstRow(data: unknown): Record<string, unknown> | null {
  const row = Array.isArray(data) ? data[0] : data;
  return typeof row === 'object' && row !== null ? (row as Record<string, unknown>) : null;
}

/** create_invite with the parent's own sign-in (R-4). The token comes back once and is not kept. */
export async function createInvite(client: RpcClient, input: InviteInput): Promise<CreateInviteResult> {
  try {
    const { data, error } = await client.rpc('create_invite', {
      p_display_name: input.displayName,
      p_role: input.role,
      p_birth_year: input.birthYear,
      p_birth_month: input.birthMonth,
      p_email: input.email,
    });
    if (error) return { ok: false, ...inviteRefusalMessage(error as RpcError, input.email) };
    const row = firstRow(data);
    if (row === null || typeof row.invite_id !== 'string' || !isInviteToken(row.token) || typeof row.expires_at !== 'string') {
      return { ok: false, message: INVITE_MESSAGES.failed, errors: {} };
    }
    return { ok: true, inviteId: row.invite_id, token: row.token, expiresAt: row.expires_at };
  } catch {
    return { ok: false, message: INVITE_MESSAGES.failed, errors: {} };
  }
}

export type RenewResult = { ok: true; token: string; expiresAt: string } | { ok: false; message: string };

/** A new link for an open invite; the old one stops working (B-2). */
export async function renewInvite(client: RpcClient, inviteId: string): Promise<RenewResult> {
  try {
    const { data, error } = await client.rpc('renew_invite_token', { p_invite_id: inviteId });
    if (error) {
      const message = (error as RpcError)?.message;
      return { ok: false, message: message === 'not_allowed' ? INVITE_MESSAGES.notAllowed : message === 'invite_closed' ? INVITE_MESSAGES.inviteClosed : INVITE_MESSAGES.failed };
    }
    const row = firstRow(data);
    if (row === null || !isInviteToken(row.token) || typeof row.expires_at !== 'string') return { ok: false, message: INVITE_MESSAGES.failed };
    return { ok: true, token: row.token, expiresAt: row.expires_at };
  } catch {
    return { ok: false, message: INVITE_MESSAGES.failed };
  }
}

export async function cancelInvite(client: RpcClient, inviteId: string): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const { error } = await client.rpc('cancel_invite', { p_invite_id: inviteId });
    if (!error) return { ok: true };
    const message = (error as RpcError)?.message;
    return { ok: false, message: message === 'not_allowed' ? INVITE_MESSAGES.notAllowed : message === 'invite_closed' ? INVITE_MESSAGES.inviteClosed : INVITE_MESSAGES.failed };
  } catch {
    return { ok: false, message: INVITE_MESSAGES.failed };
  }
}

export type SendResult = { sent: boolean; message: string; offerShare: boolean; linkChanged: boolean };

/**
 * The invite email through the web route with the parent's token (B-3, R-5). The route makes a new
 * link before it sends, so linkChanged says whether a link shared earlier may have stopped working.
 * "Sent" only when the route says so.
 */
export async function sendInviteEmail(fetchFn: FetchLike, url: string, token: string, invite: { id: string; email: string }): Promise<SendResult> {
  let status: number;
  let body: Record<string, unknown> = {};
  try {
    const response = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ inviteId: invite.id }),
    });
    status = response.status;
    const parsed: unknown = await response.json().catch(() => ({}));
    if (typeof parsed === 'object' && parsed !== null) body = parsed as Record<string, unknown>;
  } catch {
    return { sent: false, message: INVITE_MESSAGES.emailFailed, offerShare: true, linkChanged: true };
  }
  if (status === 200 && body.sent === true) {
    return { sent: true, message: withEmail(INVITE_MESSAGES.emailSent, invite.email), offerShare: false, linkChanged: true };
  }
  // Refused before a new link was made: the link shared earlier still works.
  if (status === 503 && body.error === 'not_configured') return { sent: false, message: INVITE_MESSAGES.emailNotSetUp, offerShare: true, linkChanged: false };
  if (status === 403) return { sent: false, message: INVITE_MESSAGES.notAllowed, offerShare: false, linkChanged: false };
  if (status === 410) return { sent: false, message: INVITE_MESSAGES.inviteClosed, offerShare: false, linkChanged: false };
  if (status === 400 || status === 401) return { sent: false, message: INVITE_MESSAGES.failed, offerShare: true, linkChanged: false };
  return { sent: false, message: INVITE_MESSAGES.emailFailed, offerShare: true, linkChanged: true };
}

/** The share sheet's message (B-4). */
export function shareMessage(appEnv: AppEnv, made: { token: string; expiresAt: string }, inviterName: string, householdName: string): string {
  return inviteShareText({ inviterName, householdName, link: inviteLink(appEnv, made.token), expiresAt: made.expiresAt });
}

/** Places used: active people plus open invites (B-1). */
export function placesUsed(people: number, invites: number): number {
  return people + invites;
}
