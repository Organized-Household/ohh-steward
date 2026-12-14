// Leftover to savings (STEW-120; DIP-STEW-120 B-1 to B-5 all (a), D-1 to D-9). When the month that
// ended most recently had money left (planned Money out minus spent, the month's Left to spend),
// My budget offers to move it from the budget's main spending account into a savings account or
// goal. The database function move_leftover() makes the move as two linked entries, once per month,
// and works the leftover out again itself; the figures here only decide whether the card shows and
// what the amount box starts with. Not now hides the card on this phone for that month only.
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Budget } from './accounts';
import { loadSpending, plannedSpending, totalSpent, type Spending } from './home';
import { formatMoney, parseAmount, toAmount } from './money';
import { loadPlan, type CategoryRef, type Period, type PeriodsClient } from './periods';
import type { AuthStorage } from './secure-storage';

export const LEFTOVER_TEXT = {
  title: (amount: string) => `Last month left ${amount}`,
  line: 'Move it to savings so it keeps growing.',
  to: 'To',
  amountLabel: (currency: string) => `Amount (${currency})`,
  move: 'Move',
  moving: 'Moving…',
  notNow: 'Not now',
  moved: (amount: string, name: string) => `Moved ${amount} to ${name}.`,
} as const;

// Plain words for every refusal (D-9 5); the raw code never reaches the screen.
export const LEFTOVER_MESSAGES = {
  amountFormat: 'Enter an amount like 12.50.',
  amountZero: 'Enter an amount above 0.',
  tooLarge: (max: string) => `You can move up to ${max}.`,
  notEnough: (balance: string) => `Your spending account has ${balance}. Move that much or less.`,
  alreadyMoved: 'Last month’s leftover was already moved.',
  notOffered: 'That month can’t be moved any more.',
  savingsGone: 'That savings account isn’t available. Pick another one.',
  noAccount: 'This budget needs a main spending account first.',
  notAllowed: 'You can’t move money in this budget.',
  gone: 'This budget isn’t available any more.',
  pick: 'Pick where the money goes.',
  failed: 'Couldn’t move the money. Check your connection and try again.',
} as const;

/** Where Not now is kept for one month (device storage keys: letters, digits, ".", "_", "-"). */
export function notNowKey(periodId: string): string {
  return `ohh.leftover_not_now.${periodId}`;
}

export interface SavingsChoice {
  id: string;
  name: string;
}

export interface LeftoverOffer {
  period: Period;
  /** Left in the month, in the budget's currency (D-1). */
  amount: number;
  /** The main spending account's current balance (D-9 3). */
  mainBalance: number;
  /** The amount box starts here: the leftover, or the account's balance when that is lower. */
  start: number;
  currency: string;
  /** Live savings accounts and goals in this budget, A to Z; the first is chosen. */
  choices: SavingsChoice[];
}

const cents = (value: number) => Math.round(value * 100);
const str = (v: unknown): v is string => typeof v === 'string' && v !== '';

// --- Pure helpers ------------------------------------------------------------------------------

/** The period that ended most recently before today (D-2), or null. Older ones are never offered. */
export function lastEndedPeriod(periods: readonly Period[], today: string): Period | null {
  let latest: Period | null = null;
  for (const p of periods) if (p.endDate < today && (!latest || p.endDate > latest.endDate)) latest = p;
  return latest;
}

/** Planned Money out minus spent (D-1), or 0 when nothing is left. */
export function leftoverOf(
  categories: readonly Pick<CategoryRef, 'id' | 'kind'>[],
  lines: ReadonlyMap<string, number>,
  spent: Spending,
): number {
  const left = cents(plannedSpending(categories, lines)) - cents(totalSpent(spent));
  return left > 0 ? left / 100 : 0;
}

/** The amount typed in, checked against what may be moved; the database checks it again. */
export function amountProblem(
  text: string,
  offer: Pick<LeftoverOffer, 'amount' | 'mainBalance' | 'currency'>,
): { ok: true; value: number } | { ok: false; message: string } {
  const parsed = parseAmount(text);
  if (!parsed.ok) return { ok: false, message: LEFTOVER_MESSAGES.amountFormat };
  if (parsed.value <= 0) return { ok: false, message: LEFTOVER_MESSAGES.amountZero };
  if (cents(parsed.value) > cents(offer.amount)) {
    return { ok: false, message: LEFTOVER_MESSAGES.tooLarge(formatMoney(offer.amount, offer.currency)) };
  }
  if (cents(parsed.value) > cents(offer.mainBalance)) {
    return { ok: false, message: LEFTOVER_MESSAGES.notEnough(formatMoney(Math.max(offer.mainBalance, 0), offer.currency)) };
  }
  return { ok: true, value: parsed.value };
}

export interface DbError {
  code?: string;
  message?: string;
}

/** Each refusal of move_leftover in plain words (D-5, D-9 5). */
export function leftoverMessage(
  error: DbError,
  offer: Pick<LeftoverOffer, 'amount' | 'mainBalance' | 'currency'>,
): string {
  const text = error.message ?? '';
  const money = (n: number) => formatMoney(Math.max(n, 0), offer.currency);
  if (text.includes('already_moved')) return LEFTOVER_MESSAGES.alreadyMoved;
  if (text.includes('period_not_offered')) return LEFTOVER_MESSAGES.notOffered;
  if (text.includes('amount_too_large')) return LEFTOVER_MESSAGES.tooLarge(money(offer.amount));
  if (text.includes('not_enough_in_account')) return LEFTOVER_MESSAGES.notEnough(money(offer.mainBalance));
  if (text.includes('amount_invalid')) return LEFTOVER_MESSAGES.amountFormat;
  if (text.includes('savings_unavailable')) return LEFTOVER_MESSAGES.savingsGone;
  if (text.includes('no_spending_account')) return LEFTOVER_MESSAGES.noAccount;
  if (text.includes('budget_unavailable')) return LEFTOVER_MESSAGES.gone;
  if (error.code === '42501' || text.includes('not_allowed')) return LEFTOVER_MESSAGES.notAllowed;
  return LEFTOVER_MESSAGES.failed;
}

// --- Not now (D-7) --------------------------------------------------------------------------------

/** True when Not now was tapped for this month on this phone. A read failure shows the card. */
export async function isHiddenHere(storage: Pick<AuthStorage, 'getItem'>, periodId: string): Promise<boolean> {
  try {
    return (await storage.getItem(notNowKey(periodId))) === '1';
  } catch {
    return false;
  }
}

/** Keeps Not now for this month on this phone. A failure only means the card comes back next time. */
export async function hideHere(storage: Pick<AuthStorage, 'setItem'>, periodId: string): Promise<void> {
  try {
    await storage.setItem(notNowKey(periodId), '1');
  } catch {
    // Nothing else to do: the card is hidden for now either way.
  }
}

// --- Reading and moving ------------------------------------------------------------------------

type Result = { data: unknown; error: DbError | null };

export interface MoveClient {
  rpc(fn: 'move_leftover', args: { p_period_id: string; p_to_id: string; p_amount: number }): PromiseLike<Result>;
}

/** The app's Supabase client, seen through the one call this file makes to move money. */
export function asMoveClient(client: SupabaseClient): MoveClient {
  return client as unknown as MoveClient;
}

function rows(data: unknown): Record<string, unknown>[] | null {
  if (!Array.isArray(data)) return null;
  const out: Record<string, unknown>[] = [];
  for (const row of data as unknown[]) {
    if (typeof row !== 'object' || row === null) return null;
    out.push(row as Record<string, unknown>);
  }
  return out;
}

/**
 * What the card offers for this budget (D-2), or null when it shouldn't show: the person can't
 * edit the budget, no month has ended, last month was already moved or had nothing left, there is
 * no main spending account or it is empty, or there is nowhere to save. A failed read also gives
 * null, so a card never shows from half a picture.
 */
export async function loadOffer(
  client: PeriodsClient,
  budget: Pick<Budget, 'id' | 'canEdit' | 'archivedAt' | 'currency'>,
  periods: readonly Period[],
  categories: readonly Pick<CategoryRef, 'id' | 'kind'>[],
  today: string,
): Promise<LeftoverOffer | null> {
  if (!budget.canEdit || budget.archivedAt !== null) return null;
  const period = lastEndedPeriod(periods, today);
  if (!period) return null;
  try {
    const moved = await client.from('leftover_moves').select('period_id').eq('period_id', period.id);
    const movedRows = moved.error ? null : rows(moved.data);
    if (!movedRows || movedRows.length > 0) return null;

    const [lines, spent] = await Promise.all([loadPlan(client, period.id), loadSpending(client, period.id)]);
    if (!lines || !spent) return null;
    const amount = leftoverOf(categories, lines, spent);
    if (amount <= 0) return null;

    const records = await client
      .from('balance_records')
      .select('id, name, kind, is_main_spending, archived_at')
      .eq('budget_id', budget.id)
      .is('deleted_at', null);
    const recordRows = records.error ? null : rows(records.data);
    if (!recordRows) return null;
    const live = recordRows.filter((r) => str(r.id) && typeof r.name === 'string' && r.archived_at === null);
    const main = live.find((r) => r.kind === 'account' && r.is_main_spending === true);
    const choices = live
      .filter((r) => r.kind === 'savings' || r.kind === 'goal')
      .map((r) => ({ id: r.id as string, name: r.name as string }))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (!main || choices.length === 0) return null;

    const totals = await client
      .from('balance_record_totals')
      .select('balance_record_id, current_balance')
      .eq('balance_record_id', main.id as string);
    const totalRows = totals.error ? null : rows(totals.data);
    const mainBalance = totalRows?.length === 1 ? toAmount(totalRows[0]?.current_balance) : null;
    if (mainBalance === null || mainBalance <= 0) return null;

    const start = Math.min(cents(amount), cents(mainBalance)) / 100;
    return { period, amount, mainBalance, start, currency: budget.currency, choices };
  } catch {
    return null;
  }
}

export type MoveResult = { ok: true; message: string } | { ok: false; message: string };

/** Moves the typed amount into the chosen savings account or goal (AC2). */
export async function moveLeftover(
  client: MoveClient,
  offer: LeftoverOffer,
  toId: string | null,
  amountText: string,
): Promise<MoveResult> {
  const to = offer.choices.find((c) => c.id === toId);
  if (!to) return { ok: false, message: LEFTOVER_MESSAGES.pick };
  const checked = amountProblem(amountText, offer);
  if (!checked.ok) return checked;
  try {
    const { error } = await client.rpc('move_leftover', {
      p_period_id: offer.period.id,
      p_to_id: to.id,
      p_amount: checked.value,
    });
    if (error) return { ok: false, message: leftoverMessage(error, offer) };
    return { ok: true, message: LEFTOVER_TEXT.moved(formatMoney(checked.value, offer.currency), to.name) };
  } catch {
    return { ok: false, message: LEFTOVER_MESSAGES.failed };
  }
}
