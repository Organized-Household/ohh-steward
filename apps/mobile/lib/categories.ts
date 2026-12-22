// Household categories (S5.4; DIP-S5.4 D-1 to D-6). One list for the whole household, used by
// every budget. Parents add, rename and delete; delete only sets deleted_at, so past spending
// keeps its label. The database is the real gate (S2.4 rules and the live-name index); the phone
// checks names first so most mistakes are answered without a call, and maps the database's
// refusals to the same plain messages. Every decision the screen makes is here. S5.5 (DIP-S5.5
// B-1 a) adds the Deleted list and Restore: a parent clears deleted_at under the same S2.4 rules.
// STEW-149 (DIP-STEW-149 D-5): each category is Money out (the default) or Money in; a parent picks
// it when adding and can change it. A Money in category's lines are expected income.

import { kindOf, type CategoryKind } from './home';

/** Same limit as the database's categories name check (characters a person sees). */
export const CATEGORY_NAME_MAX = 60;

// STEW-188 (DIP-STEW-188): the starter list lives in the database (default_categories), so the
// owner can change it without an app update; public.add_default_categories() adds it.

export interface Category {
  id: string;
  name: string;
  /** 'income' for Money in; absent for Money out, the default (DIP-STEW-149 D-1). */
  kind?: 'income';
}

export const CATEGORY_TEXT = {
  title: 'Categories',
  newLabel: 'New category',
  add: 'Add',
  rename: 'Rename',
  save: 'Save',
  cancel: 'Cancel',
  delete: 'Delete',
  remove: 'Remove',
  suggestedTitle: 'Suggested categories',
  suggestedHelp: 'Remove any you don’t want, then add the rest. You can change them later.',
  addSuggested: 'Add these categories',
  startEmpty: 'Start with an empty list',
  empty: 'No categories yet.',
  readOnly: 'Only parents can change categories.',
  loadFailed: "Couldn't load categories. Check your connection and try again.",
  /** STEW-188: first setup, when the default list can't be read. */
  defaultsFailed: "Couldn't load the suggested categories. Check your connection, or add your own.",
  tryAgain: 'Try again',
  renameLabel: (name: string) => `New name for “${name}”`,
  confirmDelete: (name: string) => `Delete “${name}”? Past spending keeps this label.`,
  deletedTitle: 'Deleted categories',
  restore: 'Restore',
  moneyOut: 'Money out',
  moneyIn: 'Money in',
  kindLabel: 'Type',
  kindOf: (kind: CategoryKind) => (kind === 'income' ? 'Money in' : 'Money out'),
  makeMoneyIn: 'Make Money in',
  makeMoneyOut: 'Make Money out',
} as const;

export const CATEGORY_MESSAGES = {
  empty: 'Enter a name.',
  tooLong: `Use ${CATEGORY_NAME_MAX} characters or fewer.`,
  duplicate: (name: string) => `You already have a category called “${name}”.`,
  starterTaken: 'Someone else just added categories, so the list was reloaded.',
  notAllowed: 'Only parents can change categories.',
  failed: "Couldn't save. Check your connection and try again.",
  added: 'Category added.',
  renamed: 'Category renamed.',
  deleted: 'Category deleted.',
  addedMany: 'Categories added.',
  restored: 'Category restored.',
  kindChanged: (kind: CategoryKind) => (kind === 'income' ? 'Now Money in.' : 'Now Money out.'),
  restoreDuplicate: (name: string) => `A category called “${name}” already exists. Rename it first.`,
} as const;

/** Trimmed outer spaces; inner spaces are kept as typed. */
export function normalizeName(name: string): string {
  return name.trim();
}

/** The key two names share when they count as the same category (case and outer spaces ignored). */
/** Names that differ only in case and spacing are the same name. */
export function sameNameKey(name: string): string {
  return normalizeName(name).toLowerCase();
}

/**
 * Why this name can't be saved, or null when it can. `existing` is the live list; `exceptId` is
 * the category being renamed, so a rename to its own name (in any case) is allowed.
 */
export function categoryNameError(name: string, existing: readonly Category[], exceptId?: string): string | null {
  const trimmed = normalizeName(name);
  if (trimmed === '') return CATEGORY_MESSAGES.empty;
  if (Array.from(trimmed).length > CATEGORY_NAME_MAX) return CATEGORY_MESSAGES.tooLong;
  const key = sameNameKey(trimmed);
  const clash = existing.find((c) => c.id !== exceptId && sameNameKey(c.name) === key);
  return clash ? CATEGORY_MESSAGES.duplicate(clash.name) : null;
}

/** Sorted by name, case ignored; ties keep a stable order by the name as written. */
export function sortCategories(list: readonly Category[]): Category[] {
  return [...list].sort((a, b) => {
    const byName = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    return byName !== 0 ? byName : a.name.localeCompare(b.name);
  });
}

/** The starter list shows to parents only, and only while the household has no live categories. */
export function showSuggestion(isParent: boolean, live: readonly Category[], dismissed: boolean): boolean {
  return isParent && live.length === 0 && !dismissed;
}

interface DbError {
  code?: string;
}

/** The message for a refused save. */
export function messageFor(error: DbError | null | undefined, name: string): string {
  const code = error?.code;
  if (code === '23505') return CATEGORY_MESSAGES.duplicate(normalizeName(name));
  if (code === '42501') return CATEGORY_MESSAGES.notAllowed;
  if (code === '23514') return CATEGORY_MESSAGES.tooLong;
  return CATEGORY_MESSAGES.failed;
}

type Result = PromiseLike<{ data: unknown; error: DbError | null }>;

export interface CategoryTableClient {
  from(table: 'categories'): {
    select(columns: 'id, name' | 'id, name, kind'): {
      is(column: 'deleted_at', value: null): Result;
      not(column: 'deleted_at', operator: 'is', value: null): Result;
    };
    insert(rows: { household_id: string; name: string; kind?: CategoryKind }[]): Result;
    update(values: { name: string } | { deleted_at: string | null } | { kind: CategoryKind }): {
      eq(column: 'id', value: string): { select(columns: 'id'): Result };
    };
  };
}

export interface HouseholdIdClient {
  from(table: 'households'): { select(columns: 'id'): Result };
}

function isCategory(value: unknown): value is Category {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Record<string, unknown>;
  return typeof row.id === 'string' && typeof row.name === 'string' && row.name.trim() !== '';
}

function readRows(data: unknown, error: DbError | null): Category[] | null {
  if (error || !Array.isArray(data)) return null;
  const rows: Category[] = [];
  for (const row of data as unknown[]) {
    if (!isCategory(row)) return null;
    rows.push({ id: row.id, name: row.name });
  }
  return sortCategories(rows);
}

/** The deleted categories, sorted, for the Restore list; null when the answer can't be read. */
export async function loadDeletedCategories(client: CategoryTableClient): Promise<Category[] | null> {
  try {
    const { data, error } = await client.from('categories').select('id, name').not('deleted_at', 'is', null);
    return readRows(data, error);
  } catch {
    return null;
  }
}

/** The live (not deleted) categories, sorted; null when the answer can't be read. */
export async function loadCategories(client: CategoryTableClient): Promise<Category[] | null> {
  try {
    const { data, error } = await client.from('categories').select('id, name, kind').is('deleted_at', null);
    if (error || !Array.isArray(data)) return null;
    const rows: Category[] = [];
    for (const row of data as unknown[]) {
      if (!isCategory(row)) return null;
      // A missing or unknown type reads as Money out, the database's default.
      const kind = kindOf((row as { kind?: unknown }).kind);
      rows.push(kind === 'income' ? { id: row.id, name: row.name, kind } : { id: row.id, name: row.name });
    }
    return sortCategories(rows);
  } catch {
    return null;
  }
}

/** The caller's household id (households_read returns only their own); null for any other answer. */
export async function loadHouseholdId(client: HouseholdIdClient): Promise<string | null> {
  try {
    const { data, error } = await client.from('households').select('id');
    if (error || !Array.isArray(data) || data.length !== 1) return null;
    const row: unknown = data[0];
    if (typeof row !== 'object' || row === null) return null;
    const id = (row as Record<string, unknown>).id;
    return typeof id === 'string' && id !== '' ? id : null;
  } catch {
    return null;
  }
}

export type SaveResult = { ok: true; message: string } | { ok: false; message: string; reload?: boolean };

/** Adds one category the parent typed. The name is checked against the live list first; only the trimmed name is sent. */
export async function addCategories(
  client: CategoryTableClient,
  householdId: string,
  names: readonly string[],
  existing: readonly Category[],
  kind: CategoryKind = 'expense',
): Promise<SaveResult> {
  const clean = names.map(normalizeName);
  if (clean.length === 0) return { ok: false, message: CATEGORY_MESSAGES.empty };
  for (const name of clean) {
    const problem = categoryNameError(name, existing);
    if (problem) return { ok: false, message: problem };
  }
  try {
    const { error } = await client
      .from('categories')
      // Money out is the database's default, so the type is sent only for Money in.
      .insert(clean.map((name) => (kind === 'income' ? { household_id: householdId, name, kind } : { household_id: householdId, name })));
    if (error) return { ok: false, message: messageFor(error, clean[0] ?? '') };
    return { ok: true, message: CATEGORY_MESSAGES.added };
  } catch {
    return { ok: false, message: CATEGORY_MESSAGES.failed };
  }
}

/** One row of the default list (STEW-188): its name and Money in or out, in the list's order. */
export interface DefaultCategory {
  name: string;
  kind: CategoryKind;
}

export interface DefaultCategoriesClient {
  from(table: 'default_categories'): {
    select(columns: 'name, kind, sort_order'): { order(column: 'sort_order'): Result };
  };
  rpc(fn: 'add_default_categories', args: { p_names?: string[] }): Result;
}

/** The active default categories in their order (the database hides inactive rows); null when the answer can't be read. */
export async function loadDefaultCategories(client: DefaultCategoriesClient): Promise<DefaultCategory[] | null> {
  try {
    const { data, error } = await client.from('default_categories').select('name, kind, sort_order').order('sort_order');
    if (error || !Array.isArray(data)) return null;
    const rows: DefaultCategory[] = [];
    for (const row of data as unknown[]) {
      if (typeof row !== 'object' || row === null) return null;
      const name = (row as Record<string, unknown>).name;
      if (typeof name !== 'string' || name.trim() === '') return null;
      rows.push({ name: name.trim(), kind: kindOf((row as { kind?: unknown }).kind) });
    }
    return rows;
  } catch {
    return null;
  }
}

/**
 * Adds the default categories to the caller's household (all of them, or only `names` among them).
 * The database picks the household, checks the caller is a parent and skips names already there;
 * when it added none, someone else got there first, so the list is reloaded.
 */
export async function addDefaultCategories(client: DefaultCategoriesClient, names?: readonly string[]): Promise<SaveResult> {
  if (names !== undefined && names.length === 0) return { ok: false, message: CATEGORY_MESSAGES.empty };
  try {
    const { data, error } = await client.rpc('add_default_categories', names === undefined ? {} : { p_names: [...names] });
    if (error) return { ok: false, message: error.code === '42501' ? CATEGORY_MESSAGES.notAllowed : CATEGORY_MESSAGES.failed };
    if (typeof data !== 'number') return { ok: false, message: CATEGORY_MESSAGES.failed };
    if (data === 0) return { ok: false, message: CATEGORY_MESSAGES.starterTaken, reload: true };
    return { ok: true, message: CATEGORY_MESSAGES.addedMany };
  } catch {
    return { ok: false, message: CATEGORY_MESSAGES.failed };
  }
}

async function updateOne(
  client: CategoryTableClient,
  id: string,
  values: { name: string } | { deleted_at: string | null } | { kind: CategoryKind },
  name: string,
  success: string,
  onError: (error: DbError) => string = (error) => messageFor(error, name),
): Promise<SaveResult> {
  try {
    const { data, error } = await client.from('categories').update(values).eq('id', id).select('id');
    if (error) return { ok: false, message: onError(error) };
    // RLS hides the row from anyone who may not change it, so nothing changes and no row comes back.
    if (!Array.isArray(data) || data.length !== 1) return { ok: false, message: CATEGORY_MESSAGES.notAllowed };
    return { ok: true, message: success };
  } catch {
    return { ok: false, message: CATEGORY_MESSAGES.failed };
  }
}

export async function renameCategory(
  client: CategoryTableClient,
  category: Category,
  typed: string,
  existing: readonly Category[],
): Promise<SaveResult> {
  const problem = categoryNameError(typed, existing, category.id);
  if (problem) return { ok: false, message: problem };
  const name = normalizeName(typed);
  return updateOne(client, category.id, { name }, name, CATEGORY_MESSAGES.renamed);
}

/** Switches a category between Money out and Money in (DIP-STEW-149 D-5); no amounts change. */
export async function setCategoryKind(client: CategoryTableClient, category: Category, kind: CategoryKind): Promise<SaveResult> {
  return updateOne(client, category.id, { kind }, category.name, CATEGORY_MESSAGES.kindChanged(kind));
}

/** Soft delete: the row stays, so past spending keeps its label. */
export async function deleteCategory(client: CategoryTableClient, category: Category, now = new Date()): Promise<SaveResult> {
  return updateOne(client, category.id, { deleted_at: now.toISOString() }, category.name, CATEGORY_MESSAGES.deleted);
}

/**
 * Brings a deleted category back. The phone checks the live list first; the database's live-name
 * index has the last word (23505) when someone else used the name meanwhile.
 */
export async function restoreCategory(
  client: CategoryTableClient,
  category: Category,
  existing: readonly Category[],
): Promise<SaveResult> {
  const clash = existing.find((c) => sameNameKey(c.name) === sameNameKey(category.name));
  if (clash) return { ok: false, message: CATEGORY_MESSAGES.restoreDuplicate(clash.name) };
  return updateOne(client, category.id, { deleted_at: null }, category.name, CATEGORY_MESSAGES.restored, (error) =>
    error.code === '23505' ? CATEGORY_MESSAGES.restoreDuplicate(normalizeName(category.name)) : messageFor(error, category.name),
  );
}
