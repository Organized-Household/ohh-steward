// Favourites (STEW-160; DIP-STEW-160 D-1 to D-7). Each person keeps up to 8 favourites: snapshots of
// entries in their own budget (or, for a parent, the household budget). Add spending shows them as
// pills that fill the form; saving from a pill is an ordinary new entry, so a child's daily limit
// and Ask to buy are unchanged. The database decides whose favourite it is and keeps the limit;
// the phone only reads its own favourites, asks save_favourite() to make one, and deletes its own.
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Budget } from './accounts';
import type { Category } from './categories';
import { formatMoney } from './money';
import { defaultAccount, type Direction, type EntryAccount, type FormInput } from './transactions';

export const FAVOURITES_MAX = 8;

export const FAVOURITE_TEXT = {
  pills: 'Favourites',
  /** STEW-170: the Transactions filter that shows only entries matching a favourite. */
  onlyFavourites: 'Favourites',
  onlyFavouritesLabel: (on: boolean) => (on ? 'Showing favourites only. Show all entries' : 'Show favourites only'),
  noneThisMonth: (month: string) => `No entries from your favourites in ${month}.`,
  add: 'Add to Favourites',
  remove: 'Remove from Favourites',
  removeQuestion: (name: string) => `Remove ${name} from Favourites?`,
  removeYes: 'Remove',
  keep: 'Keep',
} as const;

export const FAVOURITE_MESSAGES = {
  added: 'Added to Favourites.',
  removed: 'Removed from Favourites.',
  full: 'You have 8 favourites. Remove one first.',
  notAdded: 'Saved. It wasn’t added to Favourites because you have 8. Remove one first.',
  failed: 'Couldn’t change Favourites. Check your connection and try again.',
  notAllowed: 'This entry can’t be a favourite.',
} as const;

export interface Favourite {
  id: string;
  budgetId: string;
  accountId: string | null;
  categoryId: string | null;
  direction: Direction;
  amount: number;
  description: string;
  useCount: number;
  lastUsedAt: string;
}

/** Same as the database's match_key: name without outer spaces, any case, and the category. */
export function matchKey(description: string, categoryId: string | null): string {
  return `${description.replace(/^ +| +$/g, '').toLowerCase()}|${categoryId ?? ''}`;
}

export function favouriteKey(favourite: Pick<Favourite, 'description' | 'categoryId'>): string {
  return matchKey(favourite.description, favourite.categoryId);
}

/** "Bus pass $45.00". */
export function pillLabel(favourite: Favourite, currency: string): string {
  return `${favourite.description} ${formatMoney(favourite.amount, currency)}`;
}

/** Most used first, then the most recently used; at most 8. */
export function orderFavourites(list: readonly Favourite[]): Favourite[] {
  return [...list]
    .sort((a, b) => b.useCount - a.useCount || (a.lastUsedAt < b.lastUsedAt ? 1 : a.lastUsedAt > b.lastUsedAt ? -1 : 0))
    .slice(0, FAVOURITES_MAX);
}

/**
 * D-2: favourites are for the person's own budget, and the household budget (which only a parent can
 * edit), while it can still be changed. Never another person's budget, even one a parent may edit.
 */
export function canFavouriteBudget(budget: Pick<Budget, 'isMine' | 'kind' | 'canEdit' | 'archivedAt'>): boolean {
  return budget.canEdit && budget.archivedAt === null && (budget.isMine || budget.kind === 'household');
}

/** D-6 and B-2 (b): a live entry that is not a savings goal move and is not split. */
export function canFavouriteEntry(
  entry: { id: string; isMove: boolean; deletedAt: string | null },
  budget: Pick<Budget, 'isMine' | 'kind' | 'canEdit' | 'archivedAt'>,
  splitCounts: ReadonlyMap<string, number> = new Map(),
): boolean {
  return canFavouriteBudget(budget) && !entry.isMove && entry.deletedAt === null && (splitCounts.get(entry.id) ?? 0) === 0;
}

/** The pills for Add spending: favourites in budgets the person can still add to, ordered. */
export function pillsFor(list: readonly Favourite[], budgets: readonly Budget[]): Favourite[] {
  const open = new Set(budgets.filter(canFavouriteBudget).map((b) => b.id));
  return orderFavourites(list.filter((f) => open.has(f.budgetId)));
}

/** The favourite with the same name and category, if any. */
export function findMatch(list: readonly Favourite[], description: string, categoryId: string | null): Favourite | null {
  const key = matchKey(description, categoryId);
  return list.find((f) => favouriteKey(f) === key) ?? null;
}

/** STEW-170: the entries that match one of the person's favourites (a filled heart), in their order. */
export function onlyFavourites<T extends { description: string; categoryId: string | null }>(
  entries: readonly T[],
  list: readonly Favourite[],
): T[] {
  const keys = new Set(list.map(favouriteKey));
  return entries.filter((e) => keys.has(matchKey(e.description, e.categoryId)));
}

/** True when turning the heart on can't work: 8 already, and none with this name and category. */
export function isFull(list: readonly Favourite[], description: string, categoryId: string | null): boolean {
  return list.length >= FAVOURITES_MAX && findMatch(list, description, categoryId) === null;
}

/**
 * D-5: what a pill puts in the form. Today's date; the category only while it still exists; the
 * account only while it is still offered, otherwise the budget's usual account.
 */
export function fillFromFavourite(
  favourite: Favourite,
  offered: readonly EntryAccount[],
  categories: readonly Category[],
  today: string,
): FormInput {
  const accountLive = favourite.accountId !== null && offered.some((a) => a.id === favourite.accountId);
  const categoryLive = favourite.categoryId !== null && categories.some((c) => c.id === favourite.categoryId);
  return {
    direction: favourite.direction,
    amountText: favourite.amount.toFixed(2),
    description: favourite.description,
    accountId: accountLive ? favourite.accountId : defaultAccount(offered),
    categoryId: categoryLive ? favourite.categoryId : null,
    occurredOn: today,
  };
}

// --- Reading and saving ---------------------------------------------------------------------

interface DbError {
  code?: string;
  message?: string;
}
type Result = { data: unknown; error: DbError | null };

/** The calls this file makes; the Supabase client provides them. */
export interface FavouritesClient {
  rpc(fn: 'save_favourite', args: { p_transaction_id: string }): PromiseLike<Result>;
  from(table: 'favourites'): {
    select(columns: string): PromiseLike<Result>;
    delete(): { eq(column: 'id', value: string): { select(columns: 'id'): PromiseLike<Result> } };
  };
}

export function asFavouritesClient(client: SupabaseClient): FavouritesClient {
  return client as unknown as FavouritesClient;
}

const COLUMNS = 'id, budget_id, balance_record_id, category_id, direction, amount, description, use_count, last_used_at';

function toFavourite(value: unknown): Favourite | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  const amount = typeof r.amount === 'number' ? r.amount : Number(r.amount);
  if (
    typeof r.id !== 'string' ||
    typeof r.budget_id !== 'string' ||
    typeof r.description !== 'string' ||
    (r.direction !== 'expense' && r.direction !== 'income') ||
    !Number.isFinite(amount)
  ) {
    return null;
  }
  return {
    id: r.id,
    budgetId: r.budget_id,
    accountId: typeof r.balance_record_id === 'string' ? r.balance_record_id : null,
    categoryId: typeof r.category_id === 'string' ? r.category_id : null,
    direction: r.direction,
    amount,
    description: r.description,
    useCount: typeof r.use_count === 'number' ? r.use_count : 1,
    lastUsedAt: typeof r.last_used_at === 'string' ? r.last_used_at : '',
  };
}

/** The person's own favourites (the access rules show no one else's); null when they can't be read. */
export async function loadFavourites(client: FavouritesClient): Promise<Favourite[] | null> {
  try {
    const { data, error } = await client.from('favourites').select(COLUMNS);
    if (error || !Array.isArray(data)) return null;
    return data.map(toFavourite).filter((f): f is Favourite => f !== null);
  } catch {
    return null;
  }
}

export type FavouriteResult = { ok: true; created: boolean } | { ok: false; message: string; full: boolean };

/** Makes an entry a favourite, or updates the one with the same name and category (D-3). */
export async function saveFavourite(client: FavouritesClient, transactionId: string): Promise<FavouriteResult> {
  try {
    const { data, error } = await client.rpc('save_favourite', { p_transaction_id: transactionId });
    if (error) {
      const text = error.message ?? '';
      if (text.includes('favourites_full')) return { ok: false, message: FAVOURITE_MESSAGES.full, full: true };
      if (error.code === '42501' || text.includes('favourite_split')) {
        return { ok: false, message: FAVOURITE_MESSAGES.notAllowed, full: false };
      }
      return { ok: false, message: FAVOURITE_MESSAGES.failed, full: false };
    }
    const created = typeof data === 'object' && data !== null && (data as Record<string, unknown>).created === true;
    return { ok: true, created };
  } catch {
    return { ok: false, message: FAVOURITE_MESSAGES.failed, full: false };
  }
}

/** Removes one of the person's favourites; the entry it came from is never touched. */
export async function removeFavourite(client: FavouritesClient, favouriteId: string): Promise<boolean> {
  try {
    const { data, error } = await client.from('favourites').delete().eq('id', favouriteId).select('id');
    return !error && Array.isArray(data) && data.length > 0;
  } catch {
    return false;
  }
}
