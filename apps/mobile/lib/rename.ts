// Edit a person's name (STEW-155; DIP-STEW-155 D-1, D-2, D-4 to D-6, B-1 (a), B-2 (b)). Every decision
// People and Preferences make about renaming is here, so it can be tested without a phone. The
// database is the real gate: rename_person() refuses anyone who may not rename that person. Hiding
// the button here is convenience only.
import type { RpcClient } from './idle-settings';
import { DISPLAY_NAME_MAX, type PersonRole } from './me';
import type { PersonRow } from './people';

/** The longest name, as in the people_display_name_length check. */
export const NAME_MAX = DISPLAY_NAME_MAX;

export const RENAME_TEXT = {
  editName: 'Edit name',
  label: 'Name',
  save: 'Save name',
  saving: 'Saving…',
  cancel: 'Cancel',
  sectionTitle: 'Your name',
  sectionHint: 'This is the name your family sees in Steward.',
} as const;

export const RENAME_MESSAGES = {
  saved: 'Name saved.',
  invalid: `Use 1 to ${NAME_MAX} characters.`,
  notAllowed: 'You can’t change this name.',
  failed: 'Couldn’t reach Steward. Check your connection and try again.',
} as const;

/** Who is looking at People: their person id, role and whether they own the household. */
export interface RenameViewer {
  personId: string;
  role: PersonRole;
  isOwner: boolean;
}

/**
 * "Edit name" on a People row (D-4), mirroring rename_person(): a parent renames themselves, and
 * anyone else in the household except the owner and other parents; the owner renames anyone. Only
 * parents open People, and parents are never under 18, so their own row always qualifies.
 */
export function canRename(viewer: RenameViewer | null, person: Pick<PersonRow, 'id' | 'role' | 'isOwner'>): boolean {
  if (viewer === null || viewer.role !== 'parent') return false;
  if (person.id === viewer.personId) return true;
  if (viewer.isOwner) return true;
  return !person.isOwner && person.role !== 'parent';
}

/** The caller's own person, for Preferences' "Your name" (D-5). */
export interface MyName {
  personId: string;
  displayName: string;
  isMinor: boolean;
}

/** Reads my_person() for the caller's id, name and whether they are under 18. Null on any doubt. */
export async function loadMyName(client: RpcClient): Promise<MyName | null> {
  try {
    const { data, error } = await client.rpc('my_person');
    if (error || !Array.isArray(data) || data.length !== 1) return null;
    const row = data[0] as Record<string, unknown> | null;
    if (!row || typeof row.person_id !== 'string' || typeof row.display_name !== 'string' || typeof row.is_minor !== 'boolean') return null;
    return { personId: row.person_id, displayName: row.display_name, isMinor: row.is_minor };
  } catch {
    return null;
  }
}

/** Whether Preferences shows "Your name": anyone signed in whose person loaded, children included. */
export function canEditOwnName(me: MyName | null): me is MyName {
  return me !== null;
}

/** The trimmed name, or null when it is empty or too long (the database checks the same, D-2). */
export function cleanName(typed: string): string | null {
  const name = typed.trim();
  return name.length >= 1 && Array.from(name).length <= NAME_MAX ? name : null;
}

export type RenameResult = { ok: true; name: string; message: string } | { ok: false; message: string };

/** Saves a name through rename_person(); the answer is the name the database stored. */
export async function renamePerson(client: RpcClient, personId: string, typed: string): Promise<RenameResult> {
  const name = cleanName(typed);
  if (name === null) return { ok: false, message: RENAME_MESSAGES.invalid };
  try {
    const { data, error } = await client.rpc('rename_person', { p_person: personId, p_name: name });
    if (error) {
      if (error.code === '22023') return { ok: false, message: RENAME_MESSAGES.invalid };
      if (error.code === '42501') return { ok: false, message: RENAME_MESSAGES.notAllowed };
      return { ok: false, message: RENAME_MESSAGES.failed };
    }
    return typeof data === 'string' && data !== '' ? { ok: true, name: data, message: RENAME_MESSAGES.saved } : { ok: false, message: RENAME_MESSAGES.failed };
  } catch {
    return { ok: false, message: RENAME_MESSAGES.failed };
  }
}
