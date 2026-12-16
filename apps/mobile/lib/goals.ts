// Savings goals (S6.8; DIP-S6.8 B-1 to B-4, D-1 to D-7). A goal is its own savings account with a
// target and an optional date (balance_records kind 'goal'). Money moves in or out only through the
// database function move_goal_money(), which saves both halves together, refuses a take-out larger
// than the goal's balance (AC4) and keeps moves out of spending and the daily limit. The database is
// the real gate; my_budgets() tells the phone where the person may add or move money, so buttons that
// would always fail aren't shown. Every decision the screens make is here.
import type { SupabaseClient } from '@supabase/supabase-js';
import { accountNameError, loadBudgets, type Budget } from './accounts';
import { loadHouseholdId, type HouseholdIdClient } from './categories';
import { isCalendarDate } from './calendar';
import { loadTimeZone, pickDefault, sortBudgetsForPicker, todayIn, type HomeClient } from './home';
import { formatMoney, parseAmount, toAmount } from './money';

export const GOALS_PATH = '/goals';
/** Entries shown under History on the Goal screen. */
export const GOAL_HISTORY_LIMIT = 20;

export const GOAL_TEXT = {
  title: 'Savings goals',
  goalTitle: 'Savings goal',
  newGoal: 'New goal',
  empty: 'No savings goals yet.',
  reached: 'Reached',
  reachedLine: 'You reached your goal!',
  toGo: (amount: string) => `${amount} to go`,
  of: (amount: string) => `of ${amount}`,
  savedOf: (saved: string, target: string) => `${saved} of ${target}`,
  by: (date: string) => `By ${date}`,
  ownAccount: "This goal is its own savings account. Money here isn't part of your spending money.",
  putIn: 'Put in money',
  takeOut: 'Take money out',
  putInTitle: 'Put money in',
  takeOutTitle: 'Take money out',
  from: 'From',
  to: 'To',
  amountLabel: (currency: string) => `Amount (${currency})`,
  amountPlaceholder: '0.00',
  save: 'Save',
  saving: 'Saving…',
  cancel: 'Cancel',
  history: 'History',
  started: 'Started this goal',
  nameLabel: 'Name',
  targetLabel: (currency: string) => `Target (${currency})`,
  dateLabel: 'Target date (optional)',
  addDate: 'Add a date',
  removeDate: 'No date',
  earlier: 'One month earlier',
  later: 'One month later',
  noAccount: 'Add an account to this budget first, then you can put money in.',
  cantAdd: "You can't add goals to this budget.",
  chooseBudget: 'Choose budget',
  unavailable: "This goal isn't available.",
  loadFailed: "Couldn't load savings goals. Check your connection and try again.",
  noBudget: "Your account doesn't have a budget yet.",
  tryAgain: 'Try again',
  open: (name: string) => `Open ${name}`,
  edit: 'Edit goal',
  editTitle: 'Change this goal',
  entryTitle: 'Change this entry',
  entryDate: 'Date',
  noteLabel: 'Note (optional)',
  deleteEntry: 'Delete',
  deleting: 'Deleting…',
  undo: 'Undo',
  openEntry: (description: string) => `Change ${description}`,
} as const;

export const GOAL_MESSAGES = {
  targetFormat: 'Enter a target like 150 or 150.50.',
  targetRange: 'Use a target above 0 and up to 1,000,000.',
  amountFormat: 'Enter an amount like 8 or 8.50.',
  amountRange: 'Use an amount above 0 and up to 1,000,000.',
  tooMuch: (amount: string) => `You can't take out more than this goal has: ${amount}.`,
  pickAccount: 'Choose an account.',
  notAllowed: "You can't change this goal.",
  gone: "This goal or account isn't available anymore.",
  failed: "Couldn't save. Check your connection and try again.",
  putIn: 'Money put in.',
  takenOut: 'Money taken out.',
  changed: 'Goal saved.',
  datePast: 'Pick today or a later date.',
  entryChanged: 'Entry saved.',
  entryDeleted: 'Entry deleted.',
  entryBack: 'Entry brought back.',
  entryGone: "This entry can't be changed anymore.",
  entryDate: 'Pick a day from when this goal started up to today.',
  noteLong: 'Keep the note to 120 characters or fewer.',
  belowZero: 'That would leave this goal below zero.',
} as const;

/** The longest note on a goal entry (STEW-167 D-5). */
export const GOAL_NOTE_MAX = 120;

export type MoveDirection = 'in' | 'out';

export interface Goal {
  id: string;
  householdId: string;
  budgetId: string;
  name: string;
  currency: string;
  target: number;
  targetDate: string | null;
  openingBalance: number;
  balance: number;
  createdAt: string;
}

export interface MoveAccount {
  id: string;
  name: string;
  balance: number;
  isMainSpending: boolean;
}

export interface GoalEntry {
  id: string;
  description: string;
  occurredOn: string;
  moneyIn: boolean;
  amount: number;
  /** The move both halves share; null for an entry that isn't a move. */
  transferId: string | null;
  /** A Put in or Take out the person may change or delete (STEW-167 D-2): not a leftover move. */
  editable: boolean;
}

// --- Rules ---------------------------------------------------------------------------------

export { accountNameError as goalNameError };

type Checked = { ok: true; value: number } | { ok: false; message: string };

/** A positive amount up to 1,000,000, as typed; or the message for it. */
function positive(text: string, format: string, range: string): Checked {
  const parsed = parseAmount(text);
  if (!parsed.ok) return { ok: false, message: parsed.kind === 'range' ? range : format };
  if (parsed.value <= 0) return { ok: false, message: range };
  return parsed;
}

export function targetFrom(text: string): Checked {
  return positive(text, GOAL_MESSAGES.targetFormat, GOAL_MESSAGES.targetRange);
}

export function amountFrom(text: string): Checked {
  return positive(text, GOAL_MESSAGES.amountFormat, GOAL_MESSAGES.amountRange);
}

const cents = (value: number) => Math.round(value * 100);

/** How far along a goal is: the ring's share (0 to 1), what's left, and whether it's reached (AC3). */
export function progress(balance: number, target: number): { share: number; left: number; reached: boolean } {
  const reached = target > 0 && cents(balance) >= cents(target);
  const share = target > 0 ? Math.min(Math.max(balance / target, 0), 1) : 0;
  return { share: reached ? 1 : share, left: reached ? 0 : (cents(target) - cents(balance)) / 100, reached };
}

/**
 * The whole percent shown in the middle of the Goal screen's ring. It rounds down, so 99.6% shows as
 * 99% and only a reached goal shows 100%.
 */
export function savedPercent(balance: number, target: number): string {
  if (progress(balance, target).reached) return '100%';
  // Whole cents, so 29 of 100 is 29% (0.29 * 100 in floats is 28.999...).
  const whole = cents(target) > 0 ? Math.floor((cents(balance) * 100) / cents(target)) : 0;
  return `${Math.min(Math.max(whole, 0), 99)}%`;
}

/** The "to go" line, or the AC3 line once the goal is reached. */
export function progressLine(goal: Pick<Goal, 'balance' | 'target' | 'currency'>): string {
  const p = progress(goal.balance, goal.target);
  return p.reached ? GOAL_TEXT.reachedLine : GOAL_TEXT.toGo(formatMoney(p.left, goal.currency));
}

/** A YYYY-MM-DD date n months away, on the same day or the month's last day when shorter. */
export function addMonths(date: string, months: number): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7)) - 1 + months;
  const day = Number(date.slice(8, 10));
  const first = new Date(Date.UTC(year, month, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(day, last))).toISOString().slice(0, 10);
}

/** The target date after a step, never before today (D-2). */
export function stepTargetDate(date: string, months: number, today: string): string {
  const next = addMonths(date, months);
  return next < today ? date : next;
}

export function canStepEarlier(date: string, today: string): boolean {
  return addMonths(date, -1) >= today;
}

/** Not reached first, then by name. */
export function sortGoals<T extends Pick<Goal, 'name' | 'balance' | 'target'>>(goals: readonly T[]): T[] {
  return [...goals].sort(
    (a, b) =>
      Number(progress(a.balance, a.target).reached) - Number(progress(b.balance, b.target).reached) ||
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
  );
}

/** Where money can come from or go to (B-2): the main spending account first, then by name. */
export function sortMoveAccounts(accounts: readonly MoveAccount[]): MoveAccount[] {
  return [...accounts].sort(
    (a, b) => Number(b.isMainSpending) - Number(a.isMainSpending) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
  );
}

/** Why this move can't be sent, or null. The take-out check here is a courtesy; the database refuses too (AC4). */
export function moveProblem(direction: MoveDirection, amount: number, goal: Pick<Goal, 'balance' | 'currency'>): string | null {
  if (direction === 'out' && cents(amount) > cents(goal.balance)) {
    return GOAL_MESSAGES.tooMuch(formatMoney(Math.max(goal.balance, 0), goal.currency));
  }
  return null;
}

export interface DbError {
  code?: string;
  message?: string;
}

/** What to tell the person when the database refuses a move. */
export function moveMessage(error: DbError, goal: Pick<Goal, 'balance' | 'currency'>): string {
  const text = error.message ?? '';
  if (text.includes('goal_balance_too_low')) return GOAL_MESSAGES.tooMuch(formatMoney(Math.max(goal.balance, 0), goal.currency));
  if (error.code === '42501' || text.includes('not_allowed')) return GOAL_MESSAGES.notAllowed;
  if (/budget_unavailable|goal_unavailable|account_unavailable/.test(text)) return GOAL_MESSAGES.gone;
  return GOAL_MESSAGES.failed;
}

/** A YYYY-MM-DD date with the month written out ("March 13, 2027" in English). */
export function longDate(date: string, locale?: string): string {
  const value = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T12:00:00`) : new Date(date);
  if (Number.isNaN(value.getTime())) return date;
  return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', day: 'numeric' }).format(value);
}

/** "By March 13, 2027" for a goal's date. */
export function targetDateLine(date: string, locale?: string): string {
  return GOAL_TEXT.by(longDate(date, locale));
}

export const goalHref = (id: string) => `/goal?id=${encodeURIComponent(id)}`;
export const newGoalHref = (budgetId: string) => `/new-goal?budget=${encodeURIComponent(budgetId)}`;
export const goalsHref = (budgetId: string) => `${GOALS_PATH}?budget=${encodeURIComponent(budgetId)}`;

// --- Reading -------------------------------------------------------------------------------

type Result = { data: unknown; error: DbError | null };

export interface Query extends PromiseLike<Result> {
  eq(column: string, value: string): Query;
  in(column: string, values: readonly string[]): Query;
  is(column: string, value: null): Query;
  order(column: string, options: { ascending: boolean }): Query;
  limit(count: number): Query;
}

export interface NewGoalRow {
  household_id: string;
  budget_id: string;
  kind: 'goal';
  name: string;
  currency: string;
  target_amount: number;
  target_date: string | null;
}

export interface GoalChange {
  name: string;
  target_amount: number;
  target_date: string | null;
}

export interface UpdateQuery {
  eq(column: string, value: string): UpdateQuery;
  select(columns: 'id'): PromiseLike<Result>;
}

export interface GoalsClient {
  rpc(fn: 'my_budgets'): PromiseLike<Result>;
  rpc(
    fn: 'move_goal_money',
    args: { p_goal_id: string; p_account_id: string; p_amount: number; p_direction: MoveDirection },
  ): PromiseLike<Result>;
  rpc(
    fn: 'change_goal_move',
    args: { p_transfer_id: string; p_amount: number; p_occurred_on: string; p_note: string | null },
  ): PromiseLike<Result>;
  rpc(fn: 'set_goal_move_deleted', args: { p_transfer_id: string; p_deleted: boolean }): PromiseLike<Result>;
  from(table: string): {
    select(columns: string): Query;
    insert(values: NewGoalRow): { select(columns: 'id'): PromiseLike<Result> };
    update(values: GoalChange): UpdateQuery;
  };
}

/** The app's Supabase client, seen through the few calls this file makes (as in accounts.ts). */
export function asGoalsClient(client: SupabaseClient): GoalsClient {
  return client as unknown as GoalsClient;
}

const str = (v: unknown): v is string => typeof v === 'string' && v !== '';
const strOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string';
const GOAL_COLUMNS = 'id, household_id, budget_id, name, currency, opening_balance, target_amount, target_date, created_at';
const ACCOUNT_COLUMNS = 'id, name, opening_balance, is_main_spending';

function toGoal(value: unknown, totals: ReadonlyMap<string, number>): Goal | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  const opening = toAmount(r.opening_balance);
  const target = toAmount(r.target_amount);
  if (!str(r.id) || !str(r.household_id) || !str(r.budget_id) || typeof r.name !== 'string' || !str(r.currency)) return null;
  if (opening === null || target === null || !strOrNull(r.target_date) || !str(r.created_at)) return null;
  return {
    id: r.id,
    householdId: r.household_id,
    budgetId: r.budget_id,
    name: r.name,
    currency: r.currency.trim(),
    target,
    targetDate: r.target_date,
    openingBalance: opening,
    balance: totals.get(r.id) ?? opening,
    createdAt: r.created_at,
  };
}

function toMoveAccount(value: unknown, totals: ReadonlyMap<string, number>): MoveAccount | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  const opening = toAmount(r.opening_balance);
  if (!str(r.id) || typeof r.name !== 'string' || opening === null || typeof r.is_main_spending !== 'boolean') return null;
  return { id: r.id, name: r.name, balance: totals.get(r.id) ?? opening, isMainSpending: r.is_main_spending };
}

function toGoalEntry(value: unknown): GoalEntry | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  const amount = toAmount(r.amount);
  if (!str(r.id) || typeof r.description !== 'string' || !str(r.occurred_on) || amount === null) return null;
  if (r.direction !== 'income' && r.direction !== 'expense') return null;
  const transferId = r.transfer_id === undefined || r.transfer_id === null ? null : str(r.transfer_id) ? r.transfer_id : undefined;
  if (transferId === undefined) return null;
  return {
    id: r.id,
    description: r.description,
    occurredOn: r.occurred_on,
    moneyIn: r.direction === 'income',
    amount,
    transferId,
    editable: transferId !== null,
  };
}

/** The transfer ids among these that are leftover moves (STEW-120), which stay fixed (B-2); null if unread. */
async function loadLeftoverMoves(client: GoalsClient, transferIds: readonly string[]): Promise<Set<string> | null> {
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

const idsOf = (rows: unknown[]): string[] =>
  rows.flatMap((row) => {
    const id = typeof row === 'object' && row !== null ? (row as Record<string, unknown>).id : undefined;
    return str(id) ? [id] : [];
  });

async function loadTotals(client: GoalsClient, ids: readonly string[]): Promise<Map<string, number> | null> {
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

function readAll<T>(rows: unknown[], read: (row: unknown) => T | null): T[] | null {
  const out: T[] = [];
  for (const row of rows) {
    const item = read(row);
    if (item === null) return null;
    out.push(item);
  }
  return out;
}

export type GoalsState =
  | { status: 'ok'; budgets: Budget[]; budget: Budget; canEdit: boolean; goals: Goal[] }
  | { status: 'no-budget' }
  | { status: 'error' };

/** The live goals of one budget (the one asked for if listed, else the person's own). */
export async function loadGoals(client: GoalsClient, budgetId: string | null): Promise<GoalsState> {
  try {
    const all = await loadBudgets(client);
    if (!all) return { status: 'error' };
    const budgets = sortBudgetsForPicker(all);
    const budget = pickDefault(budgets, budgetId);
    if (!budget) return { status: 'no-budget' };
    const { data, error } = await client
      .from('balance_records')
      .select(GOAL_COLUMNS)
      .eq('budget_id', budget.id)
      .eq('kind', 'goal')
      .is('archived_at', null)
      .is('deleted_at', null);
    if (error || !Array.isArray(data)) return { status: 'error' };
    const totals = await loadTotals(client, idsOf(data));
    if (!totals) return { status: 'error' };
    const goals = readAll(data, (row) => toGoal(row, totals));
    if (!goals) return { status: 'error' };
    return { status: 'ok', budgets, budget, canEdit: budget.canEdit && budget.archivedAt === null, goals: sortGoals(goals) };
  } catch {
    return { status: 'error' };
  }
}

export type GoalDetail =
  | {
      status: 'ok';
      goal: Goal;
      budget: Budget;
      canEdit: boolean;
      accounts: MoveAccount[];
      history: GoalEntry[];
      today: string;
      /** The goal's first day in the household's time zone: the earliest day an entry can move to. */
      firstDay: string;
    }
  | { status: 'unavailable' }
  | { status: 'error' };

/** One goal, its balance, its latest entries, where money can come from (B-2), and today for Edit goal's calendar. */
export async function loadGoal(client: GoalsClient, id: string, now: Date = new Date()): Promise<GoalDetail> {
  if (!str(id)) return { status: 'unavailable' };
  try {
    const [budgets, timeZone] = await Promise.all([
      loadBudgets(client),
      // The same Supabase client, seen through the shape home.ts declares.
      loadTimeZone(client as unknown as HomeClient),
    ]);
    if (!budgets) return { status: 'error' };
    const found = await client
      .from('balance_records')
      .select(GOAL_COLUMNS)
      .eq('id', id)
      .eq('kind', 'goal')
      .is('archived_at', null)
      .is('deleted_at', null);
    if (found.error || !Array.isArray(found.data)) return { status: 'error' };
    if (found.data.length === 0) return { status: 'unavailable' };
    const row = found.data[0] as unknown;
    const budgetId = typeof row === 'object' && row !== null ? (row as Record<string, unknown>).budget_id : undefined;
    const budget = budgets.find((b) => b.id === budgetId);
    if (!budget) return { status: 'unavailable' };

    const accountRows = await client
      .from('balance_records')
      .select(ACCOUNT_COLUMNS)
      .eq('budget_id', budget.id)
      .in('kind', ['account', 'savings'])
      .is('archived_at', null)
      .is('deleted_at', null);
    if (accountRows.error || !Array.isArray(accountRows.data)) return { status: 'error' };
    const totals = await loadTotals(client, [id, ...idsOf(accountRows.data)]);
    if (!totals) return { status: 'error' };
    const goal = toGoal(row, totals);
    const accounts = readAll(accountRows.data, (r) => toMoveAccount(r, totals));
    if (!goal || !accounts) return { status: 'error' };

    const entries = await client
      .from('transactions')
      .select('id, description, occurred_on, direction, amount, transfer_id')
      .eq('balance_record_id', id)
      .is('deleted_at', null)
      .order('occurred_on', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(GOAL_HISTORY_LIMIT);
    if (entries.error || !Array.isArray(entries.data)) return { status: 'error' };
    const read = readAll(entries.data, toGoalEntry);
    if (!read) return { status: 'error' };
    const fixed = await loadLeftoverMoves(client, [...new Set(read.flatMap((e) => (e.transferId ? [e.transferId] : [])))]);
    if (!fixed) return { status: 'error' };
    const history = read.map((e) => (e.transferId && fixed.has(e.transferId) ? { ...e, editable: false } : e));
    const today = todayIn(timeZone, now);
    const started = new Date(goal.createdAt);
    const firstDay = Number.isNaN(started.getTime()) ? today : todayIn(timeZone, started);

    return {
      status: 'ok',
      goal,
      budget,
      canEdit: budget.canEdit && budget.archivedAt === null,
      accounts: sortMoveAccounts(accounts),
      history,
      today,
      firstDay: firstDay > today ? today : firstDay,
    };
  } catch {
    return { status: 'error' };
  }
}

export type NewGoalState =
  | { status: 'ok'; budget: Budget; householdId: string | null; today: string }
  | { status: 'not-allowed' }
  | { status: 'error' };

/** What the New goal form needs: the budget (only one the person may edit), the household, today. */
export async function loadNewGoal(client: GoalsClient, budgetId: string | null, now: Date = new Date()): Promise<NewGoalState> {
  try {
    const [budgets, householdId, timeZone] = await Promise.all([
      loadBudgets(client),
      // The same Supabase client, seen through the shapes those files declare.
      loadHouseholdId(client as unknown as HouseholdIdClient),
      loadTimeZone(client as unknown as HomeClient),
    ]);
    if (!budgets) return { status: 'error' };
    const budget = budgets.find((b) => b.id === budgetId);
    if (!budget || !budget.canEdit || budget.archivedAt !== null) return { status: 'not-allowed' };
    return { status: 'ok', budget, householdId, today: todayIn(timeZone, now) };
  } catch {
    return { status: 'error' };
  }
}

// --- Writing -------------------------------------------------------------------------------

export interface NewGoal {
  name: string;
  target: string;
  date: string | null;
}

export type AddResult = { ok: true; id: string } | { ok: false; message: string };

/** Checks the form, then adds the goal (AC1): kind goal, opening balance 0, target and optional date. */
export async function addGoal(client: GoalsClient, householdId: string | null, budget: Budget, input: NewGoal): Promise<AddResult> {
  const nameProblem = accountNameError(input.name);
  if (nameProblem) return { ok: false, message: nameProblem };
  const target = targetFrom(input.target);
  if (!target.ok) return target;
  if (!budget.canEdit || budget.archivedAt !== null) return { ok: false, message: GOAL_MESSAGES.notAllowed };
  if (!householdId) return { ok: false, message: GOAL_MESSAGES.failed };
  try {
    const { data, error } = await client
      .from('balance_records')
      .insert({
        household_id: householdId,
        budget_id: budget.id,
        kind: 'goal',
        name: input.name.trim(),
        currency: budget.currency,
        target_amount: target.value,
        target_date: input.date,
      })
      .select('id');
    if (error) return { ok: false, message: error.code === '42501' ? GOAL_MESSAGES.notAllowed : GOAL_MESSAGES.failed };
    const first: unknown = Array.isArray(data) ? data[0] : undefined;
    const id = typeof first === 'object' && first !== null ? (first as Record<string, unknown>).id : undefined;
    return str(id) ? { ok: true, id } : { ok: false, message: GOAL_MESSAGES.failed };
  } catch {
    return { ok: false, message: GOAL_MESSAGES.failed };
  }
}

export type MoveResult = { ok: true; message: string } | { ok: false; message: string };

/** Puts money in or takes it out (AC2, AC4) through the database function. */
export async function moveMoney(
  client: GoalsClient,
  goal: Pick<Goal, 'id' | 'balance' | 'currency'>,
  accountId: string | null,
  amountText: string,
  direction: MoveDirection,
): Promise<MoveResult> {
  const amount = amountFrom(amountText);
  if (!amount.ok) return amount;
  if (!accountId) return { ok: false, message: GOAL_MESSAGES.pickAccount };
  const problem = moveProblem(direction, amount.value, goal);
  if (problem) return { ok: false, message: problem };
  try {
    const { error } = await client.rpc('move_goal_money', {
      p_goal_id: goal.id,
      p_account_id: accountId,
      p_amount: amount.value,
      p_direction: direction,
    });
    if (error) return { ok: false, message: moveMessage(error, goal) };
    return { ok: true, message: direction === 'in' ? GOAL_MESSAGES.putIn : GOAL_MESSAGES.takenOut };
  } catch {
    return { ok: false, message: GOAL_MESSAGES.failed };
  }
}

export interface GoalEdit {
  name: string;
  target: string;
  /** The target date as picked ("2027-03-13"), or null for no date. */
  date: string | null;
}

/**
 * Changes a goal's name, target and target date (STEW-158, STEW-166). The same people who may put
 * money in may change it: the budget's owner, and a parent for a child under 18 (can_edit_budget,
 * which the balance_records update rule already enforces). A new date follows New goal's rule:
 * today or later. A date the goal already has may stay, even once it has passed. Nothing saved
 * means the database said no.
 */
export async function changeGoal(
  client: GoalsClient,
  goal: Pick<Goal, 'id' | 'targetDate'>,
  canEdit: boolean,
  input: GoalEdit,
  today: string,
): Promise<MoveResult> {
  const nameProblem = accountNameError(input.name);
  if (nameProblem) return { ok: false, message: nameProblem };
  const target = targetFrom(input.target);
  if (!target.ok) return target;
  const dateProblem = goalDateProblem(input.date, goal.targetDate, today);
  if (dateProblem) return { ok: false, message: dateProblem };
  if (!canEdit) return { ok: false, message: GOAL_MESSAGES.notAllowed };
  try {
    const { data, error } = await client
      .from('balance_records')
      .update({ name: input.name.trim(), target_amount: target.value, target_date: input.date })
      .eq('id', goal.id)
      .eq('kind', 'goal')
      .select('id');
    if (error) return { ok: false, message: error.code === '42501' ? GOAL_MESSAGES.notAllowed : GOAL_MESSAGES.failed };
    if (!Array.isArray(data) || data.length === 0) return { ok: false, message: GOAL_MESSAGES.notAllowed };
    return { ok: true, message: GOAL_MESSAGES.changed };
  } catch {
    return { ok: false, message: GOAL_MESSAGES.failed };
  }
}

/** Why a goal's date can't be saved, or null: no date, the date it already has, or a real day from today on. */
export function goalDateProblem(date: string | null, current: string | null, today: string): string | null {
  if (date === null || date === current) return null;
  if (!isCalendarDate(date) || date < today) return GOAL_MESSAGES.datePast;
  return null;
}

/** The form's starting text for a goal's target: whole amounts without cents, else two places. */
export function targetText(target: number): string {
  return Number.isInteger(target) ? String(target) : target.toFixed(2);
}

// --- Changing or deleting a Put in or Take out (STEW-167) ------------------------------------
// Both halves of a move stay locked to the phone; change_goal_move() and set_goal_move_deleted()
// change them together and check who may (D-1, D-3). The phone's checks only spare a round trip.

export interface GoalEntryEdit {
  amount: string;
  date: string;
  note: string;
}

/** Each refusal of change_goal_move and set_goal_move_deleted in plain words (D-9). */
export function goalEntryMessage(error: DbError): string {
  const text = `${error.message ?? ''}`;
  if (error.code === '42501' || text.includes('not_allowed')) return GOAL_MESSAGES.notAllowed;
  if (text.includes('goal_balance_too_low')) return GOAL_MESSAGES.belowZero;
  if (text.includes('move_unavailable')) return GOAL_MESSAGES.entryGone;
  if (/budget_unavailable|goal_unavailable|account_unavailable/.test(text)) return GOAL_MESSAGES.gone;
  if (text.includes('amount_invalid')) return GOAL_MESSAGES.amountRange;
  if (text.includes('date_invalid')) return GOAL_MESSAGES.entryDate;
  if (text.includes('note_invalid')) return GOAL_MESSAGES.noteLong;
  return GOAL_MESSAGES.failed;
}

/**
 * The note to send (D-5): null keeps the descriptions when the note is the entry's own text,
 * '' puts back the automatic ones when it was cleared, else the trimmed note for both halves.
 */
export function noteToSend(note: string, current: string): string | null {
  const trimmed = note.trim();
  if (trimmed === current.trim()) return null;
  return trimmed;
}

type EntryChecked = { ok: true; amount: number; date: string; note: string | null } | { ok: false; message: string };

/** The phone's checks on an entry change: the amount rule, a day from the goal's first day to today, a short note. */
export function goalEntryProblem(entry: Pick<GoalEntry, 'description'>, input: GoalEntryEdit, firstDay: string, today: string): EntryChecked {
  const amount = amountFrom(input.amount);
  if (!amount.ok) return amount;
  if (!isCalendarDate(input.date) || input.date > today || input.date < firstDay) return { ok: false, message: GOAL_MESSAGES.entryDate };
  if (input.note.trim().length > GOAL_NOTE_MAX) return { ok: false, message: GOAL_MESSAGES.noteLong };
  return { ok: true, amount: amount.value, date: input.date, note: noteToSend(input.note, entry.description) };
}

/** Changes the amount, date and note of a Put in or Take out, on both halves together. */
export async function changeGoalMove(
  client: GoalsClient,
  entry: Pick<GoalEntry, 'transferId' | 'editable' | 'description'>,
  canEdit: boolean,
  input: GoalEntryEdit,
  firstDay: string,
  today: string,
): Promise<MoveResult> {
  if (!canEdit) return { ok: false, message: GOAL_MESSAGES.notAllowed };
  if (!entry.transferId || !entry.editable) return { ok: false, message: GOAL_MESSAGES.entryGone };
  const checked = goalEntryProblem(entry, input, firstDay, today);
  if (!checked.ok) return checked;
  try {
    const { error } = await client.rpc('change_goal_move', {
      p_transfer_id: entry.transferId,
      p_amount: checked.amount,
      p_occurred_on: checked.date,
      p_note: checked.note,
    });
    if (error) return { ok: false, message: goalEntryMessage(error) };
    return { ok: true, message: GOAL_MESSAGES.entryChanged };
  } catch {
    return { ok: false, message: GOAL_MESSAGES.failed };
  }
}

/** Deletes a Put in or Take out (both halves), or brings a deleted one back (Undo). */
export async function setGoalMoveDeleted(
  client: GoalsClient,
  transferId: string | null,
  canEdit: boolean,
  deleted: boolean,
): Promise<MoveResult> {
  if (!canEdit) return { ok: false, message: GOAL_MESSAGES.notAllowed };
  if (!transferId) return { ok: false, message: GOAL_MESSAGES.entryGone };
  try {
    const { error } = await client.rpc('set_goal_move_deleted', { p_transfer_id: transferId, p_deleted: deleted });
    if (error) return { ok: false, message: goalEntryMessage(error) };
    return { ok: true, message: deleted ? GOAL_MESSAGES.entryDeleted : GOAL_MESSAGES.entryBack };
  } catch {
    return { ok: false, message: GOAL_MESSAGES.failed };
  }
}
