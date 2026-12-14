// Remove, restore, delete for good and hand off the owner role on People (S5.5; DIP-S5.5 B-2, B-3,
// D-2, D-3). Every decision the screen makes is here, so it can be tested without a phone. The
// database is the real gate: it refuses anyone who may not act, and removed_people() says who may
// be restored or deleted for good (an adult child, checked by age there). Hiding a button here is
// convenience only.
import type { PeopleManageAction } from '@ohh/shared';
import type { RpcClient } from './idle-settings';
import type { FetchLike } from './kid-sign-in';
import { PERSON_ROLES, type PersonRole } from './me';
import type { PersonRow } from './people';

export interface Viewer {
  role: PersonRole;
  isOwner: boolean;
}

export const PEOPLE_ADMIN_TEXT = {
  remove: 'Remove from household',
  removeConfirm: (name: string) => `${name} won’t be able to sign in. Their budget is kept, read-only. One place is freed.`,
  removeButton: (name: string) => `Remove ${name}`,
  makeOwner: 'Make account owner',
  ownerConfirm: (name: string) =>
    `${name} becomes the account owner. Only the owner can change privacy between parents and remove or restore parents.`,
  ownerButton: (name: string) => `Make ${name} owner`,
  removedHeading: 'Removed',
  restore: 'Restore',
  deleteForGood: 'Delete for good',
  deleteConfirm: (name: string) => `This deletes ${name}’s budget and everything in it.`,
  deleteContinue: 'Continue',
  deleteConfirmAgain: (name: string) => `Delete ${name} for good? This can’t be undone.`,
  deleteButton: (name: string) => `Delete ${name} for good`,
  cancel: 'Cancel',
  working: 'Saving…',
  tryAgain: 'Try again',
} as const;

export const PEOPLE_ADMIN_MESSAGES = {
  removed: (name: string) => `${name} is removed. Their budget is kept, read-only.`,
  restored: (name: string) => `${name} is back in the household.`,
  deleted: (name: string) => `${name} is deleted.`,
  ownerMoved: (name: string) => `${name} is now the account owner.`,
  removedNotBlocked: 'Removed, but their sign-in wasn’t blocked. Try again.',
  restoredNotUnblocked: 'Restored, but their sign-in wasn’t unblocked. Try again.',
  deletedSignInKept: (name: string) => `${name} is deleted. Their sign-in couldn’t be deleted, but it stays blocked.`,
  notAllowed: 'You can’t do this for this person.',
  noPlace: (name: string, hint: string | null) => `There’s no free place for ${name}. ${hint ? `${hint}.` : 'All 5 places are used.'}`,
  notConfigured: 'Removing people is not set up yet.',
  failed: 'Couldn’t reach Steward. Check your connection and try again.',
} as const;

/**
 * "Remove from household" shows to a parent on anyone but the owner; on another parent only for the
 * owner (B-2 a). The viewer's own row is never offered: the owner's row is the owner, and a parent
 * who is not the owner gets nothing on any parent.
 */
export function canRemove(viewer: Viewer | null, person: Pick<PersonRow, 'role' | 'isOwner'>): boolean {
  if (viewer === null || viewer.role !== 'parent' || person.isOwner) return false;
  return person.role !== 'parent' || viewer.isOwner;
}

/** "Make account owner" shows to the owner on another parent (AC2). */
export function canMakeOwner(viewer: Viewer | null, person: Pick<PersonRow, 'role' | 'isOwner'>): boolean {
  return viewer !== null && viewer.role === 'parent' && viewer.isOwner && person.role === 'parent' && !person.isOwner;
}

export interface RemovedPerson {
  id: string;
  displayName: string;
  role: PersonRole;
  canRestore: boolean;
  /** From the database (a child of 18 or over); the phone never works out an age. */
  canDelete: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toRemoved(value: unknown): RemovedPerson | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== 'string' || !UUID.test(row.id)) return null;
  if (typeof row.display_name !== 'string' || row.display_name.trim() === '') return null;
  if (typeof row.role !== 'string' || !(PERSON_ROLES as readonly string[]).includes(row.role)) return null;
  if (typeof row.can_restore !== 'boolean' || typeof row.can_delete !== 'boolean') return null;
  return { id: row.id, displayName: row.display_name, role: row.role as PersonRole, canRestore: row.can_restore, canDelete: row.can_delete };
}

/** The Removed list (parents only; empty for anyone else). Null when the answer can't be read. */
export async function loadRemoved(client: RpcClient): Promise<RemovedPerson[] | null> {
  try {
    const { data, error } = await client.rpc('removed_people');
    if (error || !Array.isArray(data)) return null;
    const rows: RemovedPerson[] = [];
    for (const value of data) {
      const row = toRemoved(value);
      if (row === null) return null;
      rows.push(row);
    }
    return rows;
  } catch {
    return null;
  }
}

/**
 * What a call came to. `retry` is true when the database step was saved but the sign-in step was not:
 * sending the same action again repeats only the sign-in step (the coordinator's note 1).
 */
export type AdminResult = { ok: true; message: string } | { ok: false; message: string; retry: boolean };

function field(body: unknown, name: string): unknown {
  return typeof body === 'object' && body !== null ? (body as Record<string, unknown>)[name] : undefined;
}

function successMessage(action: PeopleManageAction, name: string): string {
  if (action === 'remove') return PEOPLE_ADMIN_MESSAGES.removed(name);
  if (action === 'restore') return PEOPLE_ADMIN_MESSAGES.restored(name);
  return PEOPLE_ADMIN_MESSAGES.deleted(name);
}

/** Sends remove, restore or delete to the web route with the parent's own token. Only these two fields go. */
export async function managePerson(
  fetchFn: FetchLike,
  url: string,
  token: string,
  action: PeopleManageAction,
  person: { id: string; displayName: string },
): Promise<AdminResult> {
  let status: number;
  let body: unknown = null;
  try {
    const response = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ action, personId: person.id }),
    });
    status = response.status;
    const text = await response.text();
    try {
      body = text ? (JSON.parse(text) as unknown) : null;
    } catch {
      body = null;
    }
  } catch {
    return { ok: false, message: PEOPLE_ADMIN_MESSAGES.failed, retry: false };
  }
  if (status === 204) return { ok: true, message: successMessage(action, person.displayName) };
  const error = field(body, 'error');
  if (error === 'auth_retry' && action !== 'delete') {
    return { ok: false, message: action === 'remove' ? PEOPLE_ADMIN_MESSAGES.removedNotBlocked : PEOPLE_ADMIN_MESSAGES.restoredNotUnblocked, retry: true };
  }
  if (error === 'sign_in_not_deleted' && action === 'delete') return { ok: true, message: PEOPLE_ADMIN_MESSAGES.deletedSignInKept(person.displayName) };
  if (error === 'not_allowed') return { ok: false, message: PEOPLE_ADMIN_MESSAGES.notAllowed, retry: false };
  if (error === 'limit_reached') {
    const hint = field(body, 'hint');
    return { ok: false, message: PEOPLE_ADMIN_MESSAGES.noPlace(person.displayName, typeof hint === 'string' && hint !== '' ? hint : null), retry: false };
  }
  if (error === 'not_configured') return { ok: false, message: PEOPLE_ADMIN_MESSAGES.notConfigured, retry: false };
  return { ok: false, message: PEOPLE_ADMIN_MESSAGES.failed, retry: false };
}

/** Hands the owner role to another parent (AC2). The database checks who may and to whom. */
export async function handOffOwner(client: RpcClient, person: { id: string; displayName: string }): Promise<AdminResult> {
  try {
    const { error } = await client.rpc('hand_off_owner', { p_person_id: person.id });
    if (!error) return { ok: true, message: PEOPLE_ADMIN_MESSAGES.ownerMoved(person.displayName) };
    return { ok: false, message: error.code === '42501' ? PEOPLE_ADMIN_MESSAGES.notAllowed : PEOPLE_ADMIN_MESSAGES.failed, retry: false };
  } catch {
    return { ok: false, message: PEOPLE_ADMIN_MESSAGES.failed, retry: false };
  }
}
