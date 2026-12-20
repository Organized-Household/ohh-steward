// Change a child's birth month and year (STEW-174; DIP-STEW-174 D-3 to D-7, B-1 (a), B-2 (a), B-3 (a)).
// On People, a parent's Edit on a child's row also has Month and Year boxes. They start empty,
// because the app never reads a birth month back (B-3 (a)): the parent fills them only to change it.
// The database is the real gate: change_child_birth_month() refuses a grown child who has signed in,
// anyone but a parent, and a month Add child would refuse. Every decision People makes is here.
import { ADD_CHILD_MESSAGES, birthMonthFromParts, type BirthMonth } from '@ohh/shared';
import type { RpcClient } from './idle-settings';
import type { PersonRole } from './me';

export const CHILD_BIRTH_TEXT = {
  label: 'Birth month and year',
  hint: 'Leave these empty to keep the birth month as it is.',
  month: 'Month',
  year: 'Year',
  edit: 'Edit',
  save: 'Save',
} as const;

export const CHILD_BIRTH_MESSAGES = {
  saved: 'Birth month saved.',
  savedBoth: 'Name and birth month saved.',
  incomplete: ADD_CHILD_MESSAGES.birthMonth,
  range: ADD_CHILD_MESSAGES.birthMonthRange,
  notAllowed: 'You can’t change this birth month: they’re 18 or older and have signed in.',
  failed: 'Couldn’t reach Steward. Check your connection and try again.',
  // D-7 and the reviewer's note: the name saved, the month didn't; the boxes keep what was typed.
  nameOnly: (problem: string) => `Name saved. The birth month wasn’t saved: ${problem}`,
} as const;

/** A parent sees the Month and Year boxes on a child's row (B-1 (a)); the database checks the rest. */
export function canChangeBirthMonth(viewerRole: PersonRole | 'loading' | null, person: { role: PersonRole }): boolean {
  return viewerRole === 'parent' && person.role === 'child';
}

export type BirthEntry = { change: false } | { change: true; value: BirthMonth } | { change: null; message: string };

/** Both boxes empty: no change. Both filled with a real month: that month. Anything else: a message. */
export function birthEntry(year: string, month: string): BirthEntry {
  if (year.trim() === '' && month.trim() === '') return { change: false };
  const value = birthMonthFromParts(year, month);
  return value === null ? { change: null, message: CHILD_BIRTH_MESSAGES.incomplete } : { change: true, value };
}

export type BirthResult = { ok: true; message: string } | { ok: false; message: string };

/** Saves the month through change_child_birth_month(). */
export async function changeChildBirthMonth(client: RpcClient, personId: string, value: BirthMonth): Promise<BirthResult> {
  try {
    const { error } = await client.rpc('change_child_birth_month', { p_person: personId, p_year: value.year, p_month: value.month });
    if (!error) return { ok: true, message: CHILD_BIRTH_MESSAGES.saved };
    if (error.code === '22023') return { ok: false, message: CHILD_BIRTH_MESSAGES.range };
    if (error.code === '42501') return { ok: false, message: CHILD_BIRTH_MESSAGES.notAllowed };
    return { ok: false, message: CHILD_BIRTH_MESSAGES.failed };
  } catch {
    return { ok: false, message: CHILD_BIRTH_MESSAGES.failed };
  }
}
