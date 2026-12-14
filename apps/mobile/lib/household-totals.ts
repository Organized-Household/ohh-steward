// Household totals (S6.6 AC1–AC3; DIP-S6.6 B-1 a, B-2 a, D-1 to D-3). Parents see every budget they
// may view added up by category for a month. The figures come from household_totals(), which runs
// with the caller's rights, so it returns only budgets can_view_budget allows. The note naming the
// budgets left out comes from household_budgets_left_out(): names and a reason, never an amount.
// Every decision the screen makes is here, as pure functions (rows in, cards out).
// Money in categories (DIP-STEW-149 D-6): their planned amount is expected income, not spending, so
// it is left out of the totals; money out in one still counts, under "Money out in <name>".
// (The DIP names this file lib/household.ts; that name was already taken by the banner's alias
// reader, so the totals live here.)
import type { Budget } from './accounts';
import { loadBudgets } from './accounts';
import { budgetLabel, HOME_TEXT, kindOf, loadTimeZone, sortBudgetsForPicker, todayIn, type HomeClient } from './home';
import type { RpcClient } from './idle-settings';
import { loadMe } from './me';
import { toAmount } from './money';

export const HOUSEHOLD_PATH = '/household';

export const HOUSEHOLD_TEXT = {
  title: 'Household totals',
  subtitle: 'Every budget you can see, added up by category.',
  all: 'All',
  chooseBudget: 'Show budget',
  spentSoFar: (count: number) => `Spent so far, ${count === 1 ? '1 budget' : `${count} budgets`}`,
  ofPlanned: (planned: string) => `of ${planned} planned`,
  byCategory: 'By category',
  from: (labels: readonly string[]) => labels.join(', '),
  noCategory: HOME_TEXT.noCategory,
  unnamedCategory: 'Unnamed category',
  empty: 'Nothing planned or spent this month.',
  parentsOnly: 'Only parents can see household totals.',
  loadFailed: 'Couldn’t load household totals. Check your connection and try again.',
  tryAgain: 'Try again',
  previous: 'Previous month',
  next: 'Next month',
} as const;

/** One row of household_totals(): a budget's plan and spending in one category (null = none). */
export interface TotalRow {
  budgetId: string;
  categoryId: string | null;
  planned: number;
  spent: number;
}

export type LeftOutReason = 'privacy_between_parents' | 'other_adult';

/** One budget left out of the totals: whose it is and why. Never an amount (D-2). */
export interface LeftOut {
  name: string;
  reason: LeftOutReason;
}

const str = (value: unknown): value is string => typeof value === 'string' && value !== '';
const cents = (value: number) => Math.round(value * 100);

/** The function's rows; null when any row has an unexpected shape. */
export function toTotals(data: unknown): TotalRow[] | null {
  if (!Array.isArray(data)) return null;
  const rows: TotalRow[] = [];
  for (const value of data as unknown[]) {
    if (typeof value !== 'object' || value === null) return null;
    const r = value as Record<string, unknown>;
    const planned = toAmount(r.planned);
    const spent = toAmount(r.spent);
    if (!str(r.budget_id) || !(r.category_id === null || str(r.category_id)) || planned === null || spent === null) return null;
    rows.push({ budgetId: r.budget_id, categoryId: r.category_id, planned, spent });
  }
  return rows;
}

/** The left-out list; null when any row has an unexpected shape. Any field but a name and a reason is ignored. */
export function toLeftOut(data: unknown): LeftOut[] | null {
  if (!Array.isArray(data)) return null;
  const list: LeftOut[] = [];
  for (const value of data as unknown[]) {
    if (typeof value !== 'object' || value === null) return null;
    const r = value as Record<string, unknown>;
    if (!str(r.owner_display_name)) return null;
    if (r.reason !== 'privacy_between_parents' && r.reason !== 'other_adult') return null;
    list.push({ name: r.owner_display_name, reason: r.reason });
  }
  return list;
}

/** The note under the totals (D-3): one name, two names, or a count; null when nothing is left out. */
export function leftOutNote(list: readonly LeftOut[]): string | null {
  const names = list.map((l) => l.name);
  if (names.length === 0) return null;
  if (names.length === 1) return `${names[0]}'s budget is private, so it isn't in these totals.`;
  if (names.length === 2) return `${names[0]}'s and ${names[1]}'s budgets are private, so they aren't in these totals.`;
  return `${names.length} budgets are private, so they aren't in these totals.`;
}

/** The chips (B-2 a): the budgets in use, labelled and ordered as on Home's picker. */
export function chipBudgets(budgets: readonly Budget[]): Budget[] {
  return sortBudgetsForPicker(budgets);
}

export interface CategoryLine {
  key: string;
  name: string;
  /** The budgets the category's plan or spending came from, in chip order. */
  from: string[];
  spent: number;
  planned: number;
}

/** One currency's hero card and category card. */
export interface CurrencyCard {
  currency: string;
  budgetCount: number;
  spent: number;
  planned: number;
  rows: CategoryLine[];
}

/**
 * The cards for the budgets shown (D-3): all chip budgets, or the one picked. Only rows whose budget is
 * one of those shown are added, so a row for any other budget never reaches a total. Budgets in
 * different currencies are never added together: one card per currency, in chip order.
 */
export function totalsCards(
  rows: readonly TotalRow[],
  budgets: readonly Budget[],
  categories: ReadonlyMap<string, string>,
  filterId: string | null,
  incomeIds: ReadonlySet<string> = new Set(),
): CurrencyCard[] {
  const chips = chipBudgets(budgets);
  const shown = filterId === null ? chips : chips.filter((b) => b.id === filterId);
  const order = new Map(chips.map((b, i) => [b.id, i]));
  const byId = new Map(shown.map((b) => [b.id, b]));
  const cards: CurrencyCard[] = [];
  for (const currency of [...new Set(shown.map((b) => b.currency))]) {
    const inCurrency = shown.filter((b) => b.currency === currency);
    const lines = new Map<string, { name: string; from: Set<string>; spent: number; planned: number }>();
    let spent = 0;
    let planned = 0;
    for (const row of rows) {
      const budget = byId.get(row.budgetId);
      if (!budget || budget.currency !== currency) continue;
      const income = row.categoryId !== null && incomeIds.has(row.categoryId);
      const rowPlanned = income ? 0 : row.planned;
      if (row.spent === 0 && rowPlanned === 0) continue;
      const key = row.categoryId ?? 'none';
      const categoryName =
        row.categoryId === null ? HOUSEHOLD_TEXT.noCategory : (categories.get(row.categoryId) ?? HOUSEHOLD_TEXT.unnamedCategory);
      const name = income ? HOME_TEXT.moneyOutIn(categoryName) : categoryName;
      const line = lines.get(key) ?? { name, from: new Set<string>(), spent: 0, planned: 0 };
      line.from.add(budget.id);
      line.spent += cents(row.spent);
      line.planned += cents(rowPlanned);
      lines.set(key, line);
      spent += cents(row.spent);
      planned += cents(rowPlanned);
    }
    const categoryLines: CategoryLine[] = [...lines.entries()]
      .map(([key, line]) => ({
        key,
        name: line.name,
        from: [...line.from].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0)).map((id) => budgetLabel(byId.get(id) as Budget)),
        spent: line.spent / 100,
        planned: line.planned / 100,
      }))
      .sort((a, b) => b.spent - a.spent || a.name.localeCompare(b.name));
    cards.push({ currency, budgetCount: inCurrency.length, spent: spent / 100, planned: planned / 100, rows: categoryLines });
  }
  return cards;
}

/** True when no card has a row: the empty line shows instead of the cards. */
export function nothingToShow(cards: readonly CurrencyCard[]): boolean {
  return cards.every((card) => card.rows.length === 0);
}

/** The first day of today's month, as YYYY-MM-01. */
export function monthOf(today: string): string {
  return `${today.slice(0, 7)}-01`;
}

/**
 * The months the arrows step through (D-3): every month with a period on a shown budget, never past
 * this month, plus this month itself; oldest first, no repeats.
 */
export function monthsFrom(periodStarts: readonly string[], thisMonth: string): string[] {
  const months = new Set<string>([thisMonth]);
  for (const start of periodStarts) {
    const month = monthOf(start);
    if (month <= thisMonth) months.add(month);
  }
  return [...months].sort();
}

/** The month before (-1) or after (1) the current one in the list; null at either end. */
export function stepMonth(months: readonly string[], current: string, direction: -1 | 1): string | null {
  const at = months.indexOf(current);
  if (at < 0) return null;
  return months[at + direction] ?? null;
}

type Result = { data: unknown; error: { code?: string; message?: string } | null };

/** The reads this file makes; the Supabase client provides them. */
export interface HouseholdTotalsClient extends HomeClient, RpcClient {}

export type HouseholdScreen =
  | { status: 'not-parent' }
  | { status: 'error' }
  | {
      status: 'ok';
      budgets: Budget[];
      categories: Map<string, string>;
      /** Money in categories (DIP-STEW-149 D-6). */
      incomeIds: Set<string>;
      months: string[];
      month: string;
      rows: TotalRow[];
      leftOut: LeftOut[];
    };

async function read(promise: PromiseLike<Result>): Promise<unknown | null> {
  try {
    const { data, error } = await promise;
    return error ? null : data;
  } catch {
    return null;
  }
}

/** Category names by id (deleted ones keep their name), and the Money in ones; null when the answer can't be read. */
export function toCategories(data: unknown): { names: Map<string, string>; incomeIds: Set<string> } | null {
  if (!Array.isArray(data)) return null;
  const names = new Map<string, string>();
  const incomeIds = new Set<string>();
  for (const value of data as unknown[]) {
    if (typeof value !== 'object' || value === null) return null;
    const r = value as Record<string, unknown>;
    if (!str(r.id) || typeof r.name !== 'string') return null;
    names.set(r.id, r.name);
    if (kindOf(r.kind) === 'income') incomeIds.add(r.id);
  }
  return { names, incomeIds };
}

function toStarts(data: unknown, budgetIds: ReadonlySet<string>): string[] | null {
  if (!Array.isArray(data)) return null;
  const starts: string[] = [];
  for (const value of data as unknown[]) {
    if (typeof value !== 'object' || value === null) return null;
    const r = value as Record<string, unknown>;
    if (!str(r.budget_id) || !str(r.start_date)) return null;
    if (budgetIds.has(r.budget_id)) starts.push(r.start_date);
  }
  return starts;
}

/** One month's rows from household_totals(); null when they can't be read. */
export async function loadMonth(client: HouseholdTotalsClient, month: string): Promise<TotalRow[] | null> {
  const data = await read(client.rpc('household_totals', { p_month: month }));
  return data === null ? null : toTotals(data);
}

/**
 * Everything the screen needs (AC3: who is signed in is read first, and a child or other adult
 * gets the refusal without any other call). The month is this month unless one is asked for.
 */
export async function loadHouseholdScreen(client: HouseholdTotalsClient, wanted?: string | null): Promise<HouseholdScreen> {
  const me = await loadMe(client);
  if (me.status === 'error') return { status: 'error' };
  if (me.status !== 'ok' || me.me.role !== 'parent') return { status: 'not-parent' };
  try {
    const [all, timeZone, categoryData, periodData, leftOutData] = await Promise.all([
      loadBudgets(client),
      loadTimeZone(client),
      read(client.from('categories').select('id, name, kind')),
      read(client.from('periods').select('budget_id, start_date')),
      read(client.rpc('household_budgets_left_out')),
    ]);
    if (!all) return { status: 'error' };
    const budgets = chipBudgets(all);
    const categories = toCategories(categoryData);
    const starts = toStarts(periodData, new Set(budgets.map((b) => b.id)));
    const leftOut = toLeftOut(leftOutData);
    if (!categories || !starts || !leftOut) return { status: 'error' };
    const thisMonth = monthOf(todayIn(timeZone));
    const months = monthsFrom(starts, thisMonth);
    const month = wanted && months.includes(wanted) ? wanted : thisMonth;
    const rows = await loadMonth(client, month);
    if (!rows) return { status: 'error' };
    return { status: 'ok', budgets, categories: categories.names, incomeIds: categories.incomeIds, months, month, rows, leftOut };
  } catch {
    return { status: 'error' };
  }
}
