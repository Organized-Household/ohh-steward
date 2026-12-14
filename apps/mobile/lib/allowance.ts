// Allowance and limits (S7.2; DIP-S7.2 D-1, D-5, B-3, B-4). A parent sets each child's allowance:
// amount, how often, the day, when it starts and which account it goes into. There is one schedule
// per child (B-4): Save changes it, Stop allowance and Start again switch it off and on. Writes go
// straight to allowance_schedules with the parent's own session, so the database rules decide (AC4);
// the screen only hides what would always fail. The history lists the last entries, and a parent can
// mark an expected one received with the same function the child's "I got it" uses (D-5).
// The same page sets the child's daily limit (S7.3; DIP-S7.3 D-1): under 18 only, set, change or
// remove, straight to daily_limits with the parent's session; the database refuses everyone else.
// Every decision the screens make is here.
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadBudgets, type Budget } from './accounts';
import { shortDate } from './child-home';
import { addMonths } from './goals';
import { loadTimeZone, todayIn, type HomeClient } from './home';
import { formatMoney, parseAmount, toAmount } from './money';

export const ALLOWANCE_PATH = '/allowance';
export const ALLOWANCE_CHILD_PATH = '/allowance-child';
export const ALLOWANCE_MAX = 10000;
/** Entries the history shows (D-5). */
export const HISTORY_LIMIT = 12;

export function allowanceChildHref(budgetId: string): string {
  return `${ALLOWANCE_CHILD_PATH}?budget=${budgetId}`;
}

export const FREQUENCIES = ['weekly', 'every_two_weeks', 'monthly'] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export const FREQUENCY_LABELS: Readonly<Record<Frequency, string>> = {
  weekly: 'Every week',
  every_two_weeks: 'Every two weeks',
  monthly: 'Every month',
};

/** ISO weekdays, 1 Monday to 7 Sunday, as the table stores them. */
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
export const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

export const ALLOWANCE_TEXT = {
  title: 'Allowance and limits',
  intro: 'Pick a child to set their allowance.',
  noChildren: 'No children in this household yet.',
  noAllowance: 'No allowance yet',
  stopped: 'Allowance stopped',
  grownUp: '18 or older: they manage their own money',
  amountLabel: (currency: string) => `Amount (${currency})`,
  howOften: 'How often',
  dayLabel: 'Day',
  dayOfMonth: (day: number) => `Day ${day} of the month`,
  lastDayNote: 'Paid on the last day in shorter months',
  startsOn: 'Starts on',
  intoAccount: 'Into which account',
  noAccount: 'This budget has no account yet. Add one in Accounts first.',
  spendingMoney: 'Spending money',
  save: 'Save',
  saving: 'Saving…',
  saved: 'Allowance saved.',
  stop: 'Stop allowance',
  startAgain: 'Start again',
  stoppedNote: 'This allowance is stopped. Nothing new is expected until you start it again.',
  history: 'History',
  noHistory: 'Nothing expected yet.',
  markReceived: 'Mark received',
  earlier: 'Earlier day',
  later: 'Later day',
  unavailable: "This child's allowance isn't available.",
  loadFailed: "Couldn't load allowances. Check your connection and try again.",
  tryAgain: 'Try again',
} as const;

export const ALLOWANCE_MESSAGES = {
  amountFormat: 'Enter an amount like 10 or 10.50.',
  amountRange: 'Use an amount more than $0 and at most $10,000.',
  notAllowed: 'Only a parent can change this allowance.',
  notDue: "This allowance isn't due yet.",
  accountRequired: 'Pick an account for this allowance first.',
  failed: "Couldn't save. Check your connection and try again.",
  markFailed: "Couldn't mark it. Check your connection and try again.",
} as const;

export const LIMIT_TEXT = {
  heading: 'Daily limit',
  intro: 'Spending over this in one day is still saved, marked "not approved", and you get a notice.',
  current: (amount: string) => `Up to ${amount} a day`,
  none: 'No daily limit',
  amountLabel: (currency: string) => `Daily limit (${currency})`,
  save: 'Save limit',
  remove: 'Remove limit',
  saved: 'Daily limit saved.',
  removed: 'Daily limit removed.',
  adultsOnly: 'Daily limits are for children under 18.',
  oldLimit: (amount: string) => `An old limit of ${amount} a day is kept but no longer applies.`,
  notAllowed: "You can't change this limit.",
  failed: "Couldn't save the limit. Check your connection and try again.",
} as const;

// --- Rules -----------------------------------------------------------------------------------

/** "15th", "1st", "22nd". */
export function ordinal(day: number): string {
  const tens = day % 100;
  if (tens >= 11 && tens <= 13) return `${day}th`;
  return `${day}${['th', 'st', 'nd', 'rd'][day % 10] ?? 'th'}`;
}

/** "every Saturday", "every other Saturday", "on the 15th of each month". */
export function whenLine(frequency: Frequency, day: number): string {
  if (frequency === 'monthly') return `on the ${ordinal(day)} of each month`;
  const name = WEEKDAYS[day - 1] ?? '';
  return frequency === 'weekly' ? `every ${name}` : `every other ${name}`;
}

export interface ScheduleView {
  id: string;
  amount: number;
  frequency: Frequency;
  day: number;
  startDate: string;
  destinationId: string;
  active: boolean;
}

/** The list's line for one child (D-1). */
export function scheduleLine(schedule: ScheduleView | null, currency: string, locale?: string): string {
  if (schedule === null) return ALLOWANCE_TEXT.noAllowance;
  if (!schedule.active) return ALLOWANCE_TEXT.stopped;
  return `Allowance, ${formatMoney(schedule.amount, currency, locale)} ${whenLine(schedule.frequency, schedule.day)}`;
}

/** The typed amount, checked like the table: more than 0, at most 10,000.00. */
export function checkAmount(text: string): { ok: true; value: number } | { ok: false; message: string } {
  const parsed = parseAmount(text);
  if (!parsed.ok) return { ok: false, message: parsed.kind === 'range' ? ALLOWANCE_MESSAGES.amountRange : ALLOWANCE_MESSAGES.amountFormat };
  if (parsed.value <= 0 || parsed.value > ALLOWANCE_MAX) return { ok: false, message: ALLOWANCE_MESSAGES.amountRange };
  return { ok: true, value: parsed.value };
}

/** The day a frequency starts on when the parent switches to it (Saturday, or the 1st). */
export function defaultDay(frequency: Frequency): number {
  return frequency === 'monthly' ? 1 : 6;
}

/** Keeps the day inside the new frequency's range (1 to 7, or 1 to 31). */
export function dayFor(frequency: Frequency, day: number): number {
  const max = frequency === 'monthly' ? 31 : 7;
  return day >= 1 && day <= max ? day : defaultDay(frequency);
}

/** Days 29 to 31 don't exist in every month; the job pays on the last day then (S7.6). */
export function needsLastDayNote(frequency: Frequency, day: number): boolean {
  return frequency === 'monthly' && day >= 29;
}

/** A YYYY-MM-DD date n days on. */
export function addDays(date: string, days: number): string {
  const at = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)) + days));
  return at.toISOString().slice(0, 10);
}

/** The start date can't go before today, or before the date a schedule already has (B-2 keeps old days). */
export function earliestStart(today: string, saved: string | null): string {
  return saved !== null && saved < today ? saved : today;
}

export { addMonths };

export interface AccountChoice {
  id: string;
  name: string;
  isMainSpending: boolean;
}

/** The account the form opens on (B-3): the schedule's own if it is still open, else main spending, else the first. */
export function pickAccount(accounts: readonly AccountChoice[], saved: string | null): string | null {
  if (saved !== null && accounts.some((a) => a.id === saved)) return saved;
  return (accounts.find((a) => a.isMainSpending) ?? accounts[0])?.id ?? null;
}

/** "Sat Dec 12". */
export function dayDate(date: string, locale?: string): string {
  const at = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))));
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(at);
  return `${weekday} ${shortDate(date, locale)}`;
}

export interface HistoryEntry {
  id: string;
  dueDate: string;
  amount: number;
  received: boolean;
  receivedOn: string | null;
  receivedBy: string | null;
}

export interface HistoryRow {
  id: string;
  line: string;
  received: boolean;
  /** A parent may mark it received: expected, due, and the budget is theirs to edit. */
  canMark: boolean;
}

/** The history (D-5): newest first, "Sat Dec 12, $10, Expected" or "Sat Dec 5, $10, Received Dec 6 by Leo". */
export function historyRows(
  entries: readonly HistoryEntry[],
  names: ReadonlyMap<string, string>,
  currency: string,
  today: string,
  canEdit: boolean,
  locale?: string,
): HistoryRow[] {
  return [...entries]
    .sort((a, b) => b.dueDate.localeCompare(a.dueDate))
    .slice(0, HISTORY_LIMIT)
    .map((e) => {
      const head = `${dayDate(e.dueDate, locale)}, ${formatMoney(e.amount, currency, locale)}`;
      if (!e.received) return { id: e.id, line: `${head}, Expected`, received: false, canMark: canEdit && e.dueDate <= today };
      const on = e.receivedOn === null ? '' : ` ${shortDate(e.receivedOn, locale)}`;
      const by = e.receivedBy === null ? '' : ` by ${names.get(e.receivedBy) ?? 'someone who left'}`;
      return { id: e.id, line: `${head}, Received${on}${by}`, received: true, canMark: false };
    });
}

/** What to tell a parent when "Mark received" or "I got it" is refused. */
export function markMessage(error: { code?: string; message?: string }): string {
  const text = error.message ?? '';
  if (text.includes('not_due')) return ALLOWANCE_MESSAGES.notDue;
  if (text.includes('account_required')) return ALLOWANCE_MESSAGES.accountRequired;
  if (error.code === '42501' || error.code === 'P0002' || /not_allowed|not_found/.test(text)) return ALLOWANCE_MESSAGES.notAllowed;
  return ALLOWANCE_MESSAGES.markFailed;
}

/** What to tell a parent when a save is refused. */
export function saveMessage(error: { code?: string; message?: string }): string {
  const text = error.message ?? '';
  if (error.code === '42501' || text.includes('row-level security') || text.includes('permission denied')) return ALLOWANCE_MESSAGES.notAllowed;
  if (text.includes('allowance_schedules_amount_range')) return ALLOWANCE_MESSAGES.amountRange;
  return ALLOWANCE_MESSAGES.failed;
}

// --- Reading and writing --------------------------------------------------------------------

interface DbError {
  code?: string;
  message?: string;
}

type Result = { data: unknown; error: DbError | null };

export interface Query extends PromiseLike<Result> {
  eq(column: string, value: string | boolean): Query;
  in(column: string, values: readonly string[]): Query;
  is(column: string, value: null): Query;
  order(column: string, options: { ascending: boolean }): Query;
  limit(count: number): Query;
}

export interface ScheduleWrite {
  amount: number;
  frequency: Frequency;
  day: number;
  start_date: string;
  destination_record_id: string;
  active?: boolean;
}

export interface NewScheduleRow extends ScheduleWrite {
  household_id: string;
  budget_id: string;
  child_person_id: string;
}

/** daily_limits columns a parent may write (S2.4 grants): insert these three, update amount. */
export interface NewLimitRow {
  household_id: string;
  child_person_id: string;
  amount: number;
}

/** The reads and writes these screens make; the Supabase client provides them. */
export interface AllowanceClient {
  rpc(fn: 'my_budgets'): PromiseLike<Result>;
  rpc(fn: 'household_people'): PromiseLike<Result>;
  rpc(fn: 'mark_allowance_received', args: { p_entry_id: string }): PromiseLike<Result>;
  from(table: string): {
    select(columns: string): Query;
    insert(values: NewScheduleRow | NewLimitRow): { select(columns: string): PromiseLike<Result> };
    update(values: Partial<ScheduleWrite> | { amount: number }): {
      eq(column: 'id' | 'child_person_id', value: string): { select(columns: string): PromiseLike<Result> };
    };
    delete(): { eq(column: 'child_person_id', value: string): { select(columns: string): PromiseLike<Result> } };
  };
}

/** The app's Supabase client, seen through the few calls this file makes (as in accounts.ts). */
export function asAllowanceClient(client: SupabaseClient): AllowanceClient {
  return client as unknown as AllowanceClient;
}

const str = (v: unknown): v is string => typeof v === 'string' && v !== '';
const strOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string';
const row = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : null);

function readRows<T>(result: Result, read: (value: unknown) => T | null): T[] | null {
  if (result.error || !Array.isArray(result.data)) return null;
  const out: T[] = [];
  for (const value of result.data as unknown[]) {
    const item = read(value);
    if (item === null) return null;
    out.push(item);
  }
  return out;
}

const SCHEDULE_COLUMNS = 'id, budget_id, amount, frequency, day, start_date, destination_record_id, active, created_at';

interface ScheduleRow extends ScheduleView {
  budgetId: string;
  createdAt: string;
}

function toSchedule(value: unknown): ScheduleRow | null {
  const r = row(value);
  if (!r) return null;
  const amount = toAmount(r.amount);
  const frequency = FREQUENCIES.find((f) => f === r.frequency);
  if (!str(r.id) || !str(r.budget_id) || amount === null || !frequency || typeof r.day !== 'number') return null;
  if (!str(r.start_date) || !str(r.destination_record_id) || typeof r.active !== 'boolean' || !str(r.created_at)) return null;
  return {
    id: r.id,
    budgetId: r.budget_id,
    amount,
    frequency,
    day: r.day,
    startDate: r.start_date,
    destinationId: r.destination_record_id,
    active: r.active,
    createdAt: r.created_at,
  };
}

/** One schedule per child (B-4); if older data ever holds more, the newest counts. */
function newestByBudget(schedules: readonly ScheduleRow[]): Map<string, ScheduleView> {
  const out = new Map<string, ScheduleRow>();
  for (const s of schedules) {
    const seen = out.get(s.budgetId);
    if (!seen || s.createdAt > seen.createdAt) out.set(s.budgetId, s);
  }
  return out;
}

export interface ChildRow {
  budgetId: string;
  name: string;
  currency: string;
  /** False for a child of 18 or more who signs in: their budget is theirs alone (AC4). */
  canEdit: boolean;
  schedule: ScheduleView | null;
}

export type AllowanceListState = { status: 'ok'; children: ChildRow[] } | { status: 'error' };

const childBudgets = (budgets: readonly Budget[]) =>
  budgets.filter((b) => b.kind === 'personal' && b.ownerRole === 'child' && b.archivedAt === null && !b.isMine);

/** The list (D-1): each child's personal budget, with its allowance line; editable ones first. */
export async function loadAllowanceList(client: AllowanceClient): Promise<AllowanceListState> {
  try {
    const budgets = await loadBudgets(client);
    if (!budgets) return { status: 'error' };
    const kids = childBudgets(budgets);
    let schedules = new Map<string, ScheduleView>();
    if (kids.length > 0) {
      const answer = await client
        .from('allowance_schedules')
        .select(SCHEDULE_COLUMNS)
        .in(
          'budget_id',
          kids.map((b) => b.id),
        );
      const read = readRows(answer, toSchedule);
      if (!read) return { status: 'error' };
      schedules = newestByBudget(read);
    }
    const children = kids
      .map((b) => ({ budgetId: b.id, name: b.ownerName ?? b.name, currency: b.currency, canEdit: b.canEdit, schedule: schedules.get(b.id) ?? null }))
      .sort((a, b) => Number(b.canEdit) - Number(a.canEdit) || a.name.localeCompare(b.name));
    return { status: 'ok', children };
  } catch {
    return { status: 'error' };
  }
}

export type AllowanceChildState =
  | {
      status: 'ok';
      today: string;
      budgetId: string;
      householdId: string;
      childPersonId: string;
      name: string;
      currency: string;
      canEdit: boolean;
      accounts: AccountChoice[];
      schedule: ScheduleView | null;
      history: HistoryRow[];
      /** Under 18 today by the child's birth date, the database's own test (is_minor). */
      minor: boolean;
      /** The child's daily limit, if a parent set one (S7.3). */
      limit: number | null;
    }
  | { status: 'unavailable' }
  | { status: 'error' };

function toAccount(value: unknown): AccountChoice | null {
  const r = row(value);
  if (!r || !str(r.id) || typeof r.name !== 'string' || typeof r.is_main_spending !== 'boolean') return null;
  return { id: r.id, name: r.name, isMainSpending: r.is_main_spending };
}

function toHistoryEntry(value: unknown): (HistoryEntry & { transactionId: string | null }) | null {
  const r = row(value);
  if (!r) return null;
  const amount = toAmount(r.amount);
  if (!str(r.id) || !str(r.due_date) || amount === null || (r.status !== 'expected' && r.status !== 'received')) return null;
  if (!strOrNull(r.received_by) || !strOrNull(r.received_transaction_id)) return null;
  return {
    id: r.id,
    dueDate: r.due_date,
    amount,
    received: r.status === 'received',
    receivedOn: null,
    receivedBy: r.received_by,
    transactionId: r.received_transaction_id,
  };
}

/** One child's page (D-1, D-5). Unavailable when the budget isn't a child's personal budget the parent can see. */
export async function loadAllowanceChild(client: AllowanceClient, budgetId: string | null, now: Date = new Date()): Promise<AllowanceChildState> {
  if (budgetId === null) return { status: 'unavailable' };
  try {
    const [budgets, timeZone] = await Promise.all([loadBudgets(client), loadTimeZone(client as unknown as HomeClient)]);
    if (!budgets) return { status: 'error' };
    const budget = childBudgets(budgets).find((b) => b.id === budgetId);
    if (!budget) return { status: 'unavailable' };
    const today = todayIn(timeZone, now);

    const [owner, accounts, schedules, entries, people, household] = await Promise.all([
      client.from('budgets').select('household_id, owner_person_id').eq('id', budgetId),
      client
        .from('balance_records')
        .select('id, name, is_main_spending')
        .eq('budget_id', budgetId)
        .in('kind', ['account', 'savings'])
        .is('archived_at', null)
        .is('deleted_at', null)
        .order('name', { ascending: true }),
      client.from('allowance_schedules').select(SCHEDULE_COLUMNS).eq('budget_id', budgetId),
      client
        .from('allowance_entries')
        .select('id, due_date, status, amount, received_by, received_transaction_id')
        .eq('budget_id', budgetId)
        .order('due_date', { ascending: false })
        .limit(HISTORY_LIMIT),
      client.from('people').select('id, display_name'),
      // Under 18 comes from the database (is_minor, parents only): clients can't read birth dates.
      client.rpc('household_people'),
    ]);

    const ownerRow = owner.error || !Array.isArray(owner.data) ? null : row(owner.data[0]);
    if (!ownerRow || !str(ownerRow.household_id) || !str(ownerRow.owner_person_id)) return { status: 'error' };
    const accountList = readRows(accounts, toAccount);
    const scheduleList = readRows(schedules, toSchedule);
    const entryList = readRows(entries, toHistoryEntry);
    const peopleRows = readRows(people, (v) => {
      const r = row(v);
      return r && str(r.id) && typeof r.display_name === 'string' ? { id: r.id, name: r.display_name } : null;
    });
    const minorRows = readRows(household, (v) => {
      const r = row(v);
      return r && str(r.id) ? { id: r.id, minor: r.is_minor === true } : null;
    });
    if (!accountList || !scheduleList || !entryList || !peopleRows || !minorRows) return { status: 'error' };
    const peopleList = peopleRows.map((p) => [p.id, p.name] as const);
    const childPersonId = ownerRow.owner_person_id;

    const limits = await client.from('daily_limits').select('amount').eq('child_person_id', childPersonId);
    const limitList = readRows(limits, (v) => toAmount(row(v)?.amount));
    if (!limitList) return { status: 'error' };

    // The day the money was marked received is the income entry's date (D-3 occurred_on).
    const txIds = entryList.flatMap((e) => (e.transactionId ? [e.transactionId] : []));
    const receivedOn = new Map<string, string>();
    if (txIds.length > 0) {
      const tx = await client.from('transactions').select('id, occurred_on').in('id', txIds);
      const read = readRows(tx, (v) => {
        const r = row(v);
        return r && str(r.id) && str(r.occurred_on) ? ([r.id, r.occurred_on] as const) : null;
      });
      if (!read) return { status: 'error' };
      for (const [id, on] of read) receivedOn.set(id, on);
    }
    const withDates = entryList.map((e) => ({ ...e, receivedOn: e.transactionId ? (receivedOn.get(e.transactionId) ?? null) : null }));

    return {
      status: 'ok',
      today,
      budgetId,
      householdId: ownerRow.household_id,
      childPersonId,
      name: budget.ownerName ?? budget.name,
      currency: budget.currency,
      canEdit: budget.canEdit,
      accounts: accountList,
      schedule: newestByBudget(scheduleList).get(budgetId) ?? null,
      history: historyRows(withDates, new Map(peopleList), budget.currency, today, budget.canEdit),
      minor: minorRows.find((p) => p.id === childPersonId)?.minor ?? false,
      limit: limitList[0] ?? null,
    };
  } catch {
    return { status: 'error' };
  }
}

export interface ScheduleForm {
  amount: string;
  frequency: Frequency;
  day: number;
  startDate: string;
  accountId: string | null;
}

export type SaveResult = { ok: true } | { ok: false; message: string };

type Page = Extract<AllowanceChildState, { status: 'ok' }>;

/** Save (AC1): adds the child's schedule, or changes the one they have (B-4). */
export async function saveSchedule(client: AllowanceClient, page: Page, form: ScheduleForm): Promise<SaveResult> {
  const amount = checkAmount(form.amount);
  if (!amount.ok) return amount;
  if (form.accountId === null) return { ok: false, message: ALLOWANCE_MESSAGES.accountRequired };
  if (!page.canEdit) return { ok: false, message: ALLOWANCE_MESSAGES.notAllowed };
  const values: ScheduleWrite = {
    amount: amount.value,
    frequency: form.frequency,
    day: dayFor(form.frequency, form.day),
    start_date: form.startDate,
    destination_record_id: form.accountId,
  };
  try {
    const { data, error } =
      page.schedule === null
        ? await client
            .from('allowance_schedules')
            .insert({ ...values, household_id: page.householdId, budget_id: page.budgetId, child_person_id: page.childPersonId })
            .select('id')
        : await client.from('allowance_schedules').update(values).eq('id', page.schedule.id).select('id');
    if (error) return { ok: false, message: saveMessage(error) };
    // An update the rules refuse changes no rows and reports no error.
    if (!Array.isArray(data) || data.length !== 1) return { ok: false, message: ALLOWANCE_MESSAGES.notAllowed };
    return { ok: true };
  } catch {
    return { ok: false, message: ALLOWANCE_MESSAGES.failed };
  }
}

/** Stop allowance / Start again (B-4): switches the one schedule off or on. */
export async function setActive(client: AllowanceClient, page: Page, active: boolean): Promise<SaveResult> {
  if (page.schedule === null || !page.canEdit) return { ok: false, message: ALLOWANCE_MESSAGES.notAllowed };
  try {
    const { data, error } = await client.from('allowance_schedules').update({ active }).eq('id', page.schedule.id).select('id');
    if (error) return { ok: false, message: saveMessage(error) };
    if (!Array.isArray(data) || data.length !== 1) return { ok: false, message: ALLOWANCE_MESSAGES.notAllowed };
    return { ok: true };
  } catch {
    return { ok: false, message: ALLOWANCE_MESSAGES.failed };
  }
}

/** A parent's "Mark received" (D-5): the same function as the child's "I got it". */
export async function markEntryReceived(client: AllowanceClient, entryId: string): Promise<SaveResult> {
  try {
    const { data, error } = await client.rpc('mark_allowance_received', { p_entry_id: entryId });
    if (error) return { ok: false, message: markMessage(error) };
    const status = row(data)?.status;
    return status === 'received' || status === 'already_received' ? { ok: true } : { ok: false, message: ALLOWANCE_MESSAGES.markFailed };
  } catch {
    return { ok: false, message: ALLOWANCE_MESSAGES.markFailed };
  }
}

// --- Daily limit (S7.3; DIP-S7.3 D-1) ---------------------------------------------------------

/** The section's line: the limit now, or that there is none. */
export function limitLine(limit: number | null, currency: string, locale?: string): string {
  return limit === null ? LIMIT_TEXT.none : LIMIT_TEXT.current(formatMoney(limit, currency, locale));
}

/** What the section offers: a form under 18; over that only a note, and Remove for an old limit. */
export function limitMode(page: Pick<Page, 'minor' | 'limit'>): 'form' | 'adult-old-limit' | 'adult' {
  if (page.minor) return 'form';
  return page.limit === null ? 'adult' : 'adult-old-limit';
}

/** The database's refusals in plain words (D-1). */
export function limitMessage(error: DbError): string {
  if (error.message?.includes('minor_required')) return LIMIT_TEXT.adultsOnly;
  if (error.code === '42501') return LIMIT_TEXT.notAllowed;
  return LIMIT_TEXT.failed;
}

/** Save limit (AC1): adds the child's limit, or changes the one they have. */
export async function saveLimit(client: AllowanceClient, page: Page, text: string): Promise<SaveResult> {
  const amount = checkAmount(text);
  if (!amount.ok) return amount;
  if (!page.minor) return { ok: false, message: LIMIT_TEXT.adultsOnly };
  try {
    const { data, error } =
      page.limit === null
        ? await client
            .from('daily_limits')
            .insert({ household_id: page.householdId, child_person_id: page.childPersonId, amount: amount.value })
            .select('child_person_id')
        : await client.from('daily_limits').update({ amount: amount.value }).eq('child_person_id', page.childPersonId).select('child_person_id');
    if (error) return { ok: false, message: limitMessage(error) };
    // An update or insert the rules refuse may change no rows and report no error.
    if (!Array.isArray(data) || data.length !== 1) return { ok: false, message: LIMIT_TEXT.notAllowed };
    return { ok: true };
  } catch {
    return { ok: false, message: LIMIT_TEXT.failed };
  }
}

/** Remove limit: deletes the child's limit (also an old one kept after they turned 18). */
export async function removeLimit(client: AllowanceClient, page: Page): Promise<SaveResult> {
  if (page.limit === null) return { ok: false, message: LIMIT_TEXT.notAllowed };
  try {
    const { data, error } = await client.from('daily_limits').delete().eq('child_person_id', page.childPersonId).select('child_person_id');
    if (error) return { ok: false, message: limitMessage(error) };
    if (!Array.isArray(data) || data.length !== 1) return { ok: false, message: LIMIT_TEXT.notAllowed };
    return { ok: true };
  } catch {
    return { ok: false, message: LIMIT_TEXT.failed };
  }
}
