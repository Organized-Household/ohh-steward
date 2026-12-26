// The list of entries (S6.4; DIP-S6.4 B-1 to B-4, D-1 to D-7). One budget, one calendar month,
// all accounts or one. The database decides who sees a budget's entries (can_view_budget) and who
// may delete or restore them (can_edit_budget), and records who added, changed and deleted each
// one (trigger, never the phone). Every decision the screen makes is here.
import type { SupabaseClient } from '@supabase/supabase-js';
import { ACCOUNT_KINDS, loadBudgets, type Budget } from './accounts';
import { loadCategories, type Category, type CategoryTableClient } from './categories';
import { loadTimeZone, pickDefault, sortBudgetsForPicker, todayIn, type HomeClient } from './home';
import { formatSigned, toAmount } from './money';
import { loadParts, SPLIT_TEXT, type SplitClient } from './splits';
import { dateLabel, type Direction } from './transactions';

export const TRANSACTIONS_PATH = '/transactions';

/** The most entries read for one month (D-1); a household of five won't reach it. */
export const ENTRIES_LIMIT = 500;

export const LIST_TEXT = {
  title: 'Transactions',
  chooseBudget: 'Choose a budget',
  allAccounts: 'All accounts',
  archived: (name: string) => `${name} (archived)`,
  earlier: 'Month before',
  later: 'Month after',
  empty: (month: string) => `No entries in ${month}.`,
  addSpending: 'Add spending',
  capped: `Showing the latest ${ENTRIES_LIMIT} entries.`,
  deletedTitle: 'Deleted',
  restore: 'Restore',
  restoring: 'Restoring…',
  noCategory: 'No category',
  removedCategory: 'Removed category',
  notApproved: 'Not approved',
  move: 'Savings goal move',
  /** STEW-177 (owner, Dec 20): a move between two accounts names the other side. */
  accountMove: 'Account move',
  moveFrom: (name: string) => `From: ${name}`,
  moveTo: (name: string) => `To: ${name}`,
  addedBy: (name: string) => `Added by ${name}`,
  approvedBy: (name: string) => `Approved by ${name}`,
  changedBy: (name: string) => `Changed by ${name}`,
  deletedBy: (name: string) => `Deleted by ${name}`,
  resetBy: (name: string) => `Archived when ${name} reset the budget`,
  someoneWhoLeft: 'someone who left',
  noBudget: 'There’s no budget to show yet.',
  loadFailed: 'Couldn’t load entries. Check your connection and try again.',
  tryAgain: 'Try again',
} as const;

/** One entry as the list shows it. */
export interface ListEntry {
  id: string;
  budgetId: string;
  accountId: string;
  categoryId: string | null;
  direction: Direction;
  amount: number;
  description: string;
  occurredOn: string;
  createdAt: string;
  createdBy: string | null;
  updatedBy: string | null;
  deletedAt: string | null;
  notApproved: boolean;
  /** An expense a parent made by approving a child's request (S7.5): its creator is that parent. */
  fromRequest: boolean;
  /** One half of money moved between two accounts or an account and a goal (S6.8, STEW-168). */
  isMove: boolean;
  /** STEW-168: the move both halves share; null for anything else. */
  transferId?: string | null;
  /** STEW-168 D-6: a move the list can open to change or delete (not a leftover move, B-2 of STEW-167). */
  movable?: boolean;
  /** STEW-200 D-4: archived by a budget reset; only Undo reset brings it back, so it has no Restore. */
  fromReset?: boolean;
}

/** An account or savings record the filter can offer (B-3); archived ones stay so old entries can be found. */
export interface ListAccount {
  id: string;
  name: string;
  isMainSpending: boolean;
  archived: boolean;
}

/** Names for the tags (D-2), by person id. */
export type People = ReadonlyMap<string, string>;

// --- Months (B-2) -----------------------------------------------------------------------------

/** The first day of the month a date (YYYY-MM-DD) falls in. */
export function monthOf(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

/** The first and last day of a month, as calendar dates. */
export function monthRange(month: string): { from: string; to: string } {
  const year = Number(month.slice(0, 4));
  const index = Number(month.slice(5, 7)) - 1;
  const last = new Date(Date.UTC(year, index + 1, 0)).getUTCDate();
  return { from: month, to: `${month.slice(0, 7)}-${String(last).padStart(2, '0')}` };
}

/** Moves a whole number of months; never past the current month. */
export function stepMonth(month: string, months: number, currentMonth: string): string {
  const year = Number(month.slice(0, 4));
  const index = Number(month.slice(5, 7)) - 1 + months;
  const moved = new Date(Date.UTC(year, index, 1)).toISOString().slice(0, 10);
  return moved > currentMonth ? currentMonth : moved;
}

/** "December 2026". */
export function monthLabel(month: string, locale?: string): string {
  const at = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1));
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(at);
}

/** "December", for the empty line. */
export function monthName(month: string, locale?: string): string {
  const at = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1));
  return new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(at);
}

// --- Filtering, grouping and words ----------------------------------------------------------------

/** The filter's chips after "All accounts" (B-3): the main spending account first, then by name. */
export function accountChips(accounts: readonly ListAccount[]): { id: string; label: string }[] {
  return [...accounts]
    .sort(
      (a, b) =>
        Number(a.archived) - Number(b.archived) ||
        Number(b.isMainSpending) - Number(a.isMainSpending) ||
        a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
    )
    .map((a) => ({ id: a.id, label: a.archived ? LIST_TEXT.archived(a.name) : a.name }));
}

/** Entries of one account, or all when no account is chosen. */
export function filterByAccount(entries: readonly ListEntry[], accountId: string | null): ListEntry[] {
  return accountId === null ? [...entries] : entries.filter((e) => e.accountId === accountId);
}

/** Newest first: by day, then by when it was added. */
export function sortEntries(entries: readonly ListEntry[]): ListEntry[] {
  return [...entries].sort(
    (a, b) => b.occurredOn.localeCompare(a.occurredOn) || b.createdAt.localeCompare(a.createdAt),
  );
}

/**
 * Live entries, and the deleted ones to show (B-4): deleted entries show only to someone who can
 * edit the budget, since only they can bring one back.
 */
export function splitDeleted(entries: readonly ListEntry[], canEdit: boolean): { live: ListEntry[]; deleted: ListEntry[] } {
  const sorted = sortEntries(entries);
  return {
    live: sorted.filter((e) => e.deletedAt === null),
    deleted: canEdit ? sorted.filter((e) => e.deletedAt !== null) : [],
  };
}

export interface DayGroup {
  day: string;
  label: string;
  entries: ListEntry[];
}

/** Entries under day headings, newest day first (D-1). */
export function groupByDay(entries: readonly ListEntry[], today: string, locale?: string): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const entry of sortEntries(entries)) {
    const last = groups[groups.length - 1];
    if (last && last.day === entry.occurredOn) last.entries.push(entry);
    else groups.push({ day: entry.occurredOn, label: dateLabel(entry.occurredOn, today, locale), entries: [entry] });
  }
  return groups;
}

/** "−$12.50" for spending, "+$40.00" for money in. */
export function amountLabel(entry: ListEntry, currency: string, locale?: string): string {
  return formatSigned(entry.amount, currency, entry.direction === 'income', locale);
}

/**
 * The category's name, "No category", or "Removed category" for one deleted since; a split entry
 * reads "Split · 3 categories" (S11.6; DIP-S11.6 D-8).
 */
export function categoryLabel(
  entry: ListEntry,
  categories: readonly Category[],
  splitCounts: ReadonlyMap<string, number> = new Map(),
): string {
  const parts = splitCounts.get(entry.id) ?? 0;
  if (entry.categoryId === null && parts > 0) return SPLIT_TEXT.listLabel(parts);
  if (entry.categoryId === null) return LIST_TEXT.noCategory;
  return categories.find((c) => c.id === entry.categoryId)?.name ?? LIST_TEXT.removedCategory;
}

/**
 * A move's middle line. A savings goal move (DIP-S6.8 D-4): "Savings goal move · {the account or goal
 * this half is on}". A move between two accounts (STEW-177): "Account move · From: {where it came from}"
 * on the half that received the money, "Account move · To: {where it went}" on the half that sent it.
 * The other half is found among `entries` by its transfer; without it the line says only "Account move".
 */
export function moveLabel(
  entry: ListEntry,
  accounts: readonly ListAccount[],
  goals: ReadonlyMap<string, string>,
  entries: readonly ListEntry[] = [],
): string {
  const nameOf = (id: string) => accounts.find((a) => a.id === id)?.name ?? goals.get(id);
  const other = entry.transferId ? entries.find((e) => e.transferId === entry.transferId && e.id !== entry.id) : undefined;
  const goalMove = goals.has(entry.accountId) || (other !== undefined && goals.has(other.accountId));
  if (!goalMove && entry.transferId) {
    const otherName = other ? nameOf(other.accountId) : undefined;
    if (!otherName) return LIST_TEXT.accountMove;
    const side = entry.direction === 'income' ? LIST_TEXT.moveFrom(otherName) : LIST_TEXT.moveTo(otherName);
    return `${LIST_TEXT.accountMove} · ${side}`;
  }
  const name = nameOf(entry.accountId);
  return name ? `${LIST_TEXT.move} · ${name}` : LIST_TEXT.move;
}

/** A person's name for a tag; someone no longer in the household reads as "someone who left". */
export function nameOf(people: People, id: string | null): string {
  return (id ? people.get(id) : undefined) ?? LIST_TEXT.someoneWhoLeft;
}

/**
 * The tags under an entry (D-2): who added it, who changed it if someone else, or who deleted it.
 * A request expense says who approved it instead of who added it (DIP-S7.5 B-2).
 */
export function tagsFor(entry: ListEntry, people: People): string[] {
  if (entry.deletedAt !== null && entry.fromReset) return [LIST_TEXT.resetBy(nameOf(people, entry.updatedBy))];
  if (entry.deletedAt !== null) return [LIST_TEXT.deletedBy(nameOf(people, entry.updatedBy))];
  const who = nameOf(people, entry.createdBy);
  const tags = [entry.fromRequest ? LIST_TEXT.approvedBy(who) : LIST_TEXT.addedBy(who)];
  if (entry.updatedBy !== null && entry.updatedBy !== entry.createdBy) {
    tags.push(LIST_TEXT.changedBy(nameOf(people, entry.updatedBy)));
  }
  return tags;
}

// --- Reading -----------------------------------------------------------------------------------

interface DbError {
  code?: string;
  message?: string;
}

type Result = { data: unknown; error: DbError | null };

interface Query extends PromiseLike<Result> {
  eq(column: string, value: string): Query;
  gte(column: string, value: string): Query;
  lte(column: string, value: string): Query;
  order(column: string, options: { ascending: boolean }): Query;
  limit(count: number): Query;
  in(column: string, values: readonly string[]): Query;
}

/** The calls this file makes; the Supabase client provides them. */
export interface ListClient {
  rpc(fn: 'my_budgets'): PromiseLike<Result>;
  from(table: string): { select(columns: string): Query };
}

/**
 * The app's Supabase client, seen through the few calls this file makes. The client's own generic
 * types are too deep for TypeScript to compare with this shape, so the screen converts it here once.
 */
export function asListClient(client: SupabaseClient): ListClient {
  return client as unknown as ListClient;
}

const str = (v: unknown): v is string => typeof v === 'string' && v !== '';
const strOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string';

/** A transaction row as read back; null when it has an unexpected shape. */
export function toListEntry(value: unknown): ListEntry | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  const amount = toAmount(r.amount);
  if (!str(r.id) || !str(r.budget_id) || !str(r.balance_record_id) || !strOrNull(r.category_id)) return null;
  if (r.direction !== 'expense' && r.direction !== 'income') return null;
  if (amount === null || typeof r.description !== 'string' || !str(r.occurred_on) || !str(r.created_at)) return null;
  if (!strOrNull(r.created_by) || !strOrNull(r.updated_by) || !strOrNull(r.deleted_at)) return null;
  if (r.transfer_id !== undefined && !strOrNull(r.transfer_id)) return null;
  if (r.reset_id !== undefined && !strOrNull(r.reset_id)) return null;
  return {
    id: r.id,
    budgetId: r.budget_id,
    accountId: r.balance_record_id,
    categoryId: r.category_id === '' ? null : r.category_id,
    direction: r.direction,
    amount,
    description: r.description,
    occurredOn: r.occurred_on,
    createdAt: r.created_at,
    createdBy: r.created_by === '' ? null : r.created_by,
    updatedBy: r.updated_by === '' ? null : r.updated_by,
    deletedAt: r.deleted_at === '' ? null : r.deleted_at,
    notApproved: r.approval_status === 'not_approved',
    fromRequest: r.source === 'request',
    isMove: str(r.transfer_id),
    transferId: str(r.transfer_id) ? r.transfer_id : null,
    movable: str(r.transfer_id),
    ...(str(r.reset_id) ? { fromReset: true } : {}),
  };
}

/** STEW-168: the transfer ids among these that are leftover moves (STEW-120), which stay fixed; null if unread. */
async function loadLeftoverIds(client: ListClient, transferIds: readonly string[]): Promise<Set<string> | null> {
  const fixed = new Set<string>();
  if (transferIds.length === 0) return fixed;
  const { data, error } = await client.from('leftover_moves').select('transfer_id').in('transfer_id', transferIds);
  if (error || !Array.isArray(data)) return null;
  for (const row of data as unknown[]) {
    const id = typeof row === 'object' && row !== null ? (row as Record<string, unknown>).transfer_id : undefined;
    if (!str(id)) return null;
    fixed.add(id);
  }
  return fixed;
}

/** A savings goal's id and name (S6.8), so a move's goal half can say which goal it went to. */
function toGoalName(value: unknown): [string, string] | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  return r.kind === 'goal' && str(r.id) && typeof r.name === 'string' ? [r.id, r.name] : null;
}

function toListAccount(value: unknown): ListAccount | 'skip' | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  if (typeof r.kind !== 'string' || !(ACCOUNT_KINDS as readonly string[]).includes(r.kind)) return 'skip';
  if (!str(r.id) || typeof r.name !== 'string' || typeof r.is_main_spending !== 'boolean') return null;
  if (!strOrNull(r.archived_at) || !strOrNull(r.deleted_at)) return null;
  if (r.deleted_at) return 'skip';
  return { id: r.id, name: r.name, isMainSpending: r.is_main_spending, archived: r.archived_at !== null };
}

function toPeople(rows: unknown): Map<string, string> | null {
  if (!Array.isArray(rows)) return null;
  const people = new Map<string, string>();
  for (const row of rows as unknown[]) {
    if (typeof row !== 'object' || row === null) return null;
    const r = row as Record<string, unknown>;
    if (!str(r.id) || typeof r.display_name !== 'string') return null;
    people.set(r.id, r.display_name);
  }
  return people;
}

export type ListState =
  | { status: 'error' }
  | { status: 'no-budget' }
  | {
      status: 'ok';
      /** The budgets the chip lists: every one the caller may see. */
      budgets: Budget[];
      budget: Budget;
      accounts: ListAccount[];
      /** Savings goals of this budget by id (S6.8), for a move's middle line. */
      goals: Map<string, string>;
      categories: Category[];
      people: Map<string, string>;
      today: string;
      month: string;
      currentMonth: string;
      entries: ListEntry[];
      /** How many parts each split entry has (S11.6), by entry id. */
      splitCounts: Map<string, number>;
      capped: boolean;
    };

const ENTRY_COLUMNS =
  'id, budget_id, balance_record_id, category_id, direction, amount, description, occurred_on, created_at, created_by, updated_by, deleted_at, approval_status, transfer_id, source, reset_id';
const ACCOUNT_COLUMNS = 'id, kind, name, is_main_spending, archived_at, deleted_at';

/**
 * Everything the list needs for one budget and one month: the budget from the address when the
 * caller may see it, else their own (as Home picks); the month given, else this month. A month
 * after this one is read as this one (B-2).
 */
export async function loadList(
  client: ListClient,
  { budgetId, month }: { budgetId: string | null; month: string | null },
  now: Date = new Date(),
): Promise<ListState> {
  try {
    const [all, categories, timeZone] = await Promise.all([
      loadBudgets(client),
      // The same Supabase client, seen through the shapes those files declare.
      loadCategories(client as unknown as CategoryTableClient),
      loadTimeZone(client as unknown as HomeClient),
    ]);
    if (!all || !categories) return { status: 'error' };
    const budgets = sortBudgetsForPicker(all);
    const budget = pickDefault(budgets, budgetId);
    if (!budget) return { status: 'no-budget' };
    const today = todayIn(timeZone, now);
    const currentMonth = monthOf(today);
    const shown = month && month <= currentMonth ? monthOf(month) : currentMonth;
    const { from, to } = monthRange(shown);

    const [accountRows, peopleRows, entryRows] = await Promise.all([
      client.from('balance_records').select(ACCOUNT_COLUMNS).eq('budget_id', budget.id),
      client.from('people').select('id, display_name'),
      client
        .from('transactions')
        .select(ENTRY_COLUMNS)
        .eq('budget_id', budget.id)
        .gte('occurred_on', from)
        .lte('occurred_on', to)
        .order('occurred_on', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(ENTRIES_LIMIT),
    ]);
    if (accountRows.error || !Array.isArray(accountRows.data)) return { status: 'error' };
    if (entryRows.error || !Array.isArray(entryRows.data)) return { status: 'error' };
    const people = peopleRows.error ? null : toPeople(peopleRows.data);
    if (!people) return { status: 'error' };

    const accounts: ListAccount[] = [];
    const goals = new Map<string, string>();
    for (const row of accountRows.data as unknown[]) {
      const account = toListAccount(row);
      if (account === null) return { status: 'error' };
      if (account !== 'skip') accounts.push(account);
      const goal = toGoalName(row);
      if (goal) goals.set(goal[0], goal[1]);
    }
    const entries: ListEntry[] = [];
    for (const row of entryRows.data as unknown[]) {
      const entry = toListEntry(row);
      if (!entry) return { status: 'error' };
      entries.push(entry);
    }
    const leftovers = await loadLeftoverIds(client, [...new Set(entries.flatMap((e) => (e.transferId ? [e.transferId] : [])))]);
    if (!leftovers) return { status: 'error' };
    for (const e of entries) if (e.transferId && leftovers.has(e.transferId)) e.movable = false;
    // Only spending with no category of its own can be split (DIP-S11.6 D-8).
    const maybeSplit = entries.filter((e) => e.categoryId === null && e.direction === 'expense' && !e.isMove);
    const parts = await loadParts(client as unknown as SplitClient, maybeSplit.map((e) => e.id));
    if (!parts) return { status: 'error' };
    const splitCounts = new Map([...parts].map(([id, list]) => [id, list.length] as const));
    return {
      status: 'ok',
      budgets,
      budget,
      accounts,
      goals,
      categories,
      people,
      today,
      month: shown,
      currentMonth,
      entries,
      splitCounts,
      capped: entries.length >= ENTRIES_LIMIT,
    };
  } catch {
    return { status: 'error' };
  }
}

/** The list's address for one budget (D-5); only a UUID goes in. */
export function transactionsHref(budgetId?: string | null): string {
  return typeof budgetId === 'string' && /^[0-9a-f-]{36}$/i.test(budgetId)
    ? `${TRANSACTIONS_PATH}?budget=${budgetId}`
    : TRANSACTIONS_PATH;
}
