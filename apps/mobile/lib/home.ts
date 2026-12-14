// Budget home (S6.2; DIP-S6.2 B-1, B-2, D-2 to D-7). Home shows one budget at a time, picked from
// every budget the person may see: left to spend for the month, and each category's spending
// against its plan. Spent is the month's expenses (income and deleted rows left out), read from the
// period_spending view, which runs with the caller's rights, so it returns nothing they couldn't
// read. Every decision the screen makes is here.
import type { Budget } from './accounts';
import { toAmount } from './money';

export const HOME_TEXT = {
  myBudget: 'My budget',
  chooseBudget: 'Choose a budget',
  leftToSpend: 'Left to spend',
  over: (amount: string) => `${amount} over`,
  ofThisMonth: (planned: string) => `of ${planned} this month`,
  ofMonth: (planned: string, month: string) => `of ${planned} in ${month}`,
  daysToGo: (days: number) => (days === 1 ? '1 day to go' : `${days} days to go`),
  lastDay: 'last day',
  categories: 'Categories',
  noCategory: 'No category',
  spentOf: (spent: string, planned: string) => `${spent} of ${planned}`,
  receivedOf: (received: string, planned: string) => `${received} of ${planned} received`,
  moneyIn: 'Money in',
  moneyOutIn: (name: string) => `Money out in ${name}`,
  loadFailed: 'Couldn’t load this budget. Check your connection and try again.',
} as const;

/** Spending by category id; null is spending with no category. */
export type Spending = Map<string | null, number>;

/** A category's type (DIP-STEW-149 D-1): Money out (spending, the default) or Money in (income). */
export type CategoryKind = 'expense' | 'income';

/** The type a category row reads as: Money in only when it says so, else Money out. */
export function kindOf(value: unknown): CategoryKind {
  return value === 'income' ? 'income' : 'expense';
}

/** The picker's name for a budget (D-2): "My budget", the household budget's name, or the owner's name. */
export function budgetLabel(budget: Budget): string {
  if (budget.isMine) return HOME_TEXT.myBudget;
  if (budget.kind === 'household') return budget.name;
  return budget.ownerName ?? budget.name;
}

/** The budgets the picker lists (D-2): in use only; My budget, then the household budget, then the rest by name. */
export function sortBudgetsForPicker(budgets: readonly Budget[]): Budget[] {
  const rank = (b: Budget) => (b.isMine ? 0 : b.kind === 'household' ? 1 : 2);
  return budgets
    .filter((b) => b.archivedAt === null)
    .sort((a, b) => rank(a) - rank(b) || budgetLabel(a).localeCompare(budgetLabel(b)));
}

/** The budget to show: the one picked if it is still listed, else the person's own, else the first. */
export function pickDefault(budgets: readonly Budget[], pickedId?: string | null): Budget | null {
  return (
    (pickedId ? budgets.find((b) => b.id === pickedId) : undefined) ??
    budgets.find((b) => b.isMine) ??
    budgets[0] ??
    null
  );
}

const cents = (value: number) => Math.round(value * 100);

/** The view's rows as a map; null when any row has an unexpected shape. */
export function spentByCategory(rows: unknown, column: 'spent' | 'received' = 'spent'): Spending | null {
  if (!Array.isArray(rows)) return null;
  const spent: Spending = new Map();
  for (const row of rows as unknown[]) {
    if (typeof row !== 'object' || row === null) return null;
    const r = row as Record<string, unknown>;
    const amount = toAmount(r[column]);
    const id = r.category_id;
    if (amount === null || !(id === null || (typeof id === 'string' && id !== ''))) return null;
    spent.set(id, (cents(spent.get(id) ?? 0) + cents(amount)) / 100);
  }
  return spent;
}

/** Everything spent in the month. */
export function totalSpent(spent: Spending): number {
  let total = 0;
  for (const amount of spent.values()) total += cents(amount);
  return total / 100;
}

/**
 * The plan's planned spending (DIP-STEW-149 D-3): lines in Money in categories are expected income,
 * not a spending limit, so they are left out of Left to spend's planned amount.
 */
export function plannedSpending(
  categories: readonly { id: string; kind?: CategoryKind }[],
  lines: ReadonlyMap<string, number>,
): number {
  const income = new Set(categories.filter((c) => c.kind === 'income').map((c) => c.id));
  let total = 0;
  for (const [id, amount] of lines) if (!income.has(id)) total += cents(amount);
  return total / 100;
}

/** Planned minus spent (B-1): the amount left, or how far over when spent is more than planned. */
export function leftToSpend(planned: number, spent: number): { amount: number; over: boolean } {
  const left = cents(planned) - cents(spent);
  return { amount: Math.abs(left) / 100, over: left < 0 };
}

/** How much of the plan is used, from 0 to 1, for the thin bar (D-3, D-4). */
export function usedShare(planned: number, spent: number): number {
  if (planned <= 0) return spent > 0 ? 1 : 0;
  return Math.min(1, Math.max(0, spent / planned));
}

function localDate(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Today as YYYY-MM-DD in the household's time zone; the phone's own date when it has none or it is unknown. */
export function todayIn(timeZone: string | null, now: Date = new Date()): string {
  if (!timeZone) return localDate(now);
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch {
    return localDate(now);
  }
}

const dayNumber = (date: string) => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) / 86_400_000;

/**
 * Days after today until the period's last day: 0 on the last day. Null when today is outside the
 * period, so only the current month shows "days to go".
 */
export function daysToGo(period: { startDate: string; endDate: string }, today: string): number | null {
  if (today < period.startDate || today > period.endDate) return null;
  const days = dayNumber(period.endDate) - dayNumber(today);
  return Number.isFinite(days) ? days : null;
}

export interface CategoryRow {
  key: string;
  name: string;
  /** 'income' for a Money in row, which reads "received of planned"; absent for Money out (DIP-STEW-149 D-3). */
  kind?: 'income';
  /** Spent for a Money out row, received for a Money in row. */
  spent: number;
  planned: number;
}

/**
 * The Categories card's rows (D-4; DIP-STEW-149 D-3): Money out first, each category with
 * something planned or spent, in the list's order, then a "Money out in <name>" row for money out
 * in a Money in category, then "No category" when there is spending with none. Money in rows come
 * last: each Money in category with something planned or received. A category with spending and no
 * line shows "of $0"; a deleted category keeps its name.
 */
export function categoryRows(
  categories: readonly { id: string; name: string; kind?: CategoryKind }[],
  lines: ReadonlyMap<string, number>,
  spent: Spending,
  received: Spending = new Map(),
): CategoryRow[] {
  const out: CategoryRow[] = [];
  const outInIncome: CategoryRow[] = [];
  const moneyIn: CategoryRow[] = [];
  for (const category of categories) {
    const planned = lines.get(category.id) ?? 0;
    const used = spent.get(category.id) ?? 0;
    if (category.kind === 'income') {
      const got = received.get(category.id) ?? 0;
      if (planned > 0 || got > 0) moneyIn.push({ key: category.id, name: category.name, kind: 'income', spent: got, planned });
      if (used > 0) outInIncome.push({ key: `out-${category.id}`, name: HOME_TEXT.moneyOutIn(category.name), spent: used, planned: 0 });
    } else if (planned > 0 || used > 0) {
      out.push({ key: category.id, name: category.name, spent: used, planned });
    }
  }
  const none = spent.get(null) ?? 0;
  if (none > 0) outInIncome.push({ key: 'none', name: HOME_TEXT.noCategory, spent: none, planned: 0 });
  return [...out, ...outInIncome, ...moneyIn];
}

type Result = { data: unknown; error: { code?: string; message?: string } | null };
interface Query extends PromiseLike<Result> {
  eq(column: string, value: string): Query;
}

/** The reads this file makes; the Supabase client provides them. */
export interface HomeClient {
  from(table: string): { select(columns: string): Query };
}

/** One month's spending by category; null when it can't be read. */
export async function loadSpending(client: HomeClient, periodId: string): Promise<Spending | null> {
  try {
    const { data, error } = await client.from('period_spending').select('category_id, spent').eq('period_id', periodId);
    return error ? null : spentByCategory(data);
  } catch {
    return null;
  }
}

/** One month's money in by category (DIP-STEW-149 D-3); null when it can't be read. */
export async function loadReceived(client: HomeClient, periodId: string): Promise<Spending | null> {
  try {
    const { data, error } = await client.from('period_received').select('category_id, received').eq('period_id', periodId);
    return error ? null : spentByCategory(data, 'received');
  } catch {
    return null;
  }
}

/** The household's time zone; null when it can't be read (the phone's date is used then). */
export async function loadTimeZone(client: HomeClient): Promise<string | null> {
  try {
    const { data, error } = await client.from('households').select('time_zone');
    if (error || !Array.isArray(data) || data.length !== 1) return null;
    const zone = (data[0] as Record<string, unknown> | null)?.time_zone;
    return typeof zone === 'string' && zone !== '' ? zone : null;
  } catch {
    return null;
  }
}
