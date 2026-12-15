// Periods and first setup (S6.5; DIP-S6.5 D-1 to D-6). Home shows the picked budget (S6.2): first
// setup while it has no period, otherwise the period picker and that month's plan and spending. The database
// makes each new month and copies the plan once (ensure_period); first setup and plan changes go
// through set_up_budget and save_plan, whose rules refuse bad amounts and people without edit
// rights. Every decision the screen makes is here.
import type { SupabaseClient } from '@supabase/supabase-js';
import { ACCOUNT_KINDS, loadBudgets, type Budget } from './accounts';
import {
  kindOf,
  loadReceived,
  loadSpending,
  loadTimeZone,
  pickDefault,
  sortBudgetsForPicker,
  type CategoryKind,
  type Spending,
} from './home';
import { loadMe } from './me';
import type { RpcClient } from './idle-settings';
import { parseAmount, toAmount } from './money';

export const PERIOD_TEXT = {
  setupTitle: 'Set up your budget',
  setupHelp: 'Three short steps, then this month starts.',
  stepCategories: 'Categories',
  stepAccount: 'An account',
  stepAmounts: 'This month’s amounts',
  done: 'Done',
  doneChange: 'Done · Change',
  reopenLabel: (step: string) => `${step}, Done. Change`,
  closeStep: 'Done with this step',
  editAccounts: 'Edit accounts',
  inBudget: (names: readonly string[]) => `In this budget: ${names.join(', ')}`,
  useStarter: 'Use these categories',
  editCategories: 'Edit categories',
  askParent: 'Ask a parent to add categories first.',
  addAccountHelp: 'Add the account this budget’s money is in.',
  amountsHelp: 'How much you plan to spend in each category this month. Leave a box empty for 0.',
  amountLabel: (category: string, currency: string) => `${category} (${currency})`,
  start: 'Start this month',
  notSetUp: 'This budget isn’t set up yet.',
  noBudget: 'You don’t have a budget yet.',
  previous: 'Previous month',
  next: 'Next month',
  choosePeriod: 'Choose a month',
  plan: 'Plan',
  planned: (total: string) => `Planned ${total}`,
  noPlan: 'Nothing planned for this month.',
  editPlan: 'Edit plan',
  save: 'Save plan',
  cancel: 'Cancel',
  loadFailed: 'Couldn’t load your budget. Check your connection and try again.',
  tryAgain: 'Try again',
} as const;

export const PERIOD_MESSAGES = {
  amountFormat: 'Enter an amount like 25 or 25.50.',
  amountRange: 'Use an amount from 0 to 1,000,000.',
  notAllowed: 'You can’t change the plan for this budget.',
  alreadySetUp: 'This month was just set up by someone else.',
  categoryGone: 'A category was just removed. The list was reloaded.',
  failed: 'Couldn’t save. Check your connection and try again.',
  setUp: 'This month is set up.',
  saved: 'Plan saved.',
} as const;

export interface Period {
  id: string;
  startDate: string;
  endDate: string;
}

export interface CategoryRef {
  id: string;
  name: string;
  deleted: boolean;
  /** Money in, or Money out when absent (DIP-STEW-149 D-1). */
  kind?: CategoryKind;
}

/** One row of a plan: the category, and its amount for the month (null when it has no line). */
export interface PlanRow {
  categoryId: string;
  name: string;
  amount: number | null;
  /** 'income' for a Money in row, listed after the others under "Money in"; absent for Money out (DIP-STEW-149 D-4). */
  kind?: 'income';
}

export type StepState = 'done' | 'todo' | 'ask-parent' | 'waiting';

export interface SetupSteps {
  categories: StepState;
  account: StepState;
  amounts: StepState;
}

/** What a month's two blocks (left to spend, Categories) are drawn from: My budget and Child home. */
export interface MonthFigures {
  currency: string;
  categories: readonly CategoryRef[];
  lines: Map<string, number>;
  spent: Spending;
  received: Spending;
  period: Period | undefined;
  timeZone: string | null;
}

export type BudgetHome =
  | { status: 'error' }
  | { status: 'no-budget' }
  | { status: 'not-set-up'; budget: Budget; budgets: Budget[] }
  | {
      status: 'setup';
      budget: Budget;
      budgets: Budget[];
      categories: CategoryRef[];
      hasAccount: boolean;
      /** This budget's live accounts' names, A to Z (archived and deleted left out); shown when the account step is reopened (DIP-S6.9). */
      accountNames: string[];
      isParent: boolean;
    }
  | {
      status: 'ok';
      budget: Budget;
      budgets: Budget[];
      periods: Period[];
      currentId: string;
      categories: CategoryRef[];
      lines: Map<string, number>;
      spent: Spending;
      /** Money in by category (DIP-STEW-149 D-3). */
      received: Spending;
      timeZone: string | null;
    };

// --- Pure helpers ------------------------------------------------------------------------------

function dateOf(value: string): Date {
  return new Date(`${value}T12:00:00`);
}

/** "December 2026" in the phone's own language. */
export function periodLabel(startDate: string, locale?: string): string {
  const date = dateOf(startDate);
  if (Number.isNaN(date.getTime())) return startDate;
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(date);
}

/** Newest first, as the picker lists them. */
export function sortPeriods(periods: readonly Period[]): Period[] {
  return [...periods].sort((a, b) => (a.startDate < b.startDate ? 1 : a.startDate > b.startDate ? -1 : 0));
}

/**
 * The month before (-1) or after (+1) the chosen one among the budget's periods, or null at either
 * end. The picker never goes past the newest period, which is this month.
 */
export function stepPeriod(periods: readonly Period[], chosenId: string, direction: -1 | 1): string | null {
  const sorted = sortPeriods(periods);
  const index = sorted.findIndex((p) => p.id === chosenId);
  if (index < 0) return null;
  const target = sorted[index - direction];
  return target ? target.id : null;
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/**
 * The plan's rows: every live category (with its amount, or null), then any deleted category that
 * still has a line in this month, each group by name. Money out categories come first, then Money
 * in ones in the same order (DIP-STEW-149 D-4).
 */
export function planRows(categories: readonly CategoryRef[], lines: ReadonlyMap<string, number>): PlanRow[] {
  const ordered = (kind: CategoryKind) => {
    const of = categories.filter((c) => (c.kind ?? 'expense') === kind);
    return [...of.filter((c) => !c.deleted).sort(byName), ...of.filter((c) => c.deleted && lines.has(c.id)).sort(byName)];
  };
  return [...ordered('expense'), ...ordered('income')].map((c) => ({
    categoryId: c.id,
    name: c.name,
    amount: lines.get(c.id) ?? null,
    ...(c.kind === 'income' ? { kind: 'income' as const } : {}),
  }));
}

/** The planned spending typed so far; boxes that can't be read yet count as 0, Money in rows not at all. */
export function typedTotal(rows: readonly PlanRow[], typed: Readonly<Record<string, string>>): number {
  let cents = 0;
  for (const row of rows) {
    if (row.kind === 'income') continue;
    const parsed = parseAmount(typed[row.categoryId] ?? '', true);
    if (parsed.ok) cents += Math.round(parsed.value * 100);
  }
  return cents / 100;
}

/** The plan's total, to the cent. */
export function planTotal(lines: ReadonlyMap<string, number>): number {
  let cents = 0;
  for (const amount of lines.values()) cents += Math.round(amount * 100);
  return cents / 100;
}

/** Where each first-setup step stands. Each step waits for the one before it. */
export function setupSteps(state: { liveCategories: number; hasAccount: boolean; isParent: boolean }): SetupSteps {
  const categories: StepState = state.liveCategories > 0 ? 'done' : state.isParent ? 'todo' : 'ask-parent';
  const account: StepState = categories !== 'done' ? 'waiting' : state.hasAccount ? 'done' : 'todo';
  const amounts: StepState = account !== 'done' ? 'waiting' : 'todo';
  return { categories, account, amounts };
}

/** A finished setup step that can be opened again (DIP-S6.9). Amounts is never one: finishing it starts the month. */
export type ReopenableStep = 'categories' | 'account';

export interface StepView {
  /** Whether the step's content shows: a step to do, or the Done step that was reopened. */
  open: boolean;
  /** Whether the Done step can be tapped to open it again. */
  canReopen: boolean;
}

/**
 * How each first-setup step shows, given which Done step (if any) was reopened (DIP-S6.9 B-2, B-3).
 * Categories reopen only for a parent, the one who could do that step; An account for anyone in
 * setup. A reopened step that is no longer Done (emptied elsewhere) is simply to do again, and
 * `reopened` comes back null so the mark is dropped. Only one step is open at a time.
 */
export function setupView(
  steps: SetupSteps,
  reopened: ReopenableStep | null,
  isParent: boolean,
): { categories: StepView; account: StepView; amounts: StepView; reopened: ReopenableStep | null } {
  const kept = reopened !== null && steps[reopened] === 'done' ? reopened : null;
  const view = (step: ReopenableStep, mayReopen: boolean): StepView => {
    const state = steps[step];
    if (state === 'done') return { open: kept === step, canReopen: mayReopen };
    return { open: state === 'todo' || state === 'ask-parent', canReopen: false };
  };
  return {
    categories: view('categories', isParent && kept !== 'categories'),
    account: view('account', kept !== 'account'),
    amounts: { open: steps.amounts === 'todo', canReopen: false },
    reopened: kept,
  };
}

export interface LineInput {
  category_id: string;
  planned_amount: number;
}

/**
 * The amounts typed for the live categories, as the functions take them (empty is 0); or the
 * first problem, with the category it belongs to.
 */
export function linesFrom(
  rows: readonly PlanRow[],
  typed: Readonly<Record<string, string>>,
): { ok: true; lines: LineInput[] } | { ok: false; categoryId: string; message: string } {
  const lines: LineInput[] = [];
  for (const row of rows) {
    const parsed = parseAmount(typed[row.categoryId] ?? '', true);
    if (!parsed.ok) {
      return {
        ok: false,
        categoryId: row.categoryId,
        message: parsed.kind === 'range' ? PERIOD_MESSAGES.amountRange : PERIOD_MESSAGES.amountFormat,
      };
    }
    lines.push({ category_id: row.categoryId, planned_amount: parsed.value });
  }
  return { ok: true, lines };
}

/** The amount boxes filled from a month's plan: 25 shows as "25", 25.5 as "25.50", none as empty. */
export function typedFrom(rows: readonly PlanRow[]): Record<string, string> {
  const typed: Record<string, string> = {};
  for (const row of rows) {
    if (row.amount === null) typed[row.categoryId] = '';
    else typed[row.categoryId] = Number.isInteger(row.amount) ? String(row.amount) : row.amount.toFixed(2);
  }
  return typed;
}

interface DbError {
  code?: string;
  message?: string;
}

export type SaveResult = { ok: true; message: string } | { ok: false; message: string; reload?: boolean };

/** The database's refusal in plain words; reload when the screen's data is out of date. */
export function messageFor(error: DbError | null | undefined): { message: string; reload: boolean } {
  const code = error?.code;
  const text = error?.message ?? '';
  if (code === '42501') return { message: PERIOD_MESSAGES.notAllowed, reload: false };
  if (code === '23514') return { message: PERIOD_MESSAGES.amountRange, reload: false };
  if (code === '22P02') return { message: PERIOD_MESSAGES.amountFormat, reload: false };
  if (code === 'P0001') {
    if (text.includes('already_set_up')) return { message: PERIOD_MESSAGES.alreadySetUp, reload: true };
    if (text.includes('category_unavailable')) return { message: PERIOD_MESSAGES.categoryGone, reload: true };
    if (text.includes('budget_unavailable') || text.includes('period_unavailable')) {
      return { message: PERIOD_MESSAGES.notAllowed, reload: false };
    }
  }
  return { message: PERIOD_MESSAGES.failed, reload: false };
}

// --- Reading and writing -----------------------------------------------------------------------

type Result = { data: unknown; error: DbError | null };

interface Query extends PromiseLike<Result> {
  eq(column: string, value: string): Query;
  in(column: string, values: readonly string[]): Query;
  is(column: string, value: null): Query;
}

/** The calls this file makes; the Supabase client provides them. */
export interface PeriodsClient {
  rpc(fn: 'my_budgets'): PromiseLike<Result>;
  rpc(fn: 'my_person'): PromiseLike<Result>;
  rpc(fn: 'ensure_period', args: { p_budget_id: string }): PromiseLike<Result>;
  rpc(fn: 'set_up_budget', args: { p_budget_id: string; p_lines: LineInput[] }): PromiseLike<Result>;
  rpc(fn: 'save_plan', args: { p_period_id: string; p_lines: LineInput[] }): PromiseLike<Result>;
  from(table: string): { select(columns: string): Query };
}

/** The app's Supabase client, seen through the calls this file makes (same reason as asAccountsClient). */
export function asPeriodsClient(client: SupabaseClient): PeriodsClient {
  return client as unknown as PeriodsClient;
}

const str = (v: unknown): v is string => typeof v === 'string' && v !== '';

function toPeriod(value: unknown): Period | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  if (!str(r.id) || !str(r.start_date) || !str(r.end_date)) return null;
  return { id: r.id, startDate: r.start_date, endDate: r.end_date };
}

export function readPeriods(data: unknown): Period[] | null {
  if (!Array.isArray(data)) return null;
  const periods: Period[] = [];
  for (const row of data as unknown[]) {
    const period = toPeriod(row);
    if (!period) return null;
    periods.push(period);
  }
  return periods;
}

export async function loadCategoryRefs(client: PeriodsClient): Promise<CategoryRef[] | null> {
  const { data, error } = await client.from('categories').select('id, name, deleted_at, kind');
  if (error || !Array.isArray(data)) return null;
  const categories: CategoryRef[] = [];
  for (const row of data as unknown[]) {
    if (typeof row !== 'object' || row === null) return null;
    const r = row as Record<string, unknown>;
    if (!str(r.id) || typeof r.name !== 'string') return null;
    const deleted = r.deleted_at !== null && r.deleted_at !== undefined;
    categories.push({ id: r.id, name: r.name, deleted, ...(kindOf(r.kind) === 'income' ? { kind: 'income' as const } : {}) });
  }
  return categories;
}

/** One month's planned amounts by category; null when they can't be read. */
export async function loadPlan(client: PeriodsClient, periodId: string): Promise<Map<string, number> | null> {
  try {
    const { data, error } = await client.from('budget_lines').select('category_id, planned_amount').eq('period_id', periodId);
    if (error || !Array.isArray(data)) return null;
    const lines = new Map<string, number>();
    for (const row of data as unknown[]) {
      if (typeof row !== 'object' || row === null) return null;
      const r = row as Record<string, unknown>;
      const amount = toAmount(r.planned_amount);
      if (!str(r.category_id) || amount === null) return null;
      lines.set(r.category_id, amount);
    }
    return lines;
  } catch {
    return null;
  }
}

/** The names of this budget's live accounts, A to Z (archived and deleted left out); null if the read failed. */
async function liveAccountNames(client: PeriodsClient, budgetId: string): Promise<string[] | null> {
  const { data, error } = await client
    .from('balance_records')
    .select('id, name')
    .eq('budget_id', budgetId)
    .in('kind', ACCOUNT_KINDS)
    .is('archived_at', null)
    .is('deleted_at', null);
  if (error || !Array.isArray(data)) return null;
  return (data as { name?: unknown }[])
    .map((row) => (typeof row.name === 'string' ? row.name : ''))
    .filter((name) => name !== '')
    .sort((a, b) => a.localeCompare(b));
}

/** Home's view of a budget with no period yet: first setup's three steps. */
export type SetupHome = Extract<BudgetHome, { status: 'setup' }>;

/**
 * A budget with no period yet (DIP-S6.5 D-3): first setup for someone who may edit it, else a plain
 * line. "Parent" is the caller's own role. Used by Home and by Child home for a child's own budget.
 */
export async function firstSetupFor(
  client: PeriodsClient,
  budget: Budget,
  budgets: Budget[],
  categories: CategoryRef[],
): Promise<BudgetHome> {
  if (!budget.canEdit) return { status: 'not-set-up', budget, budgets };
  const accountNames = await liveAccountNames(client, budget.id);
  if (accountNames === null) return { status: 'error' };
  const hasAccount = accountNames.length > 0;
  const me = await loadMe(client as unknown as RpcClient);
  if (me.status !== 'ok') return { status: 'error' };
  return { status: 'setup', budget, budgets, categories, hasAccount, accountNames, isParent: me.me.role === 'parent' };
}

/**
 * Home's budget (DIP-S6.2 D-2, B-3): the one picked, else the person's own, else the first they may
 * see. ensure_period makes this month (and any missed months) first; with no period at all, first
 * setup is shown to someone who may edit the budget, and "parent" there is the caller's own role.
 */
export async function loadBudgetHome(client: PeriodsClient, pickedId?: string | null): Promise<BudgetHome> {
  try {
    const all = await loadBudgets(client);
    if (!all) return { status: 'error' };
    const budgets = sortBudgetsForPicker(all);
    const budget = pickDefault(budgets, pickedId);
    if (!budget) return { status: 'no-budget' };

    const ensured = await client.rpc('ensure_period', { p_budget_id: budget.id });
    const current = ensured.error ? null : readPeriods(ensured.data);
    if (!current) return { status: 'error' };

    const categories = await loadCategoryRefs(client);
    if (!categories) return { status: 'error' };

    const thisMonth = current[0];
    if (!thisMonth) return await firstSetupFor(client, budget, budgets, categories);

    const listed = await client.from('periods').select('id, start_date, end_date').eq('budget_id', budget.id);
    const periods = listed.error ? null : readPeriods(listed.data);
    if (!periods) return { status: 'error' };
    const [lines, spent, received, timeZone] = await Promise.all([
      loadPlan(client, thisMonth.id),
      loadSpending(client, thisMonth.id),
      loadReceived(client, thisMonth.id),
      loadTimeZone(client),
    ]);
    if (!lines || !spent || !received) return { status: 'error' };
    return {
      status: 'ok',
      budget,
      budgets,
      periods: sortPeriods(periods),
      currentId: thisMonth.id,
      categories,
      lines,
      spent,
      received,
      timeZone,
    };
  } catch {
    return { status: 'error' };
  }
}

async function save(call: PromiseLike<Result>, success: string): Promise<SaveResult> {
  try {
    const { error } = await call;
    if (!error) return { ok: true, message: success };
    const { message, reload } = messageFor(error);
    return { ok: false, message, reload };
  } catch {
    return { ok: false, message: PERIOD_MESSAGES.failed };
  }
}

/** First setup: this month's period and its amounts in one step. */
export function setUpBudget(client: PeriodsClient, budgetId: string, lines: LineInput[]): Promise<SaveResult> {
  return save(client.rpc('set_up_budget', { p_budget_id: budgetId, p_lines: lines }), PERIOD_MESSAGES.setUp);
}

/** A plan change for one month. */
export function savePlan(client: PeriodsClient, periodId: string, lines: LineInput[]): Promise<SaveResult> {
  return save(client.rpc('save_plan', { p_period_id: periodId, p_lines: lines }), PERIOD_MESSAGES.saved);
}
