// In-app notices and the badge count (S5.6; DIP-S5.6 D-1 to D-5). Every decision the Home cards and
// the menu badge make is here, so it can be tested without a phone. The database is the real gate:
// RLS returns only the caller's own notices and lets them change only read_at (S2.4), so nothing
// here filters by person.
import { loadBudgets } from './accounts';
import { familyCurrency, formatMoney } from './money';

/** The notice kinds the phone knows how to word; any other kind is still counted and can be cleared. */
export type NoticeView =
  | { id: string; kind: 'visibility_changed'; createdAt: string; changedBy: string | null; turnedOn: boolean }
  | { id: string; kind: 'child_deleted_account'; createdAt: string; name: string }
  | {
      id: string;
      kind: 'over_daily_limit';
      createdAt: string;
      transactionId: string;
      budgetId: string;
      childPersonId: string;
      amount: number;
      occurredOn: string;
    }
  | { id: string; kind: 'two_step_removed'; createdAt: string; removedBy: string | null; removedByName: string | null }
  | {
      id: string;
      kind: 'goal_deleted';
      createdAt: string;
      goalName: string;
      budgetId: string | null;
      deletedBy: string | null;
      deletedByName: string | null;
      balance: number;
      moves: { name: string; amount: number }[];
    }
  | { id: string; kind: 'budget_reset'; createdAt: string; by: string | null; byName: string | null; entries: number }
  | { id: string; kind: 'budget_reset_undone'; createdAt: string; by: string | null; byName: string | null; entries: number }
  | { id: string; kind: 'other'; createdAt: string };

export const NOTICE_TEXT = {
  heading: 'New for you',
  gotIt: 'Got it',
  owner: 'The account owner',
  otherTitle: 'New notice',
  otherBody: 'You have a new notice.',
  visibilityTitle: (on: boolean) => (on ? 'Parent visibility turned on' : 'Parent visibility turned off'),
  // Reviewer wording (DIP-S5.6 D-4): "Joseph turned on parent visibility on Dec 13."
  visibilityBody: (who: string, on: boolean, date: string) =>
    on
      ? `${who} turned on parent visibility on ${date}. Parents can see each other’s personal budgets again.`
      : `${who} turned off parent visibility on ${date}. Parents no longer see each other’s personal budgets.`,
  // DIP-S3.4 D-4: "Kit deleted their account" (the payload holds only the name).
  childDeletedTitle: (name: string) => `${name} deleted their account`,
  childDeletedBody: (name: string, date: string) => `${name} deleted their account and their budget on ${date}.`,
  // DIP-S7.3 B-2 (a): a child's entry went over their daily limit and was saved as not approved.
  child: 'Your child',
  overLimitTitle: (name: string) => `${name} went over their daily limit`,
  overLimitBody: (amount: string, day: string) => `${amount} on ${day}. Saved as not approved.`,
  seeSpending: 'See spending',
  // DIP-S3.6 B-2 (a), build note 2: who turned it off, and when.
  someone: 'A parent',
  twoStepRemovedTitle: 'Two-step sign-in turned off',
  twoStepRemovedBody: (who: string, date: string) =>
    `${who} turned off two-step sign-in for you on ${date}. Your password alone signs you in now. You can turn it on again in Preferences.`,
  // STEW-199 (reviewer's condition 2): a parent deleted the child's goal; who, which goal, where the money went.
  // STEW-200 D-2, D-3: a parent reset, or undid the reset of, a child's budget.
  budgetResetTitle: 'Your budget was reset',
  budgetResetBody: (who: string, date: string, entries: number) =>
    `${who} reset your budget on ${date}. ${entries === 1 ? 'Your 1 entry was' : `Your ${entries} entries were`} archived and every balance is now 0. Your accounts, goals and allowance are still there.`,
  budgetResetUndoneTitle: 'Your budget reset was undone',
  budgetResetUndoneBody: (who: string, date: string) => `${who} undid the reset of your budget on ${date}. Your entries and balances are back.`,
  goalDeletedTitle: (goal: string) => `${goal} was deleted`,
  goalDeletedBody: (who: string, goal: string, date: string, moves: string) =>
    moves ? `${who} deleted your goal ${goal} on ${date}. Its money moved to ${moves}.` : `${who} deleted your goal ${goal} on ${date}. It had no money in it.`,
  failed: 'Couldn’t save. Check your connection and try again.',
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const isId = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

function toNotice(value: unknown): NoticeView | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== 'string' || !UUID.test(row.id)) return null;
  if (typeof row.created_at !== 'string' || Number.isNaN(Date.parse(row.created_at))) return null;
  const payload = (typeof row.payload === 'object' && row.payload !== null ? row.payload : {}) as Record<string, unknown>;
  if (row.kind === 'visibility_changed' && typeof payload.new === 'boolean') {
    const actor = typeof payload.changed_by === 'string' && UUID.test(payload.changed_by) ? payload.changed_by : null;
    return { id: row.id, kind: 'visibility_changed', createdAt: row.created_at, changedBy: actor, turnedOn: payload.new };
  }
  if (row.kind === 'child_deleted_account' && typeof payload.name === 'string' && payload.name.trim() !== '') {
    return { id: row.id, kind: 'child_deleted_account', createdAt: row.created_at, name: payload.name.trim() };
  }
  if (
    row.kind === 'over_daily_limit' &&
    isId(payload.transaction_id) &&
    isId(payload.budget_id) &&
    isId(payload.child_person_id) &&
    typeof payload.amount === 'number' &&
    Number.isFinite(payload.amount) &&
    typeof payload.occurred_on === 'string' &&
    DAY.test(payload.occurred_on)
  ) {
    return {
      id: row.id,
      kind: 'over_daily_limit',
      createdAt: row.created_at,
      transactionId: payload.transaction_id,
      budgetId: payload.budget_id,
      childPersonId: payload.child_person_id,
      amount: payload.amount,
      occurredOn: payload.occurred_on,
    };
  }
  if (row.kind === 'two_step_removed') {
    const name = typeof payload.removed_by_name === 'string' && payload.removed_by_name.trim() !== '' ? payload.removed_by_name.trim() : null;
    return { id: row.id, kind: 'two_step_removed', createdAt: row.created_at, removedBy: isId(payload.removed_by) ? payload.removed_by : null, removedByName: name };
  }
  if (row.kind === 'goal_deleted' && typeof payload.goal_name === 'string' && payload.goal_name.trim() !== '') {
    const moves: { name: string; amount: number }[] = [];
    for (const m of Array.isArray(payload.moves) ? (payload.moves as unknown[]) : []) {
      const move = typeof m === 'object' && m !== null ? (m as Record<string, unknown>) : {};
      const amount = typeof move.amount === 'number' ? move.amount : Number(move.amount);
      if (typeof move.name === 'string' && Number.isFinite(amount)) moves.push({ name: move.name, amount });
    }
    const byName = typeof payload.deleted_by_name === 'string' && payload.deleted_by_name.trim() !== '' ? payload.deleted_by_name.trim() : null;
    const balance = typeof payload.balance === 'number' ? payload.balance : Number(payload.balance);
    return {
      id: row.id,
      kind: 'goal_deleted',
      createdAt: row.created_at,
      goalName: payload.goal_name.trim(),
      budgetId: isId(payload.budget_id) ? payload.budget_id : null,
      deletedBy: isId(payload.deleted_by) ? payload.deleted_by : null,
      deletedByName: byName,
      balance: Number.isFinite(balance) ? balance : 0,
      moves,
    };
  }
  if (row.kind === 'budget_reset' || row.kind === 'budget_reset_undone') {
    const byName = typeof payload.by_name === 'string' && payload.by_name.trim() !== '' ? payload.by_name.trim() : null;
    const entries = typeof payload.entries === 'number' ? payload.entries : Number(payload.entries);
    const base = {
      id: row.id,
      createdAt: row.created_at,
      by: isId(payload.by) ? payload.by : null,
      byName,
      entries: Number.isInteger(entries) && entries >= 0 ? entries : 0,
    };
    return row.kind === 'budget_reset' ? { ...base, kind: 'budget_reset' } : { ...base, kind: 'budget_reset_undone' };
  }
  return { id: row.id, kind: 'other', createdAt: row.created_at };
}

/** Unread notices from the database's rows, newest first; rows that can't be read are left out. */
export function noticesFrom(rows: unknown): NoticeView[] {
  if (!Array.isArray(rows)) return [];
  const out: NoticeView[] = [];
  for (const row of rows) {
    const notice = toNotice(row);
    if (notice) out.push(notice);
  }
  return out.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** The badge's number: unread notices, plus pending purchase requests once S7.5 adds them. */
export function badgeCount({ notices, requests = 0 }: { notices: number; requests?: number }): number {
  const total = Math.max(0, Math.floor(notices)) + Math.max(0, Math.floor(requests));
  return Number.isFinite(total) ? total : 0;
}

/** "Dec 13" in the household's time zone (the phone's own when unknown). */
export function noticeDate(createdAt: string, timeZone: string | null, locale = 'en-CA'): string {
  const at = new Date(createdAt);
  const options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
  try {
    return new Intl.DateTimeFormat(locale, timeZone ? { ...options, timeZone } : options).format(at);
  } catch {
    return new Intl.DateTimeFormat(locale, options).format(at);
  }
}

/** "Dec 13" for a calendar day (an entry's date); the day itself, not a moment, so no time zone. */
export function dayLabel(day: string, locale = 'en-CA'): string {
  const at = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))));
  return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(at);
}

/**
 * A notice's card words. `names` maps person ids to display names the caller can read; `currencies`
 * maps the budgets the caller can view to their currency (an over-limit notice's amount).
 */
export function noticeWords(
  notice: NoticeView,
  names: ReadonlyMap<string, string>,
  timeZone: string | null,
  currencies: ReadonlyMap<string, string> = new Map(),
): { title: string; body: string } {
  if (notice.kind === 'other') return { title: NOTICE_TEXT.otherTitle, body: NOTICE_TEXT.otherBody };
  if (notice.kind === 'over_daily_limit') {
    const name = names.get(notice.childPersonId)?.trim() || NOTICE_TEXT.child;
    const currency = currencies.get(notice.budgetId) ?? familyCurrency(currencies.values());
    return {
      title: NOTICE_TEXT.overLimitTitle(name),
      body: NOTICE_TEXT.overLimitBody(formatMoney(notice.amount, currency, 'en-CA'), dayLabel(notice.occurredOn)),
    };
  }
  if (notice.kind === 'two_step_removed') {
    const who = (notice.removedBy ? names.get(notice.removedBy)?.trim() : undefined) || notice.removedByName || NOTICE_TEXT.someone;
    return { title: NOTICE_TEXT.twoStepRemovedTitle, body: NOTICE_TEXT.twoStepRemovedBody(who, noticeDate(notice.createdAt, timeZone)) };
  }
  if (notice.kind === 'goal_deleted') {
    const who = (notice.deletedBy ? names.get(notice.deletedBy)?.trim() : undefined) || notice.deletedByName || NOTICE_TEXT.someone;
    const currency = (notice.budgetId ? currencies.get(notice.budgetId) : undefined) ?? familyCurrency(currencies.values());
    const parts = notice.moves.map((m) => `${m.name} (${formatMoney(m.amount, currency, 'en-CA')})`);
    const moves = parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
    return {
      title: NOTICE_TEXT.goalDeletedTitle(notice.goalName),
      body: NOTICE_TEXT.goalDeletedBody(who, notice.goalName, noticeDate(notice.createdAt, timeZone), moves),
    };
  }
  if (notice.kind === 'budget_reset' || notice.kind === 'budget_reset_undone') {
    const who = (notice.by ? names.get(notice.by)?.trim() : undefined) || notice.byName || NOTICE_TEXT.someone;
    const date = noticeDate(notice.createdAt, timeZone);
    return notice.kind === 'budget_reset'
      ? { title: NOTICE_TEXT.budgetResetTitle, body: NOTICE_TEXT.budgetResetBody(who, date, notice.entries) }
      : { title: NOTICE_TEXT.budgetResetUndoneTitle, body: NOTICE_TEXT.budgetResetUndoneBody(who, date) };
  }
  if (notice.kind === 'child_deleted_account') {
    return {
      title: NOTICE_TEXT.childDeletedTitle(notice.name),
      body: NOTICE_TEXT.childDeletedBody(notice.name, noticeDate(notice.createdAt, timeZone)),
    };
  }
  const name = notice.changedBy ? names.get(notice.changedBy)?.trim() : undefined;
  const who = name ? name : NOTICE_TEXT.owner;
  return {
    title: NOTICE_TEXT.visibilityTitle(notice.turnedOn),
    body: NOTICE_TEXT.visibilityBody(who, notice.turnedOn, noticeDate(notice.createdAt, timeZone)),
  };
}

type Result = { data: unknown; error: { code?: string; message?: string } | null };

/** The reads and the one write this file makes; the Supabase client provides them. */
export interface NoticesClient {
  from(table: 'notices'): {
    select(columns: 'id, kind, payload, created_at'): {
      is(column: 'read_at', value: null): PromiseLike<Result>;
    };
    update(values: { read_at: string }): {
      eq(column: 'id', value: string): {
        is(column: 'read_at', value: null): { select(columns: 'id'): PromiseLike<Result> };
      };
    };
  };
  from(table: 'people'): {
    select(columns: 'id, display_name'): { in(column: 'id', values: string[]): PromiseLike<Result> };
  };
  from(table: 'households'): { select(columns: 'time_zone'): PromiseLike<Result> };
  /** Only read when an over-limit notice is shown: which budgets "See spending" may open. */
  rpc(fn: 'my_budgets'): PromiseLike<Result>;
}

export interface LoadedNotices {
  notices: NoticeView[];
  names: Map<string, string>;
  timeZone: string | null;
  /**
   * Budgets the caller can view, with their currency: read only when an over-limit notice is
   * shown. "See spending" shows only for a budget in here (a child removed, or 18 or over with
   * parent view off, has nothing to open).
   */
  viewable?: Map<string, string>;
}

/** Where "See spending" goes for this notice, or null when there's nothing the caller can open. */
export function seeSpendingBudget(notice: NoticeView, viewable: ReadonlyMap<string, string> | undefined): string | null {
  if (notice.kind !== 'over_daily_limit' || !viewable) return null;
  return viewable.has(notice.budgetId) ? notice.budgetId : null;
}

async function loadViewable(client: NoticesClient): Promise<Map<string, string>> {
  const viewable = new Map<string, string>();
  try {
    const budgets = await loadBudgets(client);
    for (const b of budgets ?? []) if (b.archivedAt === null) viewable.set(b.id, b.currency);
  } catch {
    // The card still shows, without "See spending".
  }
  return viewable;
}

async function loadNames(client: NoticesClient, ids: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (ids.length === 0) return names;
  try {
    const { data, error } = await client.from('people').select('id, display_name').in('id', ids);
    if (error || !Array.isArray(data)) return names;
    for (const row of data as Record<string, unknown>[]) {
      if (row && typeof row.id === 'string' && typeof row.display_name === 'string' && row.display_name.trim() !== '') {
        names.set(row.id, row.display_name.trim());
      }
    }
  } catch {
    // Names are a nicety: the card says "The account owner" without them.
  }
  return names;
}

async function loadZone(client: NoticesClient): Promise<string | null> {
  try {
    const { data, error } = await client.from('households').select('time_zone');
    if (error || !Array.isArray(data) || data.length !== 1) return null;
    const zone = (data[0] as Record<string, unknown> | null)?.time_zone;
    return typeof zone === 'string' && zone !== '' ? zone : null;
  } catch {
    return null;
  }
}

/** The caller's unread notices with what the cards need; null when they can't be read (D-2). */
export async function loadNotices(client: NoticesClient): Promise<LoadedNotices | null> {
  let rows: unknown;
  try {
    const { data, error } = await client.from('notices').select('id, kind, payload, created_at').is('read_at', null);
    if (error) return null;
    rows = data;
  } catch {
    return null;
  }
  const notices = noticesFrom(rows);
  if (notices.length === 0) return { notices, names: new Map(), timeZone: null };
  const ids = [
    ...new Set(
      notices.flatMap((n) =>
        n.kind === 'visibility_changed' && n.changedBy ? [n.changedBy] : n.kind === 'over_daily_limit' ? [n.childPersonId] : [],
      ),
    ),
  ];
  const overLimit = notices.some((n) => n.kind === 'over_daily_limit');
  const [names, timeZone, viewable] = await Promise.all([
    loadNames(client, ids),
    loadZone(client),
    overLimit ? loadViewable(client) : Promise.resolve(undefined),
  ]);
  return viewable ? { notices, names, timeZone, viewable } : { notices, names, timeZone };
}

/** "Got it": marks one notice read. Fails when no row changed (already read elsewhere is fine). */
export async function markNoticeRead(
  client: NoticesClient,
  id: string,
  now: Date = new Date(),
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const { data, error } = await client
      .from('notices')
      .update({ read_at: now.toISOString() })
      .eq('id', id)
      .is('read_at', null)
      .select('id');
    if (error || !Array.isArray(data)) return { ok: false, message: NOTICE_TEXT.failed };
    return { ok: true };
  } catch {
    return { ok: false, message: NOTICE_TEXT.failed };
  }
}

/** Home's list after "Got it" worked: that card leaves straight away, before the list is read again. */
export function withoutNotice(loaded: LoadedNotices | null, id: string): LoadedNotices | null {
  return loaded ? { ...loaded, notices: loaded.notices.filter((n) => n.id !== id) } : loaded;
}
