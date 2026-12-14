// Ask to buy (S7.4; DIP-S7.4 B-2, D-1 to D-3; pattern: AskParent). A child under 18 asks a parent
// before buying: what, how much, an optional category and reason. The database is the gate: the
// purchase_requests rules refuse anyone not under 18, any budget but the child's own, and fill the
// account with the child's main spending account; cancel_purchase_request cancels only the
// caller's own pending request. Every decision the screen makes is here. The parents' side
// (answering a request) is S7.5.
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadBudgets, type Budget } from './accounts';
import { loadCategories, loadHouseholdId, type Category } from './categories';
import { limitView, loadRecords, shortDate, spendingMoney, sumAmounts, type ChildHomeClient } from './child-home';
import { loadTimeZone, todayIn, type HomeClient } from './home';
import { AMOUNT_MAX, formatMoney, parseAmount, toAmount } from './money';

export const ASK_TO_BUY_PATH = '/ask-to-buy';

/** Item and reason: 1 to 200 characters, as the table's checks allow. */
export const ASK_TEXT_MAX = 200;

export const ASK_TEXT = {
  title: 'Ask to buy',
  parentDecides: "A parent decides, and you'll see their answer on your home screen.",
  overLimit: (limit: string) => `It's more than what's left of your ${limit} daily limit, so a parent decides.`,
  what: 'What do you want to buy?',
  amount: 'How much is it?',
  category: 'Category (optional)',
  noCategory: 'No category',
  why: 'Why do you want it? (optional)',
  moneyNow: 'Your money now',
  ifYes: 'If they say yes',
  left: (amount: string) => `${amount} left`,
  short: (amount: string) => `${amount} short`,
  sendTo: (names: string) => `Send to ${names}`,
  sendToAParent: 'Send to a parent',
  sending: 'Sending…',
  waiting: 'Waiting for a parent',
  waitingFor: (who: string, item: string, amount: string) =>
    `${who} can see your request for ${item}, ${amount}. You'll see their answer on your home screen.`,
  aParent: 'A parent',
  backHome: 'Back home',
  cancelMine: 'Cancel my request',
  cancel: 'Cancel',
  cancelling: 'Cancelling…',
  sentOn: (date: string) => `Sent ${date}`,
  cancelled: 'Your request is cancelled.',
  adultsOnly: 'Asking to buy is for children under 18.',
  noAccount: 'Ask a parent to set up your spending money account first.',
  noBudget: 'There’s no budget to ask from yet.',
  loadFailed: "Couldn't load this page. Check your connection and try again.",
  tryAgain: 'Try again',
} as const;

export const ASK_MESSAGES = {
  item: 'Say what you want to buy, up to 200 characters.',
  amountFormat: 'Enter an amount like 12.50.',
  amountZero: 'The amount has to be more than $0.',
  amountTooBig: 'The amount can’t be more than $1,000,000.',
  reason: 'Keep the reason to 200 characters.',
  ownBudget: 'You can only ask from your own budget.',
  sendFailed: "Couldn't send your request. Check your connection and try again.",
  alreadyAnswered: 'That request was already answered or cancelled.',
  cancelFailed: "Couldn't cancel. Check your connection and try again.",
} as const;

// --- Reading ---------------------------------------------------------------------------------

interface DbError {
  code?: string;
  message?: string;
}

type Result = { data: unknown; error: DbError | null };

export interface AskQuery extends PromiseLike<Result> {
  eq(column: string, value: string): AskQuery;
  in(column: string, values: readonly string[]): AskQuery;
  is(column: string, value: null): AskQuery;
  gte(column: string, value: string): AskQuery;
  order(column: string, options: { ascending: boolean }): AskQuery;
  limit(count: number): AskQuery;
}

/** The reads and writes this file makes; the Supabase client provides them. */
export interface AskClient {
  rpc(fn: 'my_person' | 'my_budgets' | 'household_people'): PromiseLike<Result>;
  rpc(fn: 'cancel_purchase_request', args: { p_request_id: string }): PromiseLike<Result>;
  from(table: string): {
    select(columns: string): AskQuery;
    insert(values: NewRequestRow): { select(columns: string): PromiseLike<Result> };
  };
}

export function asAskClient(client: SupabaseClient): AskClient {
  return client as unknown as AskClient;
}

export interface PendingRequest {
  id: string;
  description: string;
  amount: number;
  sentOn: string;
}

export type AskState =
  | { status: 'error' }
  | { status: 'adult' }
  | { status: 'no-budget' }
  | {
      status: 'ok';
      budget: Budget;
      householdId: string;
      personId: string;
      /** The main spending account's balance; null when the child has none (no form then). */
      money: number | null;
      /** What's left of today's limit; null with no limit. */
      limit: { limit: number; left: number } | null;
      categories: Category[];
      parents: string[];
      pending: PendingRequest[];
      timeZone: string | null;
    };

const str = (v: unknown): v is string => typeof v === 'string' && v !== '';
const row = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : null);

function readRows<T>(answer: Result, read: (value: unknown) => T | null): T[] | null {
  if (answer.error || !Array.isArray(answer.data)) return null;
  const out: T[] = [];
  for (const value of answer.data as unknown[]) {
    const item = read(value);
    if (item === null) return null;
    out.push(item);
  }
  return out;
}

const PENDING_COLUMNS = 'id, description, amount, created_at';

function toPending(value: unknown, timeZone: string | null): PendingRequest | null {
  const r = row(value);
  const amount = toAmount(r?.amount);
  if (!r || !str(r.id) || typeof r.description !== 'string' || amount === null || !str(r.created_at)) return null;
  const at = new Date(r.created_at);
  if (Number.isNaN(at.getTime())) return null;
  return { id: r.id, description: r.description, amount, sentOn: todayIn(timeZone, at) };
}

/** Whether the caller is a child under 18, and their person id, from my_person() (the database's own test). */
function readMe(answer: Result): { personId: string; isMinor: boolean } | null {
  if (answer.error || !Array.isArray(answer.data) || answer.data.length !== 1) return null;
  const r = row(answer.data[0]);
  if (!r || !str(r.person_id) || typeof r.is_minor !== 'boolean') return null;
  return { personId: r.person_id, isMinor: r.is_minor };
}

/** Everything the page shows, read with the child's own rights. */
export async function loadAskToBuy(client: AskClient, now: Date = new Date()): Promise<AskState> {
  try {
    const [meAnswer, budgets, timeZone] = await Promise.all([
      client.rpc('my_person'),
      loadBudgets(client),
      loadTimeZone(client as unknown as HomeClient),
    ]);
    const me = readMe(meAnswer);
    if (!me || !budgets) return { status: 'error' };
    if (!me.isMinor) return { status: 'adult' };
    const budget = budgets.find((b) => b.isMine && b.kind === 'personal') ?? null;
    if (!budget) return { status: 'no-budget' };
    const today = todayIn(timeZone, now);

    const [householdId, records, categories, people, limits, todays, pending] = await Promise.all([
      loadHouseholdId(client as never),
      loadRecords(client as unknown as ChildHomeClient, budget.id),
      loadCategories(client as never),
      client.rpc('household_people'),
      client.from('daily_limits').select('amount').eq('child_person_id', me.personId),
      // Today's spending, counted as the daily-limit trigger counts it (as Child home does).
      client
        .from('transactions')
        .select('amount')
        .eq('budget_id', budget.id)
        .eq('direction', 'expense')
        .is('deleted_at', null)
        .is('transfer_id', null)
        .gte('occurred_on', today),
      client
        .from('purchase_requests')
        .select(PENDING_COLUMNS)
        .eq('budget_id', budget.id)
        .eq('child_person_id', me.personId)
        .eq('status', 'pending')
        .order('created_at', { ascending: false }),
    ]);

    const parents = readRows(people, (v) => {
      const r = row(v);
      return r && typeof r.display_name === 'string' && typeof r.role === 'string' ? { name: r.display_name, role: r.role } : null;
    });
    const amounts = readRows(limits, (v) => toAmount(row(v)?.amount));
    const used = readRows(todays, (v) => toAmount(row(v)?.amount));
    const pendingList = readRows(pending, (v) => toPending(v, timeZone));
    if (!householdId || !records || !categories || !parents || !amounts || !used || !pendingList) return { status: 'error' };

    const limit = amounts[0] === undefined ? null : limitView(amounts[0], sumAmounts(used));
    return {
      status: 'ok',
      budget,
      householdId,
      personId: me.personId,
      money: spendingMoney(records),
      limit: limit ? { limit: limit.limit, left: limit.left } : null,
      categories,
      parents: parents.filter((p) => p.role === 'parent').map((p) => p.name.trim()).filter((n) => n !== ''),
      pending: pendingList,
      timeZone,
    };
  } catch {
    return { status: 'error' };
  }
}

// --- The form --------------------------------------------------------------------------------

export interface AskInput {
  item: string;
  amountText: string;
  categoryId: string | null;
  reason: string;
}

export const EMPTY_ASK: AskInput = { item: '', amountText: '', categoryId: null, reason: '' };

export type AskField = 'item' | 'amount' | 'reason';

export interface AskDraft {
  description: string;
  amount: number;
  categoryId: string | null;
  reason: string | null;
}

export type CheckResult = { ok: true; draft: AskDraft } | { ok: false; field: AskField; message: string };

/** The amount as typed, or null while it isn't a valid amount yet (for the summary). */
export function typedAmount(text: string): number | null {
  const amount = parseAmount(text);
  return amount.ok && amount.value > 0 && amount.value <= AMOUNT_MAX ? amount.value : null;
}

/** The checks the table makes, before sending (AC3): the item, an amount over $0, the reason's length. */
export function checkAsk(input: AskInput): CheckResult {
  const description = input.item.trim();
  if (description === '' || Array.from(description).length > ASK_TEXT_MAX) return { ok: false, field: 'item', message: ASK_MESSAGES.item };
  const amount = parseAmount(input.amountText);
  if (!amount.ok) {
    return { ok: false, field: 'amount', message: amount.kind === 'range' ? ASK_MESSAGES.amountTooBig : ASK_MESSAGES.amountFormat };
  }
  if (amount.value <= 0) return { ok: false, field: 'amount', message: ASK_MESSAGES.amountZero };
  if (amount.value > AMOUNT_MAX) return { ok: false, field: 'amount', message: ASK_MESSAGES.amountTooBig };
  const reason = input.reason.trim();
  if (Array.from(reason).length > ASK_TEXT_MAX) return { ok: false, field: 'reason', message: ASK_MESSAGES.reason };
  return { ok: true, draft: { description, amount: amount.value, categoryId: input.categoryId, reason: reason === '' ? null : reason } };
}

/** "Mom and Dad", "Mom", "Mom, Dad and Gran"; null with no names. */
export function joinNames(names: readonly string[]): string | null {
  if (names.length === 0) return null;
  if (names.length === 1) return names[0] as string;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function sendLabel(parents: readonly string[]): string {
  const names = joinNames(parents);
  return names ? ASK_TEXT.sendTo(names) : ASK_TEXT.sendToAParent;
}

/** The line under the title: over what's left of today's limit, or the plain one. */
export function headline(limit: { limit: number; left: number } | null, amount: number | null, currency: string, locale?: string): string {
  if (limit && amount !== null && amount > limit.left) return ASK_TEXT.overLimit(formatMoney(limit.limit, currency, locale));
  return ASK_TEXT.parentDecides;
}

/** "If they say yes": what would be left, or how much short (sending is still allowed). */
export function afterYes(money: number, amount: number, currency: string, locale?: string): { text: string; short: boolean } {
  const rest = Math.round(money * 100) - Math.round(amount * 100);
  const value = formatMoney(Math.abs(rest) / 100, currency, locale);
  return rest < 0 ? { text: ASK_TEXT.short(value), short: true } : { text: ASK_TEXT.left(value), short: false };
}

export function waitingText(parents: readonly string[], item: string, amount: string): string {
  return ASK_TEXT.waitingFor(joinNames(parents) ?? ASK_TEXT.aParent, item, amount);
}

export function sentLine(request: PendingRequest, locale?: string): string {
  return ASK_TEXT.sentOn(shortDate(request.sentOn, locale));
}

// --- Writing ---------------------------------------------------------------------------------

/** The columns a child may write (the account is left to the database: the main spending account). */
export interface NewRequestRow {
  household_id: string;
  budget_id: string;
  child_person_id: string;
  amount: number;
  description: string;
  category_id: string | null;
  reason: string | null;
}

/** The database's refusals in plain words (D-2). */
export function askMessage(error: DbError): { field?: AskField; message: string } {
  const text = error.message ?? '';
  if (text.includes('minor_required')) return { message: ASK_TEXT.adultsOnly };
  if (text.includes('account_required')) return { message: ASK_TEXT.noAccount };
  if (text.includes('child_budget_required') || error.code === '42501') return { message: ASK_MESSAGES.ownBudget };
  if (error.code === '23514' || error.code === '22P02') {
    if (text.includes('reason')) return { field: 'reason', message: ASK_MESSAGES.reason };
    if (text.includes('description')) return { field: 'item', message: ASK_MESSAGES.item };
    return { field: 'amount', message: ASK_MESSAGES.amountZero };
  }
  return { message: ASK_MESSAGES.sendFailed };
}

export type SendResult = { ok: true; request: PendingRequest } | { ok: false; field?: AskField; message: string };

/** Send to a parent (AC1): one pending request in the child's own budget. */
export async function sendRequest(
  client: AskClient,
  page: Extract<AskState, { status: 'ok' }>,
  draft: AskDraft,
): Promise<SendResult> {
  try {
    const { data, error } = await client
      .from('purchase_requests')
      .insert({
        household_id: page.householdId,
        budget_id: page.budget.id,
        child_person_id: page.personId,
        amount: draft.amount,
        description: draft.description,
        category_id: draft.categoryId,
        reason: draft.reason,
      })
      .select(PENDING_COLUMNS);
    if (error) return { ok: false, ...askMessage(error) };
    const request = Array.isArray(data) && data.length === 1 ? toPending(data[0], page.timeZone) : null;
    return request ? { ok: true, request } : { ok: false, message: ASK_MESSAGES.sendFailed };
  } catch {
    return { ok: false, message: ASK_MESSAGES.sendFailed };
  }
}

export type CancelResult = { ok: true } | { ok: false; message: string; reload: boolean };

/** Cancel my request (AC2): only the child's own pending request; an answered one stays as it is. */
export async function cancelRequest(client: AskClient, requestId: string): Promise<CancelResult> {
  try {
    const { data, error } = await client.rpc('cancel_purchase_request', { p_request_id: requestId });
    if (error) {
      const gone = (error.message ?? '').includes('request_not_pending') || (error.message ?? '').includes('request_not_found');
      return { ok: false, message: gone ? ASK_MESSAGES.alreadyAnswered : ASK_MESSAGES.cancelFailed, reload: gone };
    }
    return row(data)?.status === 'cancelled' ? { ok: true } : { ok: false, message: ASK_MESSAGES.cancelFailed, reload: false };
  } catch {
    return { ok: false, message: ASK_MESSAGES.cancelFailed, reload: false };
  }
}
