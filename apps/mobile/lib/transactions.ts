// Add and edit an entry (S6.3; DIP-S6.3 B-1 to B-4, D-1 to D-6). One screen adds to a budget or
// changes one entry. The database decides who may write (can_edit_budget), records who added and
// who changed the entry (trigger, never the phone) and refuses amounts and text outside its limits;
// the phone checks the same limits first so the person gets a plain message at once. Every
// decision the screen makes is here.
import type { SupabaseClient } from '@supabase/supabase-js';
import { ACCOUNT_KINDS, loadBudgets, type Budget } from './accounts';
import { loadCategories, type Category, type CategoryTableClient } from './categories';
import { budgetLabel, loadTimeZone, sortBudgetsForPicker, todayIn, type HomeClient } from './home';
import { AMOUNT_MAX, parseAmount, toAmount } from './money';
import { loadParts, splitMessageFor, type SaveSplitArgs, type SavedPart, type SplitClient } from './splits';

export const DESCRIPTION_MAX = 200;

export const ENTRY_TEXT = {
  addTitle: 'Add spending',
  editTitle: 'Edit entry',
  spent: 'Spent',
  moneyIn: 'Money in',
  amount: (symbol: string) => `Amount (${symbol})`,
  whatWasIt: 'What was it?',
  category: 'Category',
  noCategory: 'No category',
  paidFrom: 'Paid from',
  into: 'Into',
  pickAccount: 'Pick an account',
  date: 'Date',
  today: (day: string) => `Today, ${day}`,
  earlier: 'Day before',
  later: 'Day after',
  chooseBudget: 'Choose a budget',
  save: 'Save',
  saving: 'Saving…',
  noBudget: 'You can’t add to any budget yet.',
  noAccount: 'This budget has no account yet.',
  openAccounts: 'Add an account',
  unavailable: 'This entry isn’t available.',
  deleted: 'This entry was deleted. You can bring it back from Transactions.',
  delete: 'Delete entry',
  confirmDelete: 'Delete this entry? It stops counting in totals. You can bring it back from the list.',
  deleteYes: 'Delete',
  keep: 'Keep',
  deleting: 'Deleting…',
  readOnly: 'You can view this entry but not change it.',
  categoryRemoved: 'The category on this entry was removed. It will be saved with no category unless you pick one.',
  accountRemoved: 'The account on this entry was archived or removed. Pick another to save.',
  loadFailed: 'Couldn’t load this page. Check your connection and try again.',
  tryAgain: 'Try again',
} as const;

export const ENTRY_MESSAGES = {
  amountFormat: 'Enter an amount like 12.50.',
  amountZero: 'The amount has to be more than $0.',
  amountTooBig: 'The amount can’t be more than $1,000,000.',
  description: 'Say what it was.',
  account: 'Pick an account.',
  notAllowed: 'You can’t change this budget.',
  gone: 'That account or category was just removed. Pick again.',
  noPerson: 'Your profile isn’t ready yet. Sign out and back in.',
  failed: 'Couldn’t save. Check your connection and try again.',
} as const;

export type Direction = 'expense' | 'income';

/** An account the form may show: accounts and savings, as balance_records holds them. */
export interface EntryAccount {
  id: string;
  householdId: string;
  budgetId: string;
  name: string;
  isMainSpending: boolean;
  archivedAt: string | null;
  deletedAt: string | null;
}

/** The entry being edited, as read back. */
export interface EditedEntry {
  id: string;
  budgetId: string;
  accountId: string;
  categoryId: string | null;
  direction: Direction;
  amount: number;
  description: string;
  occurredOn: string;
}

/** What the form holds while the person types. */
export interface FormInput {
  direction: Direction;
  amountText: string;
  description: string;
  accountId: string | null;
  categoryId: string | null;
  occurredOn: string;
}

/** A checked entry, ready to send. */
export interface Draft {
  direction: Direction;
  amount: number;
  description: string;
  accountId: string;
  categoryId: string | null;
  occurredOn: string;
}

export type FormField = 'amount' | 'description' | 'account';
export type ReadResult = { ok: true; draft: Draft } | { ok: false; field: FormField; message: string };

/** The D-2 checks, in the order the form shows its boxes. Outer spaces are trimmed from the text. */
export function readForm(input: FormInput): ReadResult {
  const amount = parseAmount(input.amountText);
  if (!amount.ok) {
    return {
      ok: false,
      field: 'amount',
      message: amount.kind === 'range' ? ENTRY_MESSAGES.amountTooBig : ENTRY_MESSAGES.amountFormat,
    };
  }
  if (amount.value <= 0) return { ok: false, field: 'amount', message: ENTRY_MESSAGES.amountZero };
  if (amount.value > AMOUNT_MAX) return { ok: false, field: 'amount', message: ENTRY_MESSAGES.amountTooBig };
  const description = input.description.trim();
  if (description === '' || description.length > DESCRIPTION_MAX) {
    return { ok: false, field: 'description', message: ENTRY_MESSAGES.description };
  }
  if (!input.accountId) return { ok: false, field: 'account', message: ENTRY_MESSAGES.account };
  return {
    ok: true,
    draft: {
      direction: input.direction,
      amount: amount.value,
      description,
      accountId: input.accountId,
      categoryId: input.categoryId,
      occurredOn: input.occurredOn,
    },
  };
}

/** The budgets the form may write to (B-3): those the caller can edit, in the picker's order. */
export function editableBudgets(budgets: readonly Budget[]): Budget[] {
  return sortBudgetsForPicker(budgets.filter((b) => b.canEdit));
}

/** The budget to write to (B-3): the one from the address if editable, else the caller's own, else the first. */
export function pickBudget(editable: readonly Budget[], fromAddress: string | null): Budget | null {
  return (
    (fromAddress ? editable.find((b) => b.id === fromAddress) : undefined) ??
    editable.find((b) => b.isMine) ??
    editable[0] ??
    null
  );
}

/** What a picker may offer in one budget (B-1): live accounts and savings, the main spending account first. */
export function accountsFor(accounts: readonly EntryAccount[], budgetId: string): EntryAccount[] {
  return accounts
    .filter((a) => a.budgetId === budgetId && a.archivedAt === null && a.deletedAt === null)
    .sort(
      (a, b) =>
        Number(b.isMainSpending) - Number(a.isMainSpending) ||
        a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) ||
        a.name.localeCompare(b.name),
    );
}

/** The account a new entry starts on (D-1): the main spending account, else the first by name. */
export function defaultAccount(offered: readonly EntryAccount[]): string | null {
  return offered[0]?.id ?? null;
}

const dayNumber = (date: string) =>
  Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));

const toDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Moves the date by whole days (B-4); never past today. */
export function stepDate(date: string, days: number, today: string): string {
  const moved = toDate(dayNumber(date) + days * 86_400_000);
  return moved > today ? today : moved;
}

/** "Today, Dec 13" or "Fri, Dec 11" (D-1), read as a calendar date with no time zone shift. */
export function dateLabel(date: string, today: string, locale?: string): string {
  const at = new Date(dayNumber(date));
  const day = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(at);
  if (date === today) return ENTRY_TEXT.today(day);
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(at);
  return `${weekday}, ${day}`;
}

/** The chip's words (B-3): "My budget · December". */
export function budgetChipLabel(budget: Budget, date: string, locale?: string): string {
  const month = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(new Date(dayNumber(date)));
  return `${budgetLabel(budget)} · ${month}`;
}

/** The currency's sign for the amount box: "$" for CAD or USD in English, else the code. */
export function currencySymbol(currency: string, locale?: string): string {
  try {
    const part = new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' })
      .formatToParts(0)
      .find((p) => p.type === 'currency');
    return part?.value ?? currency;
  } catch {
    return currency;
  }
}

/** The form's starting values for a new entry or the entry being edited (D-1, D-4). */
export function startingInput(
  offered: readonly EntryAccount[],
  categories: readonly Category[],
  today: string,
  entry?: EditedEntry | null,
): FormInput {
  if (!entry) {
    return {
      direction: 'expense',
      amountText: '',
      description: '',
      accountId: defaultAccount(offered),
      categoryId: null,
      occurredOn: today,
    };
  }
  return {
    direction: entry.direction,
    amountText: entry.amount.toFixed(2),
    description: entry.description,
    accountId: offered.some((a) => a.id === entry.accountId) ? entry.accountId : null,
    categoryId: entry.categoryId !== null && categories.some((c) => c.id === entry.categoryId) ? entry.categoryId : null,
    occurredOn: entry.occurredOn > today ? today : entry.occurredOn,
  };
}

interface DbError {
  code?: string;
  message?: string;
}

/** Database answers in plain words (D-3). */
export function messageFor(error: DbError | null | undefined, field?: 'amount' | 'description'): string {
  const code = error?.code;
  if (code === '42501') return ENTRY_MESSAGES.notAllowed;
  if (code === '23503') return ENTRY_MESSAGES.gone;
  if (code === '23514' || code === '22P02' || code === '22003') {
    const text = error?.message ?? '';
    if (field === 'description' || text.includes('description')) return ENTRY_MESSAGES.description;
    return ENTRY_MESSAGES.amountFormat;
  }
  if ((error?.message ?? '').includes('person_required')) return ENTRY_MESSAGES.noPerson;
  return ENTRY_MESSAGES.failed;
}

/** The row for a new entry: only the columns the phone may send; never who added it. */
export function toInsert(account: EntryAccount, draft: Draft): NewTransactionRow {
  return {
    household_id: account.householdId,
    budget_id: account.budgetId,
    balance_record_id: draft.accountId,
    category_id: draft.categoryId,
    direction: draft.direction,
    amount: draft.amount,
    description: draft.description,
    occurred_on: draft.occurredOn,
  };
}

/** The change to an entry: its budget and household can't change, nor who added it. */
export function toUpdate(draft: Draft): TransactionChange {
  return {
    balance_record_id: draft.accountId,
    category_id: draft.categoryId,
    direction: draft.direction,
    amount: draft.amount,
    description: draft.description,
    occurred_on: draft.occurredOn,
  };
}

// --- Reading and saving ---------------------------------------------------------------------

export interface NewTransactionRow {
  household_id: string;
  budget_id: string;
  balance_record_id: string;
  category_id: string | null;
  direction: Direction;
  amount: number;
  description: string;
  occurred_on: string;
}

export type TransactionChange = Omit<NewTransactionRow, 'household_id' | 'budget_id'>;

/** Soft delete (a time) or restore (null) (S6.4 AC2); the only other column the phone may change. */
export interface DeletedChange {
  deleted_at: string | null;
}

type Result = { data: unknown; error: DbError | null };

interface Query extends PromiseLike<Result> {
  eq(column: string, value: string): Query;
  in(column: string, values: readonly string[]): Query;
  is(column: string, value: null): Query;
}

/** The calls this file makes; the Supabase client provides them. */
export interface EntryClient {
  rpc(fn: 'my_budgets'): PromiseLike<Result>;
  from(table: string): {
    select(columns: string): Query;
    insert(values: NewTransactionRow): { select(columns: 'id'): PromiseLike<Result> };
    update(values: TransactionChange | DeletedChange): {
      eq(column: 'id', value: string): { select(columns: 'id'): PromiseLike<Result> };
    };
  };
}

/**
 * The app's Supabase client, seen through the few calls this file makes. The client's own generic
 * types are too deep for TypeScript to compare with this shape, so the screen converts it here once.
 */
export function asEntryClient(client: SupabaseClient): EntryClient {
  return client as unknown as EntryClient;
}

export type FormState =
  | { status: 'error' }
  | { status: 'unavailable' }
  | { status: 'deleted' }
  | { status: 'no-budget' }
  | {
      status: 'ok';
      /** The budgets the chip lists; for an edit, only the entry's own. */
      budgets: Budget[];
      budget: Budget;
      accounts: EntryAccount[];
      categories: Category[];
      today: string;
      entry: EditedEntry | null;
      /** The edited entry's parts when it is split (S11.6), in their saved order; else empty. */
      parts: SavedPart[];
      readOnly: boolean;
    };

const str = (v: unknown): v is string => typeof v === 'string' && v !== '';
const strOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string';

function toEntryAccount(value: unknown): EntryAccount | null | 'skip' {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  if (typeof r.kind !== 'string' || !(ACCOUNT_KINDS as readonly string[]).includes(r.kind)) return 'skip';
  if (!str(r.id) || !str(r.household_id) || !str(r.budget_id) || typeof r.name !== 'string') return null;
  if (typeof r.is_main_spending !== 'boolean' || !strOrNull(r.archived_at) || !strOrNull(r.deleted_at)) return null;
  return {
    id: r.id,
    householdId: r.household_id,
    budgetId: r.budget_id,
    name: r.name,
    isMainSpending: r.is_main_spending,
    archivedAt: r.archived_at,
    deletedAt: r.deleted_at,
  };
}

/** A transaction row as read back; null when it has an unexpected shape. */
export function toEditedEntry(value: unknown): EditedEntry | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  const amount = toAmount(r.amount);
  if (!str(r.id) || !str(r.budget_id) || !str(r.balance_record_id) || !strOrNull(r.category_id)) return null;
  if (r.direction !== 'expense' && r.direction !== 'income') return null;
  if (amount === null || typeof r.description !== 'string' || !str(r.occurred_on)) return null;
  return {
    id: r.id,
    budgetId: r.budget_id,
    accountId: r.balance_record_id,
    categoryId: r.category_id === '' ? null : r.category_id,
    direction: r.direction,
    amount,
    description: r.description,
    occurredOn: r.occurred_on,
  };
}

const ACCOUNT_COLUMNS = 'id, household_id, budget_id, kind, name, is_main_spending, archived_at, deleted_at';
const ENTRY_COLUMNS = 'id, budget_id, balance_record_id, category_id, direction, amount, description, occurred_on';

async function loadEntryAccounts(client: EntryClient, budgetIds: readonly string[]): Promise<EntryAccount[] | null> {
  if (budgetIds.length === 0) return [];
  const { data, error } = await client.from('balance_records').select(ACCOUNT_COLUMNS).in('budget_id', budgetIds);
  if (error || !Array.isArray(data)) return null;
  const accounts: EntryAccount[] = [];
  for (const row of data as unknown[]) {
    const account = toEntryAccount(row);
    if (account === null) return null;
    if (account !== 'skip') accounts.push(account);
  }
  return accounts;
}

async function loadEntry(client: EntryClient, id: string): Promise<EditedEntry | 'none' | 'deleted' | null> {
  const { data, error } = await client.from('transactions').select(`${ENTRY_COLUMNS}, deleted_at`).eq('id', id);
  if (error || !Array.isArray(data)) return null;
  if (data.length === 0) return 'none';
  const deletedAt = (data[0] as Record<string, unknown> | null)?.deleted_at;
  if (typeof deletedAt === 'string' && deletedAt !== '') return 'deleted';
  return toEditedEntry(data[0]);
}

/**
 * Everything the form needs. `entryId` opens that entry (B-2); otherwise the form adds to the budget
 * from the address when the caller can edit it, else to their own (B-3).
 */
export async function loadForm(
  client: EntryClient,
  { budgetId, entryId }: { budgetId: string | null; entryId: string | null },
  now: Date = new Date(),
): Promise<FormState> {
  try {
    const [budgets, categories, timeZone] = await Promise.all([
      loadBudgets(client),
      // The same Supabase client, seen through the shapes those files declare.
      loadCategories(client as unknown as CategoryTableClient),
      loadTimeZone(client as unknown as HomeClient),
    ]);
    if (!budgets || !categories) return { status: 'error' };
    const today = todayIn(timeZone, now);

    if (entryId) {
      const entry = await loadEntry(client, entryId);
      if (entry === null) return { status: 'error' };
      if (entry === 'none') return { status: 'unavailable' };
      if (entry === 'deleted') return { status: 'deleted' };
      const budget = budgets.find((b) => b.id === entry.budgetId);
      if (!budget) return { status: 'unavailable' };
      const [accounts, parts] = await Promise.all([
        loadEntryAccounts(client, [budget.id]),
        entry.categoryId === null && entry.direction === 'expense'
          ? loadParts(client as unknown as SplitClient, [entry.id])
          : Promise.resolve(new Map<string, SavedPart[]>()),
      ]);
      if (!accounts || !parts) return { status: 'error' };
      const readOnly = !budget.canEdit || budget.archivedAt !== null;
      return {
        status: 'ok',
        budgets: [budget],
        budget,
        accounts,
        categories,
        today,
        entry,
        parts: parts.get(entry.id) ?? [],
        readOnly,
      };
    }

    const editable = editableBudgets(budgets);
    const budget = pickBudget(editable, budgetId);
    if (!budget) return { status: 'no-budget' };
    const accounts = await loadEntryAccounts(
      client,
      editable.map((b) => b.id),
    );
    if (!accounts) return { status: 'error' };
    return { status: 'ok', budgets: editable, budget, accounts, categories, today, entry: null, parts: [], readOnly: false };
  } catch {
    return { status: 'error' };
  }
}

/** A new entry's id comes back so Favourites (STEW-160) can be made from it. */
export type SaveResult = { ok: true; id?: string } | { ok: false; message: string; reload?: boolean };

const failure = (error: DbError | null | undefined): SaveResult => ({
  ok: false,
  message: messageFor(error),
  reload: error?.code === '23503',
});

/** Adds a new entry (AC1). */
export async function addEntry(client: EntryClient, account: EntryAccount, draft: Draft): Promise<SaveResult> {
  try {
    const { data, error } = await client.from('transactions').insert(toInsert(account, draft)).select('id');
    if (error) return failure(error);
    const row: unknown = Array.isArray(data) ? data[0] : null;
    const id = typeof row === 'object' && row !== null ? (row as Record<string, unknown>).id : undefined;
    return typeof id === 'string' ? { ok: true, id } : { ok: true };
  } catch {
    return { ok: false, message: ENTRY_MESSAGES.failed };
  }
}

/** Changes an entry (AC2); a refused change reads back no row and says so (AC3). */
export async function changeEntry(client: EntryClient, entryId: string, draft: Draft): Promise<SaveResult> {
  try {
    const { data, error } = await client.from('transactions').update(toUpdate(draft)).eq('id', entryId).select('id');
    if (error) return failure(error);
    if (!Array.isArray(data) || data.length === 0) return { ok: false, message: ENTRY_MESSAGES.notAllowed };
    return { ok: true };
  } catch {
    return { ok: false, message: ENTRY_MESSAGES.failed };
  }
}

/**
 * Deletes an entry (a time in deleted_at) or brings it back (null) (S6.4 AC2; DIP-S6.4 D-4). The
 * database lets only someone who can edit the budget do either; a refused change reads back no row.
 */
export async function setEntryDeleted(
  client: EntryClient,
  entryId: string,
  deleted: boolean,
  now: Date = new Date(),
): Promise<SaveResult> {
  try {
    const { data, error } = await client
      .from('transactions')
      .update({ deleted_at: deleted ? now.toISOString() : null })
      .eq('id', entryId)
      .select('id');
    if (error) return { ok: false, message: error.code === '42501' ? ENTRY_MESSAGES.notAllowed : ENTRY_MESSAGES.failed };
    if (!Array.isArray(data) || data.length === 0) return { ok: false, message: ENTRY_MESSAGES.notAllowed };
    return { ok: true };
  } catch {
    return { ok: false, message: ENTRY_MESSAGES.failed };
  }
}

/**
 * Saves a split entry, new or changed, or turns a split entry back into one category, in one call
 * (S11.6; DIP-S11.6 D-3). A refused change says so in plain words.
 */
export async function saveSplitEntry(
  client: SplitClient,
  args: SaveSplitArgs,
  currency: string,
): Promise<SaveResult> {
  try {
    const { error } = await client.rpc('save_split_entry', args);
    if (!error) return { ok: true };
    const message = splitMessageFor(error, args.p_amount, currency);
    return message ? { ok: false, message } : failure(error);
  } catch {
    return { ok: false, message: ENTRY_MESSAGES.failed };
  }
}
