// Requests to approve (S7.5; DIP-S7.5 D-3, D-4; patterns: Approvals, Main request card). A parent
// answers a child's request to buy. The database is the gate: approve_purchase_request and
// decline_purchase_request refuse anyone but a parent who can edit the child's budget, answer a
// request once, and make the one expense. Every decision the screens make is here: the Approvals
// page's words and starting picks, the Home card's words, and the badge's count of requests.
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadBudgets, type Budget } from './accounts';
import { loadCategories, type Category } from './categories';
import { loadRecords, shortDate, spendingMoney, type ChildHomeClient, type MoneyRecord } from './child-home';
import { loadTimeZone, todayIn, type HomeClient } from './home';
import { familyCurrency, formatMoney, toAmount } from './money';

export const APPROVALS_PATH = '/approvals';

/** How many answered or cancelled requests "Earlier" lists (D-3). */
export const EARLIER_LIMIT = 20;

export const APPROVALS_TEXT = {
  title: 'Requests to approve',
  intro: "Your children's requests to buy.",
  none: 'No requests right now.',
  childOnly: 'Only parents answer requests.',
  wantsToBuy: (name: string) => `${name} wants to buy`,
  asked: (when: string) => `Asked ${when}`,
  justNow: 'just now',
  minutesAgo: (n: number) => (n === 1 ? '1 minute ago' : `${n} minutes ago`),
  hoursAgo: (n: number) => (n === 1 ? '1 hour ago' : `${n} hours ago`),
  dailyLimit: 'Daily limit',
  moneyLeft: 'Spending money left',
  category: 'Category',
  noCategory: 'No category',
  paidFrom: 'Paid from',
  decline: 'Decline',
  approve: 'Approve',
  saving: 'Saving…',
  approved: (amount: string, name: string, me: string) =>
    `Approved. The ${amount} is now in ${name}'s spending, marked "approved by ${me}".`,
  declined: (name: string) => `Declined. ${name} will see your answer.`,
  earlier: 'Earlier',
  status: { approved: 'Approved', declined: 'Declined', cancelled: 'Cancelled' },
  aChild: 'A child',
  you: 'you',
  loadFailed: "Couldn't load requests. Check your connection and try again.",
  tryAgain: 'Try again',
} as const;

export const APPROVALS_MESSAGES = {
  alreadyAnswered: 'This request was already answered or cancelled.',
  notAllowed: "You can't answer requests for this budget.",
  pickAccount: 'Pick another account.',
  pickCategory: 'Pick another category.',
  saveFailed: "Couldn't save. Check your connection and try again.",
} as const;

export const HOME_REQUEST_TEXT = {
  oneTitle: (name: string) => `${name} is asking to buy`,
  oneBody: (item: string, amount: string) => `${item}, ${amount}`,
  manyTitle: (n: number) => `${n} requests to answer`,
  manyBody: (names: string) => `From ${names}`,
} as const;

// --- Reading ---------------------------------------------------------------------------------

interface DbError {
  code?: string;
  message?: string;
}

type Result = { data: unknown; error: DbError | null };

export interface ApprovalsQuery extends PromiseLike<Result> {
  eq(column: string, value: string): ApprovalsQuery;
  in(column: string, values: readonly string[]): ApprovalsQuery;
  is(column: string, value: null): ApprovalsQuery;
  order(column: string, options: { ascending: boolean }): ApprovalsQuery;
  limit(count: number): ApprovalsQuery;
}

/** The reads and writes this file makes; the Supabase client provides them. */
export interface ApprovalsClient {
  rpc(fn: 'my_person' | 'my_budgets'): PromiseLike<Result>;
  rpc(
    fn: 'approve_purchase_request',
    args: { p_request_id: string; p_category_id: string | null; p_balance_record_id: string },
  ): PromiseLike<Result>;
  rpc(fn: 'decline_purchase_request', args: { p_request_id: string }): PromiseLike<Result>;
  from(table: string): { select(columns: string): ApprovalsQuery };
}

export function asApprovalsClient(client: SupabaseClient): ApprovalsClient {
  return client as unknown as ApprovalsClient;
}

export type RequestStatus = 'pending' | 'approved' | 'declined' | 'cancelled';

/** One request as read back. */
export interface RequestRow {
  id: string;
  budgetId: string;
  childId: string;
  amount: number;
  description: string;
  categoryId: string | null;
  accountId: string;
  reason: string | null;
  status: RequestStatus;
  createdAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
}

const REQUEST_COLUMNS =
  'id, budget_id, child_person_id, amount, description, category_id, balance_record_id, reason, status, created_at, decided_at, decided_by';
const PERSON_COLUMNS = 'id, display_name';

const str = (v: unknown): v is string => typeof v === 'string' && v !== '';
const strOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string';
const row = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : null);
const STATUSES: readonly RequestStatus[] = ['pending', 'approved', 'declined', 'cancelled'];

export function toRequest(value: unknown): RequestRow | null {
  const r = row(value);
  const amount = toAmount(r?.amount);
  if (!r || !str(r.id) || !str(r.budget_id) || !str(r.child_person_id) || amount === null) return null;
  if (typeof r.description !== 'string' || !strOrNull(r.category_id) || !str(r.balance_record_id) || !strOrNull(r.reason)) return null;
  if (typeof r.status !== 'string' || !(STATUSES as readonly string[]).includes(r.status)) return null;
  if (!str(r.created_at) || !strOrNull(r.decided_at) || !strOrNull(r.decided_by)) return null;
  return {
    id: r.id,
    budgetId: r.budget_id,
    childId: r.child_person_id,
    amount,
    description: r.description,
    categoryId: r.category_id === '' ? null : r.category_id,
    accountId: r.balance_record_id,
    reason: r.reason === null || r.reason.trim() === '' ? null : r.reason,
    status: r.status as RequestStatus,
    createdAt: r.created_at,
    decidedAt: r.decided_at === '' ? null : r.decided_at,
    decidedBy: r.decided_by === '' ? null : r.decided_by,
  };
}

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

function toName(value: unknown): [string, string] | null {
  const r = row(value);
  return r && str(r.id) && typeof r.display_name === 'string' ? [r.id, r.display_name.trim()] : null;
}

/** The caller from my_person(): their person id, name and role. */
function readMe(answer: Result): { personId: string; name: string; role: string } | null {
  if (answer.error || !Array.isArray(answer.data) || answer.data.length !== 1) return null;
  const r = row(answer.data[0]);
  if (!r || !str(r.person_id) || typeof r.display_name !== 'string' || typeof r.role !== 'string') return null;
  return { personId: r.person_id, name: r.display_name.trim(), role: r.role };
}

/** Pending requests a parent can answer: those in budgets they can edit (the database's own rule). */
export function answerable(requests: readonly RequestRow[], budgets: readonly Budget[]): RequestRow[] {
  const editable = new Set(budgets.filter((b) => b.canEdit && b.archivedAt === null).map((b) => b.id));
  return requests.filter((r) => r.status === 'pending' && editable.has(r.budgetId));
}

/** A pending request with everything its card shows. */
export interface PendingCard {
  request: RequestRow;
  childName: string;
  currency: string;
  /** Live accounts and savings in the child's budget, for "Paid from". */
  accounts: MoneyRecord[];
  moneyLeft: number | null;
  dailyLimit: number | null;
}

export interface EarlierRow {
  id: string;
  what: string;
  who: string;
  status: Exclude<RequestStatus, 'pending'>;
}

export type ApprovalsState =
  | { status: 'error' }
  | { status: 'not-parent' }
  | {
      status: 'ok';
      myName: string;
      pending: PendingCard[];
      earlier: EarlierRow[];
      categories: Category[];
      timeZone: string | null;
    };

/** Everything the Approvals page shows, read with the parent's own rights. */
export async function loadApprovals(client: ApprovalsClient, locale?: string): Promise<ApprovalsState> {
  try {
    const [meAnswer, budgets, timeZone] = await Promise.all([
      client.rpc('my_person'),
      loadBudgets(client),
      loadTimeZone(client as unknown as HomeClient),
    ]);
    const me = readMe(meAnswer);
    if (!me || !budgets) return { status: 'error' };
    if (me.role !== 'parent') return { status: 'not-parent' };

    const [pendingAnswer, earlierAnswer, peopleAnswer, limitsAnswer, categories] = await Promise.all([
      client.from('purchase_requests').select(REQUEST_COLUMNS).eq('status', 'pending').order('created_at', { ascending: true }),
      client
        .from('purchase_requests')
        .select(REQUEST_COLUMNS)
        .in('status', ['approved', 'declined', 'cancelled'])
        .order('decided_at', { ascending: false })
        .limit(EARLIER_LIMIT),
      client.from('people').select(PERSON_COLUMNS),
      client.from('daily_limits').select('child_person_id, amount'),
      loadCategories(client as never),
    ]);
    const pendingRows = readRows(pendingAnswer, toRequest);
    const earlierRows = readRows(earlierAnswer, toRequest);
    const people = readRows(peopleAnswer, toName);
    const limits = readRows(limitsAnswer, (v) => {
      const r = row(v);
      const amount = toAmount(r?.amount);
      return r && str(r.child_person_id) && amount !== null ? ([r.child_person_id, amount] as const) : null;
    });
    if (!pendingRows || !earlierRows || !people || !limits || !categories) return { status: 'error' };
    const names = new Map(people);
    const limitOf = new Map(limits);

    const open = answerable(pendingRows, budgets);
    const budgetIds = [...new Set(open.map((r) => r.budgetId))];
    const records = await Promise.all(budgetIds.map((id) => loadRecords(client as unknown as ChildHomeClient, id)));
    if (records.some((r) => r === null)) return { status: 'error' };
    const recordsOf = new Map(budgetIds.map((id, i) => [id, records[i] as MoneyRecord[]] as const));
    const currencyOf = new Map(budgets.map((b) => [b.id, b.currency] as const));

    const pending = open.map((request) => {
      const list = recordsOf.get(request.budgetId) ?? [];
      return {
        request,
        childName: nameOr(names, request.childId),
        currency: currencyOf.get(request.budgetId) ?? familyCurrency(currencyOf.values()),
        accounts: list.filter((r) => r.kind !== 'goal' && !r.archived),
        moneyLeft: spendingMoney(list),
        dailyLimit: limitOf.get(request.childId) ?? null,
      };
    });

    const earlier = earlierRows.map((r) => ({
      id: r.id,
      what: `${r.description}, ${formatMoney(r.amount, currencyOf.get(r.budgetId) ?? familyCurrency(currencyOf.values()), locale)}`,
      who: `${nameOr(names, r.childId)} · ${shortDate(todayIn(timeZone, new Date(r.decidedAt ?? r.createdAt)), locale)}`,
      status: r.status as EarlierRow['status'],
    }));

    return { status: 'ok', myName: me.name, pending, earlier, categories, timeZone };
  } catch {
    return { status: 'error' };
  }
}

function nameOr(names: ReadonlyMap<string, string>, id: string): string {
  const name = names.get(id);
  return name ? name : APPROVALS_TEXT.aChild;
}

// --- Words -----------------------------------------------------------------------------------

/** "just now", "4 minutes ago", "2 hours ago", else "Dec 13" (D-3). */
export function askedWhen(createdAt: string, timeZone: string | null, now: Date = new Date(), locale?: string): string {
  const at = new Date(createdAt);
  const minutes = Math.floor((now.getTime() - at.getTime()) / 60000);
  if (minutes < 1) return APPROVALS_TEXT.justNow;
  if (minutes < 60) return APPROVALS_TEXT.minutesAgo(minutes);
  if (minutes < 24 * 60) return APPROVALS_TEXT.hoursAgo(Math.floor(minutes / 60));
  return shortDate(todayIn(timeZone, at), locale);
}

/** "Comic book · Toys", or the item alone. */
export function itemLine(request: RequestRow, categories: readonly Category[]): string {
  const category = request.categoryId ? categories.find((c) => c.id === request.categoryId) : undefined;
  return category ? `${request.description} · ${category.name}` : request.description;
}

/** The picks a card starts with: the request's category (if still live) and its account (if still payable). */
export function startingPicks(card: PendingCard, categories: readonly Category[]): { categoryId: string | null; accountId: string | null } {
  const categoryId = card.request.categoryId && categories.some((c) => c.id === card.request.categoryId) ? card.request.categoryId : null;
  const own = card.accounts.find((a) => a.id === card.request.accountId);
  const main = card.accounts.find((a) => a.isMainSpending && a.kind === 'account');
  return { categoryId, accountId: own?.id ?? main?.id ?? card.accounts[0]?.id ?? null };
}

export function doneLine(card: PendingCard, answer: 'approved' | 'declined', myName: string, locale?: string): string {
  if (answer === 'declined') return APPROVALS_TEXT.declined(card.childName);
  return APPROVALS_TEXT.approved(formatMoney(card.request.amount, card.currency, locale), card.childName, myName || APPROVALS_TEXT.you);
}

// --- Writing ---------------------------------------------------------------------------------

export type AnswerResult = { ok: true } | { ok: false; message: string; reload: boolean };

/** The database's refusals in plain words (D-3). */
export function answerMessage(error: DbError): { message: string; reload: boolean } {
  const text = error.message ?? '';
  if (text.includes('request_not_pending') || text.includes('request_not_found')) return { message: APPROVALS_MESSAGES.alreadyAnswered, reload: true };
  if (text.includes('not_allowed') || error.code === '42501') return { message: APPROVALS_MESSAGES.notAllowed, reload: false };
  if (text.includes('account_unavailable') || text.includes('budget_unavailable')) return { message: APPROVALS_MESSAGES.pickAccount, reload: false };
  if (text.includes('category_unavailable')) return { message: APPROVALS_MESSAGES.pickCategory, reload: false };
  return { message: APPROVALS_MESSAGES.saveFailed, reload: false };
}

/** Approve (AC2): one expense in the child's budget, from the account and with the category picked. */
export async function approveRequest(
  client: ApprovalsClient,
  requestId: string,
  categoryId: string | null,
  accountId: string,
): Promise<AnswerResult> {
  try {
    const { data, error } = await client.rpc('approve_purchase_request', {
      p_request_id: requestId,
      p_category_id: categoryId,
      p_balance_record_id: accountId,
    });
    if (error) return { ok: false, ...answerMessage(error) };
    return row(data)?.status === 'approved' ? { ok: true } : { ok: false, message: APPROVALS_MESSAGES.saveFailed, reload: false };
  } catch {
    return { ok: false, message: APPROVALS_MESSAGES.saveFailed, reload: false };
  }
}

/** Decline (AC3): nothing is spent. */
export async function declineRequest(client: ApprovalsClient, requestId: string): Promise<AnswerResult> {
  try {
    const { data, error } = await client.rpc('decline_purchase_request', { p_request_id: requestId });
    if (error) return { ok: false, ...answerMessage(error) };
    return row(data)?.status === 'declined' ? { ok: true } : { ok: false, message: APPROVALS_MESSAGES.saveFailed, reload: false };
  } catch {
    return { ok: false, message: APPROVALS_MESSAGES.saveFailed, reload: false };
  }
}

// --- Home card and badge (D-4) -----------------------------------------------------------------

export interface RequestSummary {
  count: number;
  /** The one request's child, item and amount; null with two or more. */
  one: { name: string; item: string; amount: string } | null;
  names: string[];
  /** Each open request's id and when it was made, for the phone's notifications (DIP-S11.1 D-1). */
  items: { id: string; createdAt: string }[];
}

const HOME_COLUMNS = 'id, budget_id, child_person_id, amount, description, created_at';

/** The pending requests a parent can answer, for Home's card and the badge; null when a read fails. */
export async function loadRequestSummary(client: ApprovalsClient, locale?: string): Promise<RequestSummary | null> {
  try {
    const [budgets, pendingAnswer, peopleAnswer] = await Promise.all([
      loadBudgets(client),
      client.from('purchase_requests').select(HOME_COLUMNS).eq('status', 'pending').order('created_at', { ascending: true }),
      client.from('people').select(PERSON_COLUMNS),
    ]);
    const pending = readRows(pendingAnswer, (v) => {
      const r = row(v);
      const amount = toAmount(r?.amount);
      if (!r || !str(r.id) || !str(r.budget_id) || !str(r.child_person_id) || amount === null || typeof r.description !== 'string') return null;
      return {
        id: r.id,
        createdAt: typeof r.created_at === 'string' ? r.created_at : '',
        budgetId: r.budget_id,
        childId: r.child_person_id,
        amount,
        description: r.description,
      };
    });
    const people = readRows(peopleAnswer, toName);
    if (!budgets || !pending || !people) return null;
    const names = new Map(people);
    const editable = new Map(budgets.filter((b) => b.canEdit && b.archivedAt === null).map((b) => [b.id, b.currency] as const));
    const open = pending.filter((r) => editable.has(r.budgetId));
    const childNames = [...new Set(open.map((r) => nameOr(names, r.childId)))];
    const first = open[0];
    return {
      count: open.length,
      one:
        open.length === 1 && first
          ? { name: nameOr(names, first.childId), item: first.description, amount: formatMoney(first.amount, editable.get(first.budgetId) ?? familyCurrency(editable.values()), locale) }
          : null,
      names: childNames,
      items: open.map((r) => ({ id: r.id, createdAt: r.createdAt })),
    };
  } catch {
    return null;
  }
}

/** "Mom and Dad", "Mom", "Mom, Dad and Gran". */
function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The Home card's two lines, or null with nothing to answer (D-4). */
export function homeCardWords(summary: RequestSummary | null): { title: string; body: string } | null {
  if (!summary || summary.count === 0) return null;
  if (summary.one) return { title: HOME_REQUEST_TEXT.oneTitle(summary.one.name), body: HOME_REQUEST_TEXT.oneBody(summary.one.item, summary.one.amount) };
  return { title: HOME_REQUEST_TEXT.manyTitle(summary.count), body: HOME_REQUEST_TEXT.manyBody(joinNames(summary.names)) };
}
