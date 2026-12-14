// Delete my account and owner hand-off (S3.4; DIP-S3.4 B-1, B-2, B-3, D-4). Every decision the
// Delete account page makes is here, so it can be tested without a phone. The database is the real
// gate: delete_my_account() acts only on the caller, makes the owner hand off first and refuses
// every other target. Hiding a choice here is convenience only.
import type { FetchLike } from './kid-sign-in';
import { loadMe, type Me } from './me';
import { loadPeople, type PeopleClient, type PersonRow, type Plan } from './people';

export const DELETE_ACCOUNT_PATH = '/delete-account';

export const DELETE_ACCOUNT_TEXT = {
  title: 'Delete account',
  settingsButton: 'Delete account',
  intro: 'Your account, your personal budget and everything in it are deleted for good. This can’t be undone.',
  deleteMine: 'Delete my account',
  confirm: 'Delete your account for good? Your budget and everything in it go too. This can’t be undone.',
  deleteForGood: 'Delete for good',
  cancel: 'Cancel',
  working: 'Deleting…',
  ownerIntro: 'You’re the account owner. Choose a parent to become the owner, then your account is deleted.',
  pickHeading: 'New account owner',
  handOff: 'Hand off and delete',
  handOffConfirm: (name: string) =>
    `${name} becomes the account owner, then your account, your budget and everything in it are deleted for good. This can’t be undone.`,
  // B-1 (a): shown, not pressable, until S3.5 builds it.
  household: 'Delete the whole household',
  comingSoon: 'Coming soon',
  lastParent:
    'You’re the only parent, so your account can’t be deleted on its own: the household needs a parent. To leave, the whole household has to be deleted. That’s coming soon.',
  loadFailed: 'Couldn’t load this page. Check your connection and try again.',
  tryAgain: 'Try again',
} as const;

/** DIP-STEW-143 D-6: the last parent's page on an Individual plan says "account" (DIP-STEW-142 D-1). */
export const INDIVIDUAL_DELETE_TEXT = {
  household: 'Delete my account and everything in it',
  lastParent: 'You’re the only person on this account, so deleting it deletes everything in it. That’s coming soon.',
} as const;

/** The last parent's words for this plan; Family keeps today's. */
export function lastParentTextFor(plan: Plan): { household: string; lastParent: string } {
  return plan === 'individual' ? INDIVIDUAL_DELETE_TEXT : { household: DELETE_ACCOUNT_TEXT.household, lastParent: DELETE_ACCOUNT_TEXT.lastParent };
}

export const DELETE_ACCOUNT_MESSAGES = {
  notAllowed: 'Your account can’t be deleted this way. Ask the account owner.',
  handOffRequired: 'Choose a parent to become the account owner first.',
  notConfigured: 'Deleting accounts is not set up yet.',
  failed: 'Couldn’t reach Steward. Check your connection and try again.',
  // B-2 (a): the data is gone, the sign-in is not; the next try finishes it.
  signInKept:
    'Your account is deleted. Your sign-in couldn’t be removed yet; sign in and open Delete account again to finish it.',
} as const;

export interface ParentChoice {
  id: string;
  displayName: string;
}

/** What the page offers: delete for anyone but the owner, hand-off for an owner with another parent, nothing for the last parent. */
export type DeleteView = { kind: 'self' } | { kind: 'hand-off'; parents: ParentChoice[] } | { kind: 'last-parent'; plan: Plan };

/** The other active parents an owner can hand off to (household_people lists active people only). */
export function handOffChoices(people: readonly Pick<PersonRow, 'id' | 'displayName' | 'role' | 'isOwner'>[]): ParentChoice[] {
  return people
    .filter((person) => person.role === 'parent' && !person.isOwner)
    .map((person) => ({ id: person.id, displayName: person.displayName }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/** The page for this viewer. `people` and `plan` are only read for the owner (the plan words the last parent's page). */
export function deleteViewFor(
  me: Pick<Me, 'role' | 'isOwner'>,
  people: readonly Pick<PersonRow, 'id' | 'displayName' | 'role' | 'isOwner'>[],
  plan: Plan = 'family',
): DeleteView {
  if (!(me.role === 'parent' && me.isOwner)) return { kind: 'self' };
  const parents = handOffChoices(people);
  return parents.length > 0 ? { kind: 'hand-off', parents } : { kind: 'last-parent', plan };
}

/** Reads who the viewer is, and for the owner the household's people; null when either can't be read. */
export async function loadDeleteView(client: PeopleClient): Promise<DeleteView | null> {
  const me = await loadMe(client);
  if (me.status !== 'ok') return null;
  if (!(me.me.role === 'parent' && me.me.isOwner)) return { kind: 'self' };
  const people = await loadPeople(client);
  if (people.status !== 'ok') return null;
  return deleteViewFor(me.me, people.people, people.plan);
}

/** The request body: {} or { handOffTo }. Never whose account goes; the server takes that from the token. */
export function deleteAccountBody(handOffTo: string | null): Record<string, string> {
  return handOffTo === null ? {} : { handOffTo };
}

/** What a delete came to. `deleted` means the phone signs out now. */
export type DeleteResult =
  | { status: 'deleted' }
  | { status: 'deleted-sign-in-kept'; message: string }
  | { status: 'failed'; message: string };

type Answer = { status: number; error: string | null } | null;

async function send(fetchFn: FetchLike, url: string, token: string, handOffTo: string | null): Promise<Answer> {
  try {
    const response = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(deleteAccountBody(handOffTo)),
    });
    let error: string | null = null;
    try {
      const text = await response.text();
      const body = text ? (JSON.parse(text) as unknown) : null;
      const value = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).error : undefined;
      error = typeof value === 'string' ? value : null;
    } catch {
      error = null;
    }
    return { status: response.status, error };
  } catch {
    return null;
  }
}

/**
 * Deletes the caller's own account through the web route. When the data went but the sign-in did not
 * (sign_in_not_deleted), it tries once more at once (B-2 a): the route then finishes the sign-in. A
 * 401 on that retry means the sign-in is already gone.
 */
export async function deleteMyAccount(fetchFn: FetchLike, url: string, token: string, handOffTo: string | null): Promise<DeleteResult> {
  const first = await send(fetchFn, url, token, handOffTo);
  if (first === null) return { status: 'failed', message: DELETE_ACCOUNT_MESSAGES.failed };
  if (first.status === 204) return { status: 'deleted' };
  if (first.error === 'sign_in_not_deleted') {
    const again = await send(fetchFn, url, token, handOffTo);
    if (again !== null && (again.status === 204 || again.status === 401)) return { status: 'deleted' };
    return { status: 'deleted-sign-in-kept', message: DELETE_ACCOUNT_MESSAGES.signInKept };
  }
  if (first.error === 'hand_off_required') return { status: 'failed', message: DELETE_ACCOUNT_MESSAGES.handOffRequired };
  if (first.error === 'not_allowed') return { status: 'failed', message: DELETE_ACCOUNT_MESSAGES.notAllowed };
  if (first.error === 'not_configured') return { status: 'failed', message: DELETE_ACCOUNT_MESSAGES.notConfigured };
  return { status: 'failed', message: DELETE_ACCOUNT_MESSAGES.failed };
}
