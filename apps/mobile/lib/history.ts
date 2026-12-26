// History (S11.2 / STEW-118; DIP-STEW-118; pattern: Goal history). A parent reads the household's
// history rows (S2.6 audit_events), newest first, in plain words. The database decides which rows a
// reader sees (parents only, budget rows only for budgets they can view) and refuses every change to
// a row; this file only reads and words them. It makes no write of any kind (AC3, D-5).
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadBudgets, type Budget } from './accounts';
import { loadTimeZone, type HomeClient } from './home';

export const HISTORY_PATH = '/history';

/** Rows read at a time; "Show older" reads the next page (D-6, B-1 a). */
export const HISTORY_PAGE = 50;

export const HISTORY_TEXT = {
  title: 'History',
  intro: 'Who changed what in your household. Nothing here can be changed or deleted.',
  none: 'Nothing has been recorded yet.',
  parentsOnly: 'Only parents can see history.',
  showOlder: 'Show older',
  loadingOlder: 'Loading…',
  loadFailed: "Couldn't load history. Check your connection and try again.",
  olderFailed: "Couldn't load older rows. Check your connection and try again.",
  you: 'You',
  nobody: 'No one signed in',
  someoneGone: 'Someone no longer in the household',
  aChildBudget: "a child's budget",
  someone: 'someone',
} as const;

// --- Reading ----------------------------------------------------------------------------------

interface DbError {
  code?: string;
  message?: string;
}

type Result = { data: unknown; error: DbError | null };

export interface HistoryQuery extends PromiseLike<Result> {
  order(column: string, options: { ascending: boolean }): HistoryQuery;
  range(from: number, to: number): HistoryQuery;
}

/** The reads this file makes; the Supabase client provides them. Nothing here writes. */
export interface HistoryClient {
  rpc(fn: 'my_person' | 'my_budgets'): PromiseLike<Result>;
  from(table: string): { select(columns: string): HistoryQuery };
}

export function asHistoryClient(client: SupabaseClient): HistoryClient {
  return client as unknown as HistoryClient;
}

const EVENT_COLUMNS = 'id, kind, table_name, row_id, budget_id, actor_person_id, before, after, created_at';
const PERSON_COLUMNS = 'id, display_name';

/** One history row as read back. */
export interface HistoryEvent {
  id: string;
  kind: string;
  tableName: string;
  rowId: string;
  budgetId: string | null;
  actorId: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  createdAt: string;
}

/** One card on the page (D-3). */
export interface HistoryLine {
  id: string;
  what: string;
  who: string;
  when: string;
}

export interface HistoryNames {
  meId: string;
  people: ReadonlyMap<string, string>;
  budgets: ReadonlyMap<string, string>;
}

export type HistoryState =
  | { status: 'not-parent' }
  | { status: 'error' }
  | { status: 'ok'; lines: HistoryLine[]; more: boolean; names: HistoryNames; timeZone: string | null };

const str = (v: unknown): v is string => typeof v === 'string' && v !== '';
const obj = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

export function toEvent(value: unknown): HistoryEvent | null {
  const r = obj(value);
  if (!r || !str(r.id) || !str(r.kind) || !str(r.table_name) || !str(r.row_id) || !str(r.created_at)) return null;
  return {
    id: r.id,
    kind: r.kind,
    tableName: r.table_name,
    rowId: r.row_id,
    budgetId: str(r.budget_id) ? r.budget_id : null,
    actorId: str(r.actor_person_id) ? r.actor_person_id : null,
    before: obj(r.before),
    after: obj(r.after),
    createdAt: r.created_at,
  };
}

function readRows<T>(answer: Result, read: (v: unknown) => T | null): T[] | null {
  if (answer.error || !Array.isArray(answer.data)) return null;
  const out: T[] = [];
  for (const v of answer.data) {
    const item = read(v);
    if (item === null) return null;
    out.push(item);
  }
  return out;
}

/** Newest first; the same time breaks by id so pages never swap rows (D-3). */
export function newestFirst(events: readonly HistoryEvent[]): HistoryEvent[] {
  return [...events].sort((a, b) => {
    const at = Date.parse(b.createdAt) - Date.parse(a.createdAt);
    if (at !== 0) return at;
    return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
  });
}

async function readPage(client: HistoryClient, offset: number): Promise<HistoryEvent[] | null> {
  const answer = await client
    .from('audit_events')
    .select(EVENT_COLUMNS)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(offset, offset + HISTORY_PAGE);
  const rows = readRows(answer, toEvent);
  return rows ? newestFirst(rows) : null;
}

/** The first page. A child or other adult gets 'not-parent' and no history rows are read (AC2, D-2). */
export async function loadHistory(client: HistoryClient, locale?: string): Promise<HistoryState> {
  try {
    const meAnswer = await client.rpc('my_person');
    const rows = !meAnswer.error && Array.isArray(meAnswer.data) && meAnswer.data.length === 1 ? meAnswer.data : null;
    const me = rows ? obj(rows[0]) : null;
    if (!me || !str(me.person_id) || typeof me.role !== 'string') return { status: 'error' };
    if (me.role !== 'parent') return { status: 'not-parent' };
    const meId = me.person_id;

    const [events, peopleAnswer, budgets, timeZone] = await Promise.all([
      readPage(client, 0),
      client.from('people').select(PERSON_COLUMNS),
      loadBudgets(client),
      loadTimeZone(client as unknown as HomeClient),
    ]);
    const people = readRows(peopleAnswer, (v) => {
      const r = obj(v);
      return r && str(r.id) && typeof r.display_name === 'string' ? ([r.id, r.display_name.trim()] as const) : null;
    });
    if (!events || !people || !budgets) return { status: 'error' };
    const names: HistoryNames = { meId, people: new Map(people), budgets: budgetNames(budgets) };
    const page = events.slice(0, HISTORY_PAGE);
    return {
      status: 'ok',
      lines: page.map((e) => historyLine(e, names, timeZone, locale)),
      more: events.length > HISTORY_PAGE,
      names,
      timeZone,
    };
  } catch {
    return { status: 'error' };
  }
}

/** The next page after `shown` rows; rows already shown are left out. Null when it can't be read. */
export async function loadOlder(
  client: HistoryClient,
  shown: readonly HistoryLine[],
  names: HistoryNames,
  timeZone: string | null,
  locale?: string,
): Promise<{ lines: HistoryLine[]; more: boolean } | null> {
  try {
    const events = await readPage(client, shown.length);
    if (!events) return null;
    const seen = new Set(shown.map((l) => l.id));
    const page = events.slice(0, HISTORY_PAGE).filter((e) => !seen.has(e.id));
    return {
      lines: [...shown, ...page.map((e) => historyLine(e, names, timeZone, locale))],
      more: events.length > HISTORY_PAGE,
    };
  } catch {
    return null;
  }
}

function budgetNames(budgets: readonly Budget[]): Map<string, string> {
  return new Map(budgets.map((b) => [b.id, b.name] as const));
}

// --- Words ------------------------------------------------------------------------------------

const ROLE_WORDS: Readonly<Record<string, string>> = { parent: 'Parent', other_adult: 'Other adult', child: 'Child' };

/** What a budget edit changed, by table (D-4). */
export const EDIT_THINGS: Readonly<Record<string, string>> = {
  transactions: 'an entry',
  transaction_splits: 'a split',
  balance_records: 'an account',
  budget_lines: 'a budget line',
  allowance_schedules: 'the allowance',
};

function personName(id: unknown, names: HistoryNames): string {
  if (!str(id)) return HISTORY_TEXT.someone;
  return names.people.get(id) || HISTORY_TEXT.someone;
}

const role = (v: unknown): string => (str(v) ? (ROLE_WORDS[v] ?? v) : '?');

/** The "what" line for one row, in plain words; raw values are never shown (D-3, D-4, B-2 a). */
export function whatHappened(e: HistoryEvent, names: HistoryNames): string {
  const subject = personName(e.rowId, names);
  switch (e.kind) {
    case 'visibility_changed':
      return 'Changed what parents can see';
    case 'owner_changed':
      return `Changed the account owner to ${personName(e.after?.owner_person_id, names)}`;
    case 'role_changed':
      return `Changed ${subject}'s role from ${role(e.before?.role)} to ${role(e.after?.role)}`;
    case 'person_status_changed':
      return e.after?.deleted_at ? `Removed ${subject}` : `Changed ${subject}'s status`;
    case 'child_budget_edit': {
      const verb = e.before === null ? 'Added' : e.after === null ? 'Removed' : 'Changed';
      const thing = EDIT_THINGS[e.tableName] ?? 'something';
      const budget = (e.budgetId && names.budgets.get(e.budgetId)) || HISTORY_TEXT.aChildBudget;
      return `${verb} ${thing} in ${budget}`;
    }
    case 'request_decided':
      return e.after?.status === 'declined' ? 'Declined a request to buy' : 'Approved a request to buy';
    case 'pin_reset':
      return `Reset ${subject}'s PIN`;
    case 'password_set':
      // DIP-STEW-164 D-8: a change from Preferences says so; the first password stays "set".
      if (e.after?.pin === 'changed') return `${subject} changed their PIN`;
      if (e.after?.password === 'changed') return `${subject} changed their password`;
      return `${subject} set their password`;
    case 'password_reset':
      return `Reset ${subject}'s password`;
    case 'name_changed':
      return `Changed ${subject}'s name`;
    case 'birth_month_changed':
      // STEW-174 D-6: History keeps no month, only that it changed.
      return `Changed ${subject}'s birth month`;
    case 'budget_reset':
    case 'budget_reset_undone': {
      // STEW-200 D-2, D-3: one event for the whole reset, naming whose budget.
      const budget = (e.budgetId && names.budgets.get(e.budgetId)) || HISTORY_TEXT.aChildBudget;
      return e.kind === 'budget_reset' ? `Reset ${budget}` : `Undid the reset of ${budget}`;
    }
    case 'two_step_removed':
      return `Turned off two-step sign-in for ${subject}`;
    default:
      return 'Made a change';
  }
}

/** Who made the change (D-3). */
export function whoDidIt(actorId: string | null, names: HistoryNames): string {
  if (actorId === null) return HISTORY_TEXT.nobody;
  if (actorId === names.meId) return HISTORY_TEXT.you;
  return names.people.get(actorId) || HISTORY_TEXT.someoneGone;
}

/** "Dec 14, 3:05 PM" in the household's time zone (the phone's when unknown). */
export function whenItHappened(createdAt: string, timeZone: string | null, locale?: string): string {
  const at = new Date(createdAt);
  const options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
  try {
    return new Intl.DateTimeFormat(locale, timeZone ? { ...options, timeZone } : options).format(at);
  } catch {
    return new Intl.DateTimeFormat(locale, options).format(at);
  }
}

export function historyLine(e: HistoryEvent, names: HistoryNames, timeZone: string | null, locale?: string): HistoryLine {
  return { id: e.id, what: whatHappened(e, names), who: whoDidIt(e.actorId, names), when: whenItHappened(e.createdAt, timeZone, locale) };
}
