// The "Privacy between parents" card on People (S5.3; DIP-S5.3 B-1 a, D-1, D-2, D-3). Every decision
// the card makes is here, so it can be tested without a phone. The database is the real gate: only
// the household's owner may change parent_visibility (S2.4 households_owner_update), the trigger
// writes the other parent's notice (S2.3) and the audit trigger writes the history entry (S2.6).
// Hiding the button from anyone else is convenience only.
import type { PersonRole } from './me';
import type { PersonRow } from './people';

export const VISIBILITY_TEXT = {
  heading: 'Privacy between parents',
  stateOn: 'Parents see each other’s personal budgets.',
  stateOff: 'Parents don’t see each other’s personal budgets.',
  stopSharing: 'Stop sharing between parents',
  shareAgain: 'Share between parents again',
  confirmStop: 'Stop sharing',
  confirmShare: 'Share again',
  cancel: 'Cancel',
  saving: 'Saving…',
  ownerOnly: 'Only the account owner can change this.',
  failed: 'Couldn’t change this. Check your connection and try again.',
  savedOff: 'Parents no longer see each other’s personal budgets.',
  savedOn: 'Parents see each other’s personal budgets again.',
  noOtherParent: 'No other parent is in the household yet.',
} as const;

/** What the viewer gets (D-1): nothing for a child or other adult, read-only for a parent, the button for the owner. */
export type VisibilityCardMode = 'hidden' | 'read-only' | 'owner';

export function visibilityCardMode(viewer: { role: PersonRole; isOwner: boolean } | null): VisibilityCardMode {
  if (viewer === null || viewer.role !== 'parent') return 'hidden';
  return viewer.isOwner ? 'owner' : 'read-only';
}

export function stateLine(parentVisibility: boolean): string {
  return parentVisibility ? VISIBILITY_TEXT.stateOn : VISIBILITY_TEXT.stateOff;
}

/** The button names what it does (B-1 a). */
export function changeButtonLabel(parentVisibility: boolean): string {
  return parentVisibility ? VISIBILITY_TEXT.stopSharing : VISIBILITY_TEXT.shareAgain;
}

export function confirmButtonLabel(parentVisibility: boolean): string {
  return parentVisibility ? VISIBILITY_TEXT.confirmStop : VISIBILITY_TEXT.confirmShare;
}

export function savedMessage(parentVisibility: boolean): string {
  return parentVisibility ? VISIBILITY_TEXT.savedOn : VISIBILITY_TEXT.savedOff;
}

/**
 * Who gets the notice, as the owner reads it (D-2): the display name of the one other active
 * parent, "the other parents" for two or more, null for none. Only display names, never an email.
 */
export function otherParentsName(people: readonly Pick<PersonRow, 'role' | 'isOwner' | 'displayName'>[]): string | null {
  const others = people.filter((person) => person.role === 'parent' && !person.isOwner);
  if (others.length === 0) return null;
  return others.length === 1 ? (others[0]?.displayName ?? null) : 'the other parents';
}

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The confirm question for the change from the current value (D-2). */
export function confirmText(parentVisibility: boolean, other: string | null): string {
  if (parentVisibility) {
    const who = other === null ? 'Parents won’t' : `You and ${other} won’t`;
    const notice = other === null ? VISIBILITY_TEXT.noOtherParent : `${capitalized(other)} will get a notice.`;
    return `Stop sharing personal budgets between parents? ${who} see each other’s personal budgets. The household budget stays shared. ${notice}`;
  }
  const who = other === null ? 'Parents will' : `You and ${other} will`;
  const notice = other === null ? VISIBILITY_TEXT.noOtherParent : `${capitalized(other)} will get a notice.`;
  return `Share personal budgets between parents again? ${who} see each other’s personal budgets. ${notice}`;
}

type UpdateAnswer = { data: unknown; error: unknown };

export interface VisibilityClient {
  from(table: 'households'): {
    update(values: { parent_visibility: boolean }): {
      eq(column: 'id', value: string): {
        select(columns: 'parent_visibility'): PromiseLike<UpdateAnswer>;
      };
    };
  };
}

export type VisibilitySaveResult = { ok: true; parentVisibility: boolean } | { ok: false; message: string };

function errorCode(error: unknown): unknown {
  return typeof error === 'object' && error !== null ? (error as Record<string, unknown>).code : undefined;
}

/**
 * Saves the new value for this household (D-2, D-3). A refusal (42501) and an answer with no row
 * both mean the database did not let this person change it; anything else unexpected is a failure.
 */
export async function setParentVisibility(client: VisibilityClient, householdId: string, next: boolean): Promise<VisibilitySaveResult> {
  try {
    const { data, error } = await client.from('households').update({ parent_visibility: next }).eq('id', householdId).select('parent_visibility');
    if (error) return { ok: false, message: errorCode(error) === '42501' ? VISIBILITY_TEXT.ownerOnly : VISIBILITY_TEXT.failed };
    if (!Array.isArray(data)) return { ok: false, message: VISIBILITY_TEXT.failed };
    if (data.length === 0) return { ok: false, message: VISIBILITY_TEXT.ownerOnly };
    const saved = (data[0] as Record<string, unknown> | null)?.parent_visibility;
    if (data.length !== 1 || saved !== next) return { ok: false, message: VISIBILITY_TEXT.failed };
    return { ok: true, parentVisibility: saved };
  } catch {
    return { ok: false, message: VISIBILITY_TEXT.failed };
  }
}
