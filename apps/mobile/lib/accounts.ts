// Accounts and savings (S6.7; DIP-S6.7 D-2 to D-7). Each budget's money places: accounts and
// savings, each with an opening balance and a current balance worked out by the database
// (balance_record_totals). Archive only sets archived_at; nothing is removed, so entries and the
// balance stay. The database is the real gate (S2.4 read and write rules); my_budgets() tells the
// phone where the person may add or archive, so buttons that would always fail aren't shown.
// Every decision the screens make is here.
import type { SupabaseClient } from '@supabase/supabase-js';
import { parseAmount, toAmount } from './money';
import { PERSON_ROLES, type PersonRole } from './me';

/** Same limit as the database's balance_records name check (characters a person sees). */
export const ACCOUNT_NAME_MAX = 60;
/** Entries shown on the detail screen; the full list is S6.4. */
export const HISTORY_LIMIT = 20;

export const ACCOUNT_KINDS = ['account', 'savings'] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

export const KIND_LABELS: Readonly<Record<AccountKind, string>> = {
  account: 'Spending',
  // STEW-168 B-2 (a), STEW-172: savings records are holding accounts (Wardrobe, Car maintenance).
  savings: 'Holding',
};

export const ACCOUNTS_PATH = '/accounts';

export const ACCOUNT_TEXT = {
  title: 'Accounts',
  mine: 'My accounts',
  household: 'Household',
  theirs: (name: string) => `${name}’s accounts`,
  add: 'Add account',
  cancel: 'Cancel',
  nameLabel: 'Name',
  typeLabel: 'Type',
  openingLabel: (currency: string) => `Opening balance (${currency})`,
  openingPlaceholder: '0.00',
  empty: 'No accounts yet.',
  // STEW-172: one budget at a time, its accounts grouped by kind.
  chooseBudget: 'Choose budget',
  groups: { account: 'Spending', savings: 'Holding', goal: 'Savings goals' },
  holdingHint: 'Money set aside for something that comes up, like Wardrobe or car maintenance.',
  goalLine: (balance: string, target: string) => `${balance} of ${target}`,
  spendingMoney: 'Spending money',
  archivedRow: (n: number) => `Archived (${n})`,
  archivedBadge: 'Archived',
  archivedOn: (date: string) => `Archived on ${date}`,
  opening: (amount: string) => `Opening balance ${amount}`,
  history: 'History',
  noEntries: 'No entries yet.',
  archive: 'Archive account',
  restore: 'Restore account',
  archiveConfirm: 'Archive',
  confirmArchive: (name: string) => `Archive “${name}”? It won't show when you pick an account, and its history stays.`,
  unavailable: "This account isn't available.",
  loadFailed: "Couldn't load accounts. Check your connection and try again.",
  tryAgain: 'Try again',
  open: (name: string) => `Open ${name}`,
  edit: 'Edit account',
  editTitle: 'Change this account',
  save: 'Save',
  saving: 'Saving…',
  openingNote: 'Changing the opening balance changes the current balance by the same amount.',
} as const;

export const ACCOUNT_MESSAGES = {
  emptyName: 'Enter a name.',
  tooLong: `Use ${ACCOUNT_NAME_MAX} characters or fewer.`,
  amountFormat: 'Enter an amount like 25 or 25.50.',
  amountRange: 'Use an amount from 0 to 1,000,000.',
  notAllowed: "You can't change accounts in this budget.",
  failed: "Couldn't save. Check your connection and try again.",
  added: 'Account added.',
  archived: 'Account archived.',
  restored: 'Account restored.',
  changed: 'Account saved.',
} as const;

export interface Budget {
  id: string;
  kind: 'personal' | 'household';
  name: string;
  ownerName: string | null;
  ownerRole: PersonRole | null;
  isMine: boolean;
  currency: string;
  archivedAt: string | null;
  canEdit: boolean;
}

export interface Account {
  id: string;
  householdId: string;
  budgetId: string;
  kind: AccountKind;
  name: string;
  currency: string;
  openingBalance: number;
  currentBalance: number;
  isMainSpending: boolean;
  archivedAt: string | null;
  deletedAt: string | null;
}

export interface Entry {
  id: string;
  description: string;
  occurredOn: string;
  moneyIn: boolean;
  amount: number;
}

export interface Section {
  budget: Budget;
  title: string;
  live: Account[];
  archived: Account[];
  /** STEW-172: the budget's live savings goals, by name; each opens on the Goal screen. */
  goals: GoalRow[];
}

/** A live savings goal as the Accounts screen lists it (STEW-172). */
export interface GoalRow {
  id: string;
  budgetId: string;
  name: string;
  currency: string;
  balance: number;
  target: number;
}

/** STEW-172: the budget shown (the one picked if still listed, else the first: the person's own). */
export function pickSection(sections: readonly Section[], budgetId: string | null): Section | null {
  return sections.find((s) => s.budget.id === budgetId) ?? sections[0] ?? null;
}

/** STEW-172: a section's live accounts split into Spending and Holding, each in the section's order. */
export function groupAccounts(live: readonly Account[]): { account: Account[]; savings: Account[] } {
  return { account: live.filter((a) => a.kind === 'account'), savings: live.filter((a) => a.kind === 'savings') };
}

/** Trimmed name; why it can't be saved, or null when it can. */
export function accountNameError(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed === '') return ACCOUNT_MESSAGES.emptyName;
  if (Array.from(trimmed).length > ACCOUNT_NAME_MAX) return ACCOUNT_MESSAGES.tooLong;
  return null;
}

/** The opening balance as typed (empty is 0), or the message for it. */
export function openingBalanceFrom(text: string): { ok: true; value: number } | { ok: false; message: string } {
  const parsed = parseAmount(text, true);
  if (parsed.ok) return parsed;
  return { ok: false, message: parsed.kind === 'range' ? ACCOUNT_MESSAGES.amountRange : ACCOUNT_MESSAGES.amountFormat };
}

export function sectionTitle(budget: Budget): string {
  if (budget.isMine) return ACCOUNT_TEXT.mine;
  if (budget.kind === 'household') return ACCOUNT_TEXT.household;
  return ACCOUNT_TEXT.theirs(budget.ownerName?.trim() || budget.name);
}

/** Live budgets only: the person's own first, then the household's, then other people's by name. */
export function sortSections(budgets: readonly Budget[]): Budget[] {
  const rank = (b: Budget) => (b.isMine ? 0 : b.kind === 'household' ? 1 : 2);
  return budgets
    .filter((b) => b.archivedAt === null)
    .sort((a, b) => {
      const byRank = rank(a) - rank(b);
      if (byRank !== 0) return byRank;
      return sectionTitle(a).localeCompare(sectionTitle(b), undefined, { sensitivity: 'base' });
    });
}

const byName = (a: Account, b: Account) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.name.localeCompare(b.name);

/** Live and archived accounts, each sorted by name; the main spending account first among the live. */
export function splitArchived(accounts: readonly Account[]): { live: Account[]; archived: Account[] } {
  const visible = accounts.filter((a) => a.deletedAt === null);
  const live = visible
    .filter((a) => a.archivedAt === null)
    .sort((a, b) => Number(b.isMainSpending) - Number(a.isMainSpending) || byName(a, b));
  const archived = visible.filter((a) => a.archivedAt !== null).sort(byName);
  return { live, archived };
}

/** What a picker (S6.3, S6.4) may offer: accounts and savings that are neither archived nor deleted. */
export function pickableAccounts<T extends { kind: string; archivedAt: string | null; deletedAt: string | null }>(
  records: readonly T[],
): T[] {
  return records.filter(
    (r) => r.archivedAt === null && r.deletedAt === null && (ACCOUNT_KINDS as readonly string[]).includes(r.kind),
  );
}

export function buildSections(budgets: readonly Budget[], accounts: readonly Account[], goals: readonly GoalRow[] = []): Section[] {
  return sortSections(budgets).map((budget) => ({
    budget,
    title: sectionTitle(budget),
    ...splitArchived(accounts.filter((a) => a.budgetId === budget.id)),
    goals: goals
      .filter((g) => g.budgetId === budget.id)
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.name.localeCompare(b.name)),
  }));
}

/** "Spending money" shows only on a live main spending account (a child's, B-3). */
export function isSpendingMoney(account: Account): boolean {
  return account.isMainSpending && account.archivedAt === null;
}

interface DbError {
  code?: string;
}

export function messageFor(error: DbError | null | undefined): string {
  return error?.code === '42501' ? ACCOUNT_MESSAGES.notAllowed : ACCOUNT_MESSAGES.failed;
}

// --- Reading -------------------------------------------------------------------------------

type Result = { data: unknown; error: DbError | null };

/** The query calls this file makes; the Supabase client provides them. */
export interface Query extends PromiseLike<Result> {
  eq(column: string, value: string): Query;
  in(column: string, values: readonly string[]): Query;
  is(column: string, value: null): Query;
  order(column: string, options: { ascending: boolean }): Query;
  limit(count: number): Query;
}

export interface AccountsClient {
  rpc(fn: 'my_budgets'): PromiseLike<Result>;
  from(table: string): {
    select(columns: string): Query;
    insert(values: NewAccountRow): PromiseLike<Result>;
    update(values: { archived_at: string | null } | AccountChange): UpdateQuery;
  };
}

/** The columns Edit account may change. Never kind or is_main_spending (STEW-159). */
export interface AccountChange {
  name: string;
  opening_balance: number;
}

export interface UpdateQuery {
  eq(column: string, value: string): UpdateQuery;
  in(column: string, values: readonly string[]): UpdateQuery;
  select(columns: 'id'): PromiseLike<Result>;
}

/**
 * The app's Supabase client, seen through the few calls this file makes. The client's own generic
 * types are too deep for TypeScript to compare with this shape, so the screens convert it here once.
 */
export function asAccountsClient(client: SupabaseClient): AccountsClient {
  return client as unknown as AccountsClient;
}

export interface NewAccountRow {
  household_id: string;
  budget_id: string;
  kind: AccountKind;
  name: string;
  currency: string;
  opening_balance: number;
}

const str = (v: unknown): v is string => typeof v === 'string' && v !== '';
const strOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string';
const isKind = (v: unknown): v is AccountKind => typeof v === 'string' && (ACCOUNT_KINDS as readonly string[]).includes(v);
const isRole = (v: unknown): v is PersonRole => typeof v === 'string' && (PERSON_ROLES as readonly string[]).includes(v);

function toBudget(value: unknown): Budget | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  if (!str(r.id) || (r.kind !== 'personal' && r.kind !== 'household') || typeof r.name !== 'string') return null;
  if (typeof r.is_mine !== 'boolean' || typeof r.can_edit !== 'boolean' || !str(r.currency)) return null;
  if (!strOrNull(r.archived_at) || !strOrNull(r.owner_display_name)) return null;
  if (r.owner_role !== null && !isRole(r.owner_role)) return null;
  return {
    id: r.id,
    kind: r.kind,
    name: r.name,
    ownerName: r.owner_display_name,
    ownerRole: r.owner_role,
    isMine: r.is_mine,
    currency: r.currency.trim(),
    archivedAt: r.archived_at,
    canEdit: r.can_edit,
  };
}

/** Goals (S6.8) and unknown kinds are skipped, not errors; a broken row is an error. */
function toAccount(value: unknown, totals: ReadonlyMap<string, number>): Account | null | 'skip' {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  if (!isKind(r.kind)) return 'skip';
  const opening = toAmount(r.opening_balance);
  if (!str(r.id) || !str(r.household_id) || !str(r.budget_id) || typeof r.name !== 'string' || !str(r.currency)) return null;
  if (opening === null || typeof r.is_main_spending !== 'boolean' || !strOrNull(r.archived_at) || !strOrNull(r.deleted_at)) return null;
  return {
    id: r.id,
    householdId: r.household_id,
    budgetId: r.budget_id,
    kind: r.kind,
    name: r.name,
    currency: r.currency.trim(),
    openingBalance: opening,
    currentBalance: totals.get(r.id) ?? opening,
    isMainSpending: r.is_main_spending,
    archivedAt: r.archived_at,
    deletedAt: r.deleted_at,
  };
}

function toEntry(value: unknown): Entry | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  const amount = toAmount(r.amount);
  if (!str(r.id) || typeof r.description !== 'string' || !str(r.occurred_on) || amount === null) return null;
  if (r.direction !== 'income' && r.direction !== 'expense') return null;
  return { id: r.id, description: r.description, occurredOn: r.occurred_on, moneyIn: r.direction === 'income', amount };
}

const RECORD_COLUMNS = 'id, household_id, budget_id, kind, name, currency, opening_balance, is_main_spending, archived_at, deleted_at, target_amount';

/** STEW-172: a live goal row from the same read, or 'skip' for anything else; null when it can't be read. */
function toGoalRow(value: unknown, totals: ReadonlyMap<string, number>): GoalRow | null | 'skip' {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  if (r.kind !== 'goal' || r.archived_at !== null || r.deleted_at !== null) return 'skip';
  const opening = toAmount(r.opening_balance);
  const target = toAmount(r.target_amount);
  if (!str(r.id) || !str(r.budget_id) || typeof r.name !== 'string' || !str(r.currency) || opening === null || target === null) return null;
  return { id: r.id, budgetId: r.budget_id, name: r.name, currency: r.currency.trim(), balance: totals.get(r.id) ?? opening, target };
}

/** The budgets my_budgets() returns for the caller; null when the answer can't be read. Also used by S6.5. */
export async function loadBudgets(client: Pick<AccountsClient, 'rpc'>): Promise<Budget[] | null> {
  const { data, error } = await client.rpc('my_budgets');
  if (error || !Array.isArray(data)) return null;
  const budgets: Budget[] = [];
  for (const row of data as unknown[]) {
    const budget = toBudget(row);
    if (!budget) return null;
    budgets.push(budget);
  }
  return budgets;
}

async function loadTotals(client: AccountsClient, ids: readonly string[]): Promise<Map<string, number> | null> {
  const totals = new Map<string, number>();
  if (ids.length === 0) return totals;
  const { data, error } = await client.from('balance_record_totals').select('balance_record_id, current_balance').in('balance_record_id', ids);
  if (error || !Array.isArray(data)) return null;
  for (const row of data as unknown[]) {
    if (typeof row !== 'object' || row === null) return null;
    const r = row as Record<string, unknown>;
    const current = toAmount(r.current_balance);
    if (!str(r.balance_record_id)) return null;
    if (current !== null) totals.set(r.balance_record_id, current);
  }
  return totals;
}

function readAccounts(rows: unknown, totals: ReadonlyMap<string, number>): Account[] | null {
  if (!Array.isArray(rows)) return null;
  const accounts: Account[] = [];
  for (const row of rows as unknown[]) {
    const account = toAccount(row, totals);
    if (account === null) return null;
    if (account !== 'skip') accounts.push(account);
  }
  return accounts;
}

/** Every section the person may see, with its accounts and their balances; null when anything fails. */
export async function loadAccounts(client: AccountsClient): Promise<Section[] | null> {
  try {
    const budgets = await loadBudgets(client);
    if (!budgets) return null;
    const ids = sortSections(budgets).map((b) => b.id);
    if (ids.length === 0) return [];
    const { data, error } = await client
      .from('balance_records')
      .select(RECORD_COLUMNS)
      .in('budget_id', ids)
      .in('kind', [...ACCOUNT_KINDS, 'goal'])
      .is('deleted_at', null);
    if (error || !Array.isArray(data)) return null;
    const recordIds: string[] = [];
    for (const row of data as unknown[]) {
      const rowId = typeof row === 'object' && row !== null ? (row as Record<string, unknown>).id : undefined;
      if (str(rowId)) recordIds.push(rowId);
    }
    const totals = await loadTotals(client, recordIds);
    if (!totals) return null;
    const accounts = readAccounts(data, totals);
    const goals: GoalRow[] = [];
    for (const row of data as unknown[]) {
      const goal = toGoalRow(row, totals);
      if (goal === null) return null;
      if (goal !== 'skip') goals.push(goal);
    }
    return accounts ? buildSections(budgets, accounts, goals) : null;
  } catch {
    return null;
  }
}

export type AccountDetail =
  | { status: 'ok'; account: Account; canEdit: boolean; entries: Entry[] }
  | { status: 'unavailable' }
  | { status: 'error' };

/** One account, whether the person may archive it, and its latest entries. */
export async function loadAccount(client: AccountsClient, id: string): Promise<AccountDetail> {
  if (!str(id)) return { status: 'unavailable' };
  try {
    const budgets = await loadBudgets(client);
    if (!budgets) return { status: 'error' };
    const { data, error } = await client.from('balance_records').select(RECORD_COLUMNS).eq('id', id).is('deleted_at', null);
    if (error || !Array.isArray(data)) return { status: 'error' };
    if (data.length === 0) return { status: 'unavailable' };
    const totals = await loadTotals(client, [id]);
    if (!totals) return { status: 'error' };
    const accounts = readAccounts(data, totals);
    if (!accounts) return { status: 'error' };
    const account = accounts[0];
    const budget = account ? budgets.find((b) => b.id === account.budgetId) : undefined;
    if (!account || !budget) return { status: 'unavailable' };
    const history = await client
      .from('transactions')
      .select('id, description, occurred_on, direction, amount')
      .eq('balance_record_id', id)
      .is('deleted_at', null)
      .order('occurred_on', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(HISTORY_LIMIT);
    if (history.error || !Array.isArray(history.data)) return { status: 'error' };
    const entries: Entry[] = [];
    for (const row of history.data as unknown[]) {
      const entry = toEntry(row);
      if (!entry) return { status: 'error' };
      entries.push(entry);
    }
    return { status: 'ok', account, canEdit: budget.canEdit, entries };
  } catch {
    return { status: 'error' };
  }
}

// --- Writing -------------------------------------------------------------------------------

export type SaveResult = { ok: true; message: string } | { ok: false; message: string };

export interface NewAccount {
  name: string;
  kind: AccountKind;
  opening: string;
}

/** Checks the form, then adds the record. Never sends is_main_spending: the database decides it (B-3). */
export async function addAccount(
  client: AccountsClient,
  householdId: string | null,
  budget: Budget,
  input: NewAccount,
): Promise<SaveResult> {
  const nameProblem = accountNameError(input.name);
  if (nameProblem) return { ok: false, message: nameProblem };
  const opening = openingBalanceFrom(input.opening);
  if (!opening.ok) return opening;
  if (!budget.canEdit) return { ok: false, message: ACCOUNT_MESSAGES.notAllowed };
  if (!householdId) return { ok: false, message: ACCOUNT_MESSAGES.failed };
  try {
    const { error } = await client.from('balance_records').insert({
      household_id: householdId,
      budget_id: budget.id,
      kind: input.kind,
      name: input.name.trim(),
      currency: budget.currency,
      opening_balance: opening.value,
    });
    return error ? { ok: false, message: messageFor(error) } : { ok: true, message: ACCOUNT_MESSAGES.added };
  } catch {
    return { ok: false, message: ACCOUNT_MESSAGES.failed };
  }
}

/** Archive (sets archived_at) or restore (clears it). Nothing else about the account changes. */
export async function setArchived(client: AccountsClient, id: string, archived: boolean, now = new Date()): Promise<SaveResult> {
  try {
    const { data, error } = await client
      .from('balance_records')
      .update({ archived_at: archived ? now.toISOString() : null })
      .eq('id', id)
      .select('id');
    if (error) return { ok: false, message: messageFor(error) };
    // The write rule hides the row from anyone who may not change it, so no row comes back.
    if (!Array.isArray(data) || data.length !== 1) return { ok: false, message: ACCOUNT_MESSAGES.notAllowed };
    return { ok: true, message: archived ? ACCOUNT_MESSAGES.archived : ACCOUNT_MESSAGES.restored };
  } catch {
    return { ok: false, message: ACCOUNT_MESSAGES.failed };
  }
}

export interface AccountEdit {
  name: string;
  opening: string;
}

/**
 * Changes an account's name and opening balance (STEW-159). The current balance is the opening
 * balance plus entries, so it moves by the same amount. The same people who may add or archive it
 * may change it (the balance_records update rule, can_edit_budget); the type and the main
 * spending flag stay as they are. Nothing saved means the database said no.
 */
export async function changeAccount(
  client: AccountsClient,
  account: Pick<Account, 'id'>,
  canEdit: boolean,
  input: AccountEdit,
): Promise<SaveResult> {
  const nameProblem = accountNameError(input.name);
  if (nameProblem) return { ok: false, message: nameProblem };
  const opening = openingBalanceFrom(input.opening);
  if (!opening.ok) return opening;
  if (!canEdit) return { ok: false, message: ACCOUNT_MESSAGES.notAllowed };
  try {
    const { data, error } = await client
      .from('balance_records')
      .update({ name: input.name.trim(), opening_balance: opening.value })
      .eq('id', account.id)
      .in('kind', ACCOUNT_KINDS)
      .select('id');
    if (error) return { ok: false, message: messageFor(error) };
    if (!Array.isArray(data) || data.length !== 1) return { ok: false, message: ACCOUNT_MESSAGES.notAllowed };
    return { ok: true, message: ACCOUNT_MESSAGES.changed };
  } catch {
    return { ok: false, message: ACCOUNT_MESSAGES.failed };
  }
}

/** The form's starting text for an amount: whole amounts without cents, else two places. */
export function amountText(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

/** A date from the database (yyyy-mm-dd or a timestamp) in the phone's own date style. */
export function formatDate(value: string, locale?: string): string {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00`) : new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric' }).format(date);
}
