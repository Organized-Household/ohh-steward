/**
 * STEW-140 import review list (DIP-STEW-140 D-3). Rows read from a CSV file wait in the household's
 * review list (public.import_rows) until a parent picks categories and approves them. Approving runs
 * public.approve_import_rows, which adds the rows as entries in one step and remembers each picked
 * category for the next import. Approve all leaves rows that look like copies (B-3 (a)).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { addCategories, loadCategories, sameNameKey, type Category, type CategoryTableClient } from './categories';
import { formatSigned } from './money';
import { ENTRY_MESSAGES, messageFor, type Direction } from './transactions';

export interface ReviewRow {
  id: string;
  budgetId: string;
  accountId: string;
  occurredOn: string;
  description: string;
  amount: number;
  direction: Direction;
  categoryId: string | null;
  looksLikeCopy: boolean;
}

export const REVIEW_TEXT = {
  heading: 'Review list',
  empty: 'Nothing waiting for review.',
  noCategory: 'No category',
  pickCategory: 'Pick a category',
  // STEW-169 (owner, Dec 18): add a category without leaving the review list.
  newCategory: 'New category',
  newCategoryLabel: (incoming: boolean) => (incoming ? 'New Money in category' : 'New Money out category'),
  addCategory: 'Add',
  copy: 'Looks like a copy',
  approve: 'Approve',
  remove: 'Remove',
  approveAll: 'Approve all',
  removeAll: 'Remove all',
  working: 'Saving…',
  seeEntries: 'See the entries',
  loadFailed: 'Couldn’t load the review list. Try again.',
  removed: (n: number) => (n === 1 ? 'Removed 1 row.' : `Removed ${n} rows.`),
  added: (n: number) => (n === 1 ? 'Added 1 entry.' : `Added ${n} entries.`),
} as const;

/** The columns the Import page reads (client-reads list in b2_client_reads.test.sql). */
export const REVIEW_COLUMNS =
  'id, budget_id, balance_record_id, occurred_on, description, amount, direction, category_id, looks_like_copy';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "12 rows to review, 2 look like copies" (D-3). */
export function reviewCountLine(rows: readonly ReviewRow[]): string {
  const copies = rows.filter((r) => r.looksLikeCopy).length;
  const total = plural(rows.length, 'row to review', 'rows to review');
  if (copies === 0) return total;
  return `${total}, ${copies} ${copies === 1 ? 'looks like a copy' : 'look like copies'}`;
}

/** The rows Approve all approves: every row except those that look like copies (B-3 (a)). */
export function approveAllIds(rows: readonly ReviewRow[]): string[] {
  return rows.filter((r) => !r.looksLikeCopy).map((r) => r.id);
}

/** "Approve all (10)", or plain "Approve all" when nothing but copies is left. */
export function approveAllLabel(rows: readonly ReviewRow[]): string {
  const n = approveAllIds(rows).length;
  return n > 0 ? `${REVIEW_TEXT.approveAll} (${n})` : REVIEW_TEXT.approveAll;
}

/**
 * The categories a row's picker offers: Money out categories first for a spent row and Money in
 * first for an in row (STEW-149 types), each group by name, then the rest.
 */
export function offeredCategories(categories: readonly Category[], direction: Direction): Category[] {
  const wantIncome = direction === 'income';
  const byName = (a: Category, b: Category) => a.name.localeCompare(b.name);
  const first = categories.filter((c) => (c.kind === 'income') === wantIncome).sort(byName);
  const rest = categories.filter((c) => (c.kind === 'income') !== wantIncome).sort(byName);
  return [...first, ...rest];
}

/** The row's category as the list shows it. */
export function rowCategoryLabel(row: ReviewRow, categories: readonly Category[]): string {
  if (row.categoryId === null) return REVIEW_TEXT.noCategory;
  return categories.find((c) => c.id === row.categoryId)?.name ?? REVIEW_TEXT.noCategory;
}

export function rowAmountLabel(row: ReviewRow, currency: string, locale?: string): string {
  return formatSigned(row.amount, currency, row.direction === 'income', locale);
}

// --- Reading -----------------------------------------------------------------------------------

type DbError = { code?: string; message?: string };
type Result<T> = { data: T | null; error: DbError | null };

interface RawRow {
  id?: unknown;
  budget_id?: unknown;
  balance_record_id?: unknown;
  occurred_on?: unknown;
  description?: unknown;
  amount?: unknown;
  direction?: unknown;
  category_id?: unknown;
  looks_like_copy?: unknown;
}

/** A row as the view returns it, or null when it isn't one. */
export function toReviewRow(raw: RawRow): ReviewRow | null {
  const amount = typeof raw.amount === 'number' ? raw.amount : typeof raw.amount === 'string' ? Number(raw.amount) : NaN;
  if (
    typeof raw.id !== 'string' ||
    typeof raw.budget_id !== 'string' ||
    typeof raw.balance_record_id !== 'string' ||
    typeof raw.occurred_on !== 'string' ||
    typeof raw.description !== 'string' ||
    !Number.isFinite(amount) ||
    (raw.direction !== 'expense' && raw.direction !== 'income')
  ) {
    return null;
  }
  return {
    id: raw.id,
    budgetId: raw.budget_id,
    accountId: raw.balance_record_id,
    occurredOn: raw.occurred_on,
    description: raw.description,
    amount,
    direction: raw.direction,
    categoryId: typeof raw.category_id === 'string' ? raw.category_id : null,
    looksLikeCopy: raw.looks_like_copy === true,
  };
}

/** The calls this file makes; the Supabase client provides them. */
export interface ReviewClient {
  from(table: 'import_review'): {
    select(columns: string): {
      order(column: string, options?: { ascending?: boolean }): {
        order(column: string, options?: { ascending?: boolean }): PromiseLike<Result<RawRow[]>>;
      };
    };
  };
  from(table: 'import_rows'): {
    update(values: { category_id: string | null }): {
      eq(column: 'id', value: string): PromiseLike<{ error: DbError | null; count?: number | null }>;
    };
    delete(): {
      in(column: 'id', values: readonly string[]): PromiseLike<{ error: DbError | null }>;
    };
  };
  rpc(fn: 'approve_import_rows', args: { p_row_ids: string[] }): PromiseLike<Result<number>>;
}

export function asReviewClient(client: SupabaseClient): ReviewClient {
  return client as unknown as ReviewClient;
}

/** The household's review list, oldest date first; null when it couldn't be read. */
export async function loadReview(client: ReviewClient): Promise<ReviewRow[] | null> {
  try {
    const { data, error } = await client
      .from('import_review')
      .select(REVIEW_COLUMNS)
      .order('occurred_on', { ascending: true })
      .order('created_at', { ascending: true });
    if (error || !data) return null;
    return data.map(toReviewRow).filter((r): r is ReviewRow => r !== null);
  } catch {
    return null;
  }
}

// --- Changing ----------------------------------------------------------------------------------

export type ReviewResult = { ok: true; message: string; count: number } | { ok: false; message: string };

/** Saves a parent's category pick on one row right away, so another parent sees it. */
export async function setRowCategory(client: ReviewClient, rowId: string, categoryId: string | null): Promise<ReviewResult> {
  try {
    const { error } = await client.from('import_rows').update({ category_id: categoryId }).eq('id', rowId);
    if (error) return { ok: false, message: messageFor(error) };
    return { ok: true, message: '', count: 1 };
  } catch {
    return { ok: false, message: ENTRY_MESSAGES.failed };
  }
}

/** Removes rows from the list; they never become entries. */
export async function removeRows(client: ReviewClient, ids: readonly string[]): Promise<ReviewResult> {
  if (ids.length === 0) return { ok: true, message: REVIEW_TEXT.removed(0), count: 0 };
  try {
    const { error } = await client.from('import_rows').delete().in('id', ids);
    if (error) return { ok: false, message: messageFor(error) };
    return { ok: true, message: REVIEW_TEXT.removed(ids.length), count: ids.length };
  } catch {
    return { ok: false, message: ENTRY_MESSAGES.failed };
  }
}

/** Approves rows into entries, all or none (D-2). */
export async function approveRows(client: ReviewClient, ids: readonly string[]): Promise<ReviewResult> {
  if (ids.length === 0) return { ok: true, message: REVIEW_TEXT.added(0), count: 0 };
  try {
    const { data, error } = await client.rpc('approve_import_rows', { p_row_ids: [...ids] });
    if (error) return { ok: false, message: messageFor(error) };
    const count = typeof data === 'number' ? data : ids.length;
    return { ok: true, message: REVIEW_TEXT.added(count), count };
  } catch {
    return { ok: false, message: ENTRY_MESSAGES.failed };
  }
}

export type NewCategoryResult = { ok: true; categoryId: string; categories: Category[] } | { ok: false; message: string };

/**
 * STEW-169: adds a category from a review row and puts the row in it. Its type follows the row:
 * money in makes a Money in category, spending a Money out one. The usual category rules apply
 * (name, no duplicate, parents only: the database refuses anyone else).
 */
export async function addCategoryForRow(
  categoryClient: CategoryTableClient,
  reviewClient: ReviewClient,
  householdId: string | null,
  typed: string,
  row: Pick<ReviewRow, 'id' | 'direction'>,
  categories: readonly Category[],
): Promise<NewCategoryResult> {
  if (!householdId) return { ok: false, message: ENTRY_MESSAGES.failed };
  const added = await addCategories(categoryClient, householdId, [typed], categories, false, row.direction === 'income' ? 'income' : 'expense');
  if (!added.ok) return { ok: false, message: added.message };
  const fresh = await loadCategories(categoryClient);
  const key = sameNameKey(typed);
  const made = fresh?.find((c) => sameNameKey(c.name) === key);
  if (!fresh || !made) return { ok: false, message: ENTRY_MESSAGES.failed };
  const picked = await setRowCategory(reviewClient, row.id, made.id);
  if (!picked.ok) return { ok: false, message: picked.message };
  return { ok: true, categoryId: made.id, categories: fresh };
}
