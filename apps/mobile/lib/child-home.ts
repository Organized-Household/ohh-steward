// Child home (S7.1; DIP-S7.1 B-1 to B-3, D-1 to D-9). A signed-in child sees only their own
// budget: their spending money, what's left of today's limit, their allowance (expected or
// received), one savings goal, "I spent money", "Ask to buy" and their latest entries. Every read
// is an ordinary read with the child's own rights, so the database rules decide what comes back
// (AC3). The one write is "I got it" (S7.2 D-4), through mark_allowance_received. Every decision
// the screen makes is here.
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadBudgets, type Budget } from './accounts';
import { toListEntry, type ListEntry } from './entries';
import { sortGoals, progress } from './goals';
import { loadReceived, loadSpending, loadTimeZone, todayIn, type HomeClient } from './home';
import type { MeResult } from './me';
import { formatMoney, toAmount } from './money';
import { firstSetupFor, loadCategoryRefs, loadPlan, readPeriods, type MonthFigures, type Period, type PeriodsClient, type SetupHome } from './periods';

export const CHILD_HOME_TEXT = {
  hi: (name: string) => `Hi ${name}`,
  spendingMoney: 'Your spending money',
  noSpendingAccount: 'No spending money account yet',
  canSpendBefore: 'Today you can spend ',
  canSpendAmount: (amount: string) => `${amount} more`,
  canSpendAfter: ' without asking.',
  usedToday: (used: string, limit: string) => `${used} of ${limit} used today`,
  limitUsed: (limit: string) => `You've used today's ${limit}. Ask before you spend more.`,
  allowance: (amount: string) => `Allowance, ${amount}`,
  expectedToday: 'Expected today. Tap when you have it.',
  expectedOn: (date: string) => `Expected ${date}. Tap when you have it.`,
  gotIt: 'I got it',
  markFailed: "Couldn't mark it. Check your connection and try again.",
  receivedToday: 'Received today. Added to your money.',
  receivedOn: (date: string) => `Received ${date}. Added to your money.`,
  startsOn: (date: string) => `Starts ${date}`,
  nothingDue: 'Nothing due yet',
  goalShare: (percent: number) => `${percent}%`,
  savedOf: (saved: string, target: string) => `${saved} saved of ${target}`,
  spentMoney: 'I spent money',
  askToBuy: 'Ask to buy',
  lately: 'Recently',
  noEntries: 'Nothing yet. Tap I spent money when you buy something.',
  today: 'Today',
  addedBy: (name: string) => `added by ${name}`,
  approvedBy: (name: string) => `approved by ${name}`,
  answers: 'Answers',
  saidYes: (who: string, item: string, amount: string) => `${who} said yes to ${item}, ${amount}.`,
  saidNo: (who: string, item: string, amount: string) => `${who} said no to ${item}, ${amount}.`,
  aParent: 'A parent',
  someoneWhoLeft: 'someone who left',
  partFailed: "Couldn't load this. Check your connection and try again.",
  loadFailed: "Couldn't load your home. Check your connection and try again.",
  noBudget: 'There’s no budget to show yet.',
  tryAgain: 'Try again',
} as const;

/** The latest entries "Lately" shows (D-8). */
export const LATELY_LIMIT = 5;

// --- Who gets which Home (D-1) --------------------------------------------------------------

export type HomeKind = 'loading' | 'error' | 'refused' | 'child' | 'budget';

/**
 * Which Home to show, from the signed-in person's role and nothing else (never the address). A
 * child gets Child home; a parent or other adult the budget page. Until the role is read nothing is
 * shown, and when it can't be read neither Home is shown, so nobody lands on the other one. No
 * person at all is a refused session since DIP-STEW-139 B-2 (a).
 */
export function homeKindFor(result: MeResult | null): HomeKind {
  if (result === null) return 'loading';
  if (result.status === 'error') return 'error';
  // DIP-STEW-139 B-2 (a): signed in with no person row (for example removed from the household while
  // still signed in) is a refused session, with Try again and Sign out, not an empty budget.
  if (result.status === 'none') return 'refused';
  return result.me.role === 'child' ? 'child' : 'budget';
}

/** The title row's "Hi Leo": the first word of the name. */
export function firstName(displayName: string): string {
  return displayName.trim().split(/\s+/)[0] ?? '';
}

// --- Rules -----------------------------------------------------------------------------------

const cents = (value: number) => Math.round(value * 100);
const fromCents = (value: number) => value / 100;

export interface MoneyRecord {
  id: string;
  kind: 'account' | 'savings' | 'goal';
  name: string;
  currency: string;
  openingBalance: number;
  balance: number;
  target: number | null;
  isMainSpending: boolean;
  archived: boolean;
}

/** "Your spending money" (B-3): the live main spending account's balance, or null when there is none. */
export function spendingMoney(records: readonly MoneyRecord[]): number | null {
  const main = records.find((r) => r.kind !== 'goal' && r.isMainSpending && !r.archived);
  return main ? main.balance : null;
}

/** Today's spending (D-5), summed in cents. */
export function sumAmounts(amounts: readonly number[]): number {
  return fromCents(amounts.reduce((total, amount) => total + cents(amount), 0));
}

export interface LimitView {
  limit: number;
  used: number;
  left: number;
  share: number;
  reached: boolean;
}

/** What's left of today's limit (D-5): display only; the database still decides "not approved". */
export function limitView(limit: number, used: number): LimitView {
  const left = Math.max(0, cents(limit) - cents(used));
  return {
    limit,
    used,
    left: fromCents(left),
    share: limit > 0 ? Math.min(1, Math.max(0, used / limit)) : 1,
    reached: left === 0,
  };
}

export interface Schedule {
  id: string;
  amount: number;
  startDate: string;
}

export interface AllowanceEntry {
  id: string;
  scheduleId: string;
  dueDate: string;
  amount: number;
  received: boolean;
}

export type AllowanceStatus =
  | { kind: 'expected'; date: string }
  | { kind: 'received'; date: string }
  | { kind: 'starts'; date: string }
  | { kind: 'nothing' };

export interface AllowanceRow {
  id: string;
  amount: number;
  status: AllowanceStatus;
  /** The expected entry "I got it" marks received (S7.2 D-4); null when nothing waits. */
  entryId: string | null;
}

/**
 * One row per active schedule (D-6). The oldest entry still expected, due today or earlier, comes
 * first, with its own stored amount (S7.2 B-1, D-4); else the latest received one; else when the
 * schedule starts. An expected entry is never added to any amount on the page (S7.2 AC2).
 */
export function allowanceRows(schedules: readonly Schedule[], entries: readonly AllowanceEntry[], today: string): AllowanceRow[] {
  return [...schedules]
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id.localeCompare(b.id))
    .map((schedule) => {
      const due = entries.filter((e) => e.scheduleId === schedule.id && e.dueDate <= today);
      const waiting = due.filter((e) => !e.received).sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
      if (waiting) {
        return { id: schedule.id, amount: waiting.amount, status: { kind: 'expected', date: waiting.dueDate }, entryId: waiting.id };
      }
      const latest = due.sort((a, b) => b.dueDate.localeCompare(a.dueDate))[0];
      let status: AllowanceStatus;
      if (latest) status = { kind: 'received', date: latest.dueDate };
      else if (schedule.startDate > today) status = { kind: 'starts', date: schedule.startDate };
      else status = { kind: 'nothing' };
      return { id: schedule.id, amount: latest ? latest.amount : schedule.amount, status, entryId: null };
    });
}

/** "Dec 8", read as a calendar date with no time zone shift. */
export function shortDate(date: string, locale?: string): string {
  const at = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))));
  return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(at);
}

/** The allowance row's second line (D-6). */
export function allowanceLine(status: AllowanceStatus, today: string, locale?: string): string {
  switch (status.kind) {
    case 'expected':
      return status.date === today ? CHILD_HOME_TEXT.expectedToday : CHILD_HOME_TEXT.expectedOn(shortDate(status.date, locale));
    case 'received':
      return status.date === today ? CHILD_HOME_TEXT.receivedToday : CHILD_HOME_TEXT.receivedOn(shortDate(status.date, locale));
    case 'starts':
      return CHILD_HOME_TEXT.startsOn(shortDate(status.date, locale));
    default:
      return CHILD_HOME_TEXT.nothingDue;
  }
}

export interface GoalView {
  id: string;
  name: string;
  percent: number;
  saved: number;
  target: number;
}

/** The goal card (D-7): the first live goal in the Savings goals screen's order, or null. */
export function pickGoal(records: readonly MoneyRecord[]): GoalView | null {
  const goals = records
    .filter((r) => r.kind === 'goal' && !r.archived && r.target !== null)
    .map((r) => ({ id: r.id, name: r.name, balance: r.balance, target: r.target ?? 0 }));
  const first = sortGoals(goals)[0];
  if (!first) return null;
  return {
    id: first.id,
    name: first.name,
    percent: Math.floor(progress(first.balance, first.target).share * 100),
    saved: first.balance,
    target: first.target,
  };
}

export interface LatelyRow {
  id: string;
  what: string;
  when: string;
  amount: number;
  moneyIn: boolean;
}

/**
 * "Lately" (D-8): the newest live entries, newest date first, with "added by" when someone else
 * added it. A savings goal move is money moved, not spent or received, so it is left out, as the
 * daily limit leaves it out.
 */
export function latelyRows(
  entries: readonly ListEntry[],
  people: ReadonlyMap<string, string>,
  myId: string,
  today: string,
  locale?: string,
): LatelyRow[] {
  return entries
    .filter((e) => e.deletedAt === null && !e.isMove)
    .sort((a, b) => b.occurredOn.localeCompare(a.occurredOn) || b.createdAt.localeCompare(a.createdAt))
    .slice(0, LATELY_LIMIT)
    .map((e) => {
      const day = e.occurredOn === today ? CHILD_HOME_TEXT.today : shortDate(e.occurredOn, locale);
      const name = e.createdBy !== null ? (people.get(e.createdBy) ?? CHILD_HOME_TEXT.someoneWhoLeft) : '';
      // A request expense says which parent approved it (DIP-S7.5 B-2).
      const by =
        e.createdBy !== null && e.createdBy !== myId
          ? ` · ${e.fromRequest ? CHILD_HOME_TEXT.approvedBy(name) : CHILD_HOME_TEXT.addedBy(name)}`
          : '';
      return { id: e.id, what: e.description, when: `${day}${by}`, amount: e.amount, moneyIn: e.direction === 'income' };
    });
}

/** How many answers, and for how long, Child home's "Answers" card shows (DIP-S7.5 B-1). */
export const ANSWERS_LIMIT = 3;
export const ANSWERS_DAYS = 7;

export interface AnswerRow {
  id: string;
  text: string;
  yes: boolean;
}

export interface AnsweredRequest {
  id: string;
  description: string;
  amount: number;
  approved: boolean;
  decidedBy: string | null;
}

/** "Mom said yes to Comic book, $6.50." / "A parent said no to …" (DIP-S7.5 B-1). */
export function answerRows(
  answers: readonly AnsweredRequest[],
  people: ReadonlyMap<string, string>,
  currency: string,
  locale?: string,
): AnswerRow[] {
  return answers.slice(0, ANSWERS_LIMIT).map((a) => {
    const name = a.decidedBy !== null ? people.get(a.decidedBy)?.trim() : undefined;
    const who = name ? name : CHILD_HOME_TEXT.aParent;
    const amount = formatMoney(a.amount, currency, locale);
    return {
      id: a.id,
      text: a.approved ? CHILD_HOME_TEXT.saidYes(who, a.description, amount) : CHILD_HOME_TEXT.saidNo(who, a.description, amount),
      yes: a.approved,
    };
  });
}

/** "$3.00" in the budget's currency. */
export function money(amount: number, currency: string, locale?: string): string {
  return formatMoney(amount, currency, locale);
}

// --- Reading ---------------------------------------------------------------------------------

interface DbError {
  code?: string;
  message?: string;
}

type Result = { data: unknown; error: DbError | null };

export interface Query extends PromiseLike<Result> {
  eq(column: string, value: string | boolean): Query;
  in(column: string, values: readonly string[]): Query;
  is(column: string, value: null): Query;
  gte(column: string, value: string): Query;
  lte(column: string, value: string): Query;
  order(column: string, options: { ascending: boolean }): Query;
  limit(count: number): Query;
}

/** The reads this file makes; the Supabase client provides them. */
export interface ChildHomeClient {
  rpc(fn: 'my_budgets'): PromiseLike<Result>;
  rpc(fn: 'my_person'): PromiseLike<Result>;
  rpc(fn: 'mark_allowance_received', args: { p_entry_id: string }): PromiseLike<Result>;
  rpc(fn: 'ensure_period', args: { p_budget_id: string }): PromiseLike<Result>;
  from(table: string): { select(columns: string): Query };
}

/** The app's Supabase client, seen through the few calls this file makes (as in accounts.ts). */
export function asChildHomeClient(client: SupabaseClient): ChildHomeClient {
  return client as unknown as ChildHomeClient;
}

/** A part of the page that loaded, or failed on its own (D-9). */
export type Part<T> = { ok: true; value: T } | { ok: false };

export type ChildHomeState =
  | { status: 'error' }
  | { status: 'no-budget' }
  /** The child's own budget has no month yet: first setup's three steps (DIP-S6.5 D-3). */
  | { status: 'setup'; home: SetupHome }
  | {
      status: 'ok';
      budget: Budget;
      today: string;
      spending: Part<number | null>;
      limit: Part<LimitView | null>;
      allowance: Part<AllowanceRow[]>;
      goal: Part<GoalView | null>;
      lately: Part<LatelyRow[]>;
      answers: Part<AnswerRow[]>;
      /** This month's left to spend and Categories, as My budget shows them (owner, Dec 15). */
      month: Part<MonthFigures>;
    };

const str = (v: unknown): v is string => typeof v === 'string' && v !== '';
const strOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string';
const failed = { ok: false } as const;
const ok = <T>(value: T): Part<T> => ({ ok: true, value });

const RECORD_COLUMNS = 'id, kind, name, currency, opening_balance, target_amount, is_main_spending, archived_at';
const ENTRY_COLUMNS =
  'id, budget_id, balance_record_id, category_id, direction, amount, description, occurred_on, created_at, created_by, updated_by, deleted_at, approval_status, transfer_id, source';

function toRecord(value: unknown, totals: ReadonlyMap<string, number>): MoneyRecord | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  const opening = toAmount(r.opening_balance);
  const target = r.target_amount === null ? null : toAmount(r.target_amount);
  if (!str(r.id) || typeof r.name !== 'string' || !str(r.currency) || opening === null) return null;
  if (r.kind !== 'account' && r.kind !== 'savings' && r.kind !== 'goal') return null;
  if (typeof r.is_main_spending !== 'boolean' || !strOrNull(r.archived_at)) return null;
  if (r.target_amount !== null && target === null) return null;
  return {
    id: r.id,
    kind: r.kind,
    name: r.name,
    currency: r.currency.trim(),
    openingBalance: opening,
    balance: totals.get(r.id) ?? opening,
    target,
    isMainSpending: r.is_main_spending,
    archived: r.archived_at !== null,
  };
}

function readRows<T>(result: Result, read: (row: unknown) => T | null): T[] | null {
  if (result.error || !Array.isArray(result.data)) return null;
  const out: T[] = [];
  for (const row of result.data as unknown[]) {
    const item = read(row);
    if (item === null) return null;
    out.push(item);
  }
  return out;
}

/** The budget's live money records with their balances (also Ask to buy, S7.4); null when a read fails. */
export async function loadRecords(client: ChildHomeClient, budgetId: string): Promise<MoneyRecord[] | null> {
  const records = await client.from('balance_records').select(RECORD_COLUMNS).eq('budget_id', budgetId).is('deleted_at', null);
  if (records.error || !Array.isArray(records.data)) return null;
  const ids = (records.data as unknown[]).flatMap((row) => {
    const id = typeof row === 'object' && row !== null ? (row as Record<string, unknown>).id : undefined;
    return str(id) ? [id] : [];
  });
  const totals = new Map<string, number>();
  if (ids.length > 0) {
    const rows = await client.from('balance_record_totals').select('balance_record_id, current_balance').in('balance_record_id', ids);
    const read = readRows(rows, (row) => {
      if (typeof row !== 'object' || row === null) return null;
      const r = row as Record<string, unknown>;
      return str(r.balance_record_id) ? ([r.balance_record_id, toAmount(r.current_balance)] as const) : null;
    });
    if (!read) return null;
    for (const [id, current] of read) if (current !== null) totals.set(id, current);
  }
  return readRows(records, (row) => toRecord(row, totals));
}

interface Person {
  id: string;
  name: string;
}

/** Names only: signed-in callers can read a person's id and display name, not birth dates or sign-ins. */
function toPerson(value: unknown): Person | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  if (!str(r.id) || typeof r.display_name !== 'string') return null;
  return { id: r.id, name: r.display_name };
}

interface Me {
  personId: string;
  isMinor: boolean;
}

/** The caller's own row from my_person(): their person id and whether the database counts them as under 18. */
function toMe(answer: Result): Me | null {
  if (answer.error || !Array.isArray(answer.data) || answer.data.length !== 1) return null;
  const r = answer.data[0] as Record<string, unknown> | null;
  if (!r || !str(r.person_id) || typeof r.is_minor !== 'boolean') return null;
  return { personId: r.person_id, isMinor: r.is_minor };
}

function toAnswered(value: unknown): AnsweredRequest | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  const amount = toAmount(r.amount);
  if (!str(r.id) || typeof r.description !== 'string' || amount === null || !strOrNull(r.decided_by)) return null;
  if (r.status !== 'approved' && r.status !== 'declined') return null;
  return { id: r.id, description: r.description, amount, approved: r.status === 'approved', decidedBy: r.decided_by === '' ? null : r.decided_by };
}

function toSchedule(value: unknown): Schedule | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  const amount = toAmount(r.amount);
  return str(r.id) && str(r.start_date) && amount !== null ? { id: r.id, amount, startDate: r.start_date } : null;
}

function toAllowanceEntry(value: unknown): AllowanceEntry | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  const amount = toAmount(r.amount);
  if (!str(r.id) || !str(r.schedule_id) || !str(r.due_date) || amount === null) return null;
  if (r.status !== 'expected' && r.status !== 'received') return null;
  return { id: r.id, scheduleId: r.schedule_id, dueDate: r.due_date, amount, received: r.status === 'received' };
}

const amountOf = (row: unknown): number | null =>
  typeof row === 'object' && row !== null ? toAmount((row as Record<string, unknown>).amount) : null;

/**
 * Everything Child home shows, for the signed-in child's own budget only (D-2). The budget and
 * today's date must load; each other part may fail on its own (D-9).
 */
export async function loadChildHome(client: ChildHomeClient, now: Date = new Date()): Promise<ChildHomeState> {
  try {
    const [budgets, timeZone] = await Promise.all([loadBudgets(client), loadTimeZone(client as unknown as HomeClient)]);
    if (!budgets) return { status: 'error' };
    const budget = budgets.find((b) => b.isMine && b.kind === 'personal') ?? null;
    if (!budget) return { status: 'no-budget' };

    // ensure_period makes this month (and copies last month's plan) as on Home. With no period at
    // all, the child sets up their own budget here (DIP-S6.5 D-3). If the call fails, the rest of
    // Child home still shows, as before.
    const ensured = await Promise.resolve(client.rpc('ensure_period', { p_budget_id: budget.id })).catch(() => null);
    const periods = ensured && !ensured.error ? readPeriods(ensured.data) : null;
    if (periods !== null && periods.length === 0) {
      const periodsClient = client as unknown as PeriodsClient;
      const categories = await loadCategoryRefs(periodsClient);
      if (!categories) return { status: 'error' };
      const setup = await firstSetupFor(periodsClient, budget, budgets, categories);
      if (setup.status === 'setup') return { status: 'setup', home: setup };
      if (setup.status === 'error') return { status: 'error' };
    }
    const today = todayIn(timeZone, now);
    const thisMonth: Period | undefined = periods?.[0];
    // Read alongside the rest; never throws.
    const monthRead = loadMonth(client as unknown as PeriodsClient, budget.currency, thisMonth, timeZone);

    const answeredSince = new Date(now.getTime() - ANSWERS_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const [records, peopleRows, meAnswer, recent, todays, schedules, entries, answered] = await Promise.all([
      loadRecords(client, budget.id).catch(() => null),
      client.from('people').select('id, display_name'),
      Promise.resolve(client.rpc('my_person')).catch((): Result => ({ data: null, error: { message: 'offline' } })),
      client
        .from('transactions')
        .select(ENTRY_COLUMNS)
        .eq('budget_id', budget.id)
        .is('deleted_at', null)
        .is('transfer_id', null)
        .order('occurred_on', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(LATELY_LIMIT),
      // The daily-limit trigger's own rule (DIP-S2.3 D-8, DIP-S6.8): live expenses that aren't goal
      // moves, dated today or later in the household time zone.
      client
        .from('transactions')
        .select('amount')
        .eq('budget_id', budget.id)
        .eq('direction', 'expense')
        .is('deleted_at', null)
        .is('transfer_id', null)
        .gte('occurred_on', today),
      client.from('allowance_schedules').select('id, amount, start_date').eq('budget_id', budget.id).eq('active', true),
      client
        .from('allowance_entries')
        .select('id, schedule_id, due_date, status, amount')
        .eq('budget_id', budget.id)
        .lte('due_date', today)
        .order('due_date', { ascending: false })
        .limit(200),
      // Answers from the last 7 days (DIP-S7.5 B-1): only the child's own requests are in their budget.
      client
        .from('purchase_requests')
        .select('id, description, amount, status, decided_by')
        .eq('budget_id', budget.id)
        .in('status', ['approved', 'declined'])
        .gte('decided_at', answeredSince)
        .order('decided_at', { ascending: false })
        .limit(ANSWERS_LIMIT),
    ]);

    const month = await monthRead;
    const people = readRows(peopleRows, toPerson);
    const me = toMe(meAnswer);
    const names = new Map((people ?? []).map((p) => [p.id, p.name] as const));

    let limit: Part<LimitView | null> = failed;
    if (me) {
      if (!me.isMinor) limit = ok(null);
      else {
        const limitRows = await client.from('daily_limits').select('amount').eq('child_person_id', me.personId);
        const amounts = readRows(limitRows, amountOf);
        const used = readRows(todays, amountOf);
        if (amounts && used) limit = ok(amounts[0] === undefined ? null : limitView(amounts[0], sumAmounts(used)));
      }
    }

    const scheduleList = readRows(schedules, toSchedule);
    const entryList = readRows(entries, toAllowanceEntry);
    const recentList = readRows(recent, toListEntry);
    const answeredList = answered ? readRows(answered, toAnswered) : null;

    return {
      status: 'ok',
      budget,
      today,
      spending: records ? ok(spendingMoney(records)) : failed,
      limit,
      allowance: scheduleList && entryList ? ok(allowanceRows(scheduleList, entryList, today)) : failed,
      goal: records ? ok(pickGoal(records)) : failed,
      lately: recentList && people && me ? ok(latelyRows(recentList, names, me.personId, today)) : failed,
      answers: answeredList && people ? ok(answerRows(answeredList, names, budget.currency)) : failed,
      month,
    };
  } catch {
    return { status: 'error' };
  }
}

/**
 * This month's figures for the two blocks My budget shows (owner, Dec 15: a child sees "exactly
 * what I see in My budget"). Fails on its own (D-9), also when this month couldn't be started.
 */
async function loadMonth(
  client: PeriodsClient,
  currency: string,
  period: Period | undefined,
  timeZone: string | null,
): Promise<Part<MonthFigures>> {
  if (!period) return failed;
  try {
    const [categories, lines, spent, received] = await Promise.all([
      loadCategoryRefs(client),
      loadPlan(client, period.id),
      loadSpending(client as unknown as HomeClient, period.id),
      loadReceived(client as unknown as HomeClient, period.id),
    ]);
    if (!categories || !lines || !spent || !received) return failed;
    return ok({ currency, categories, lines, spent, received, period, timeZone });
  } catch {
    return failed;
  }
}

/**
 * "I got it" (S7.2 D-4): marks one expected entry received. The database adds the income, once,
 * even after a second tap; true when it did or already had.
 */
export async function markReceived(client: ChildHomeClient, entryId: string): Promise<boolean> {
  try {
    const { data, error } = await client.rpc('mark_allowance_received', { p_entry_id: entryId });
    if (error || typeof data !== 'object' || data === null) return false;
    const status = (data as Record<string, unknown>).status;
    return status === 'received' || status === 'already_received';
  } catch {
    return false;
  }
}
