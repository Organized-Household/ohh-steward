// In-app notices and the badge count (S5.6; DIP-S5.6 D-1 to D-5). Every decision the Home cards and
// the menu badge make is here, so it can be tested without a phone. The database is the real gate:
// RLS returns only the caller's own notices and lets them change only read_at (S2.4), so nothing
// here filters by person.

/** The notice kinds the phone knows how to word; any other kind is still counted and can be cleared. */
export type NoticeView =
  | { id: string; kind: 'visibility_changed'; createdAt: string; changedBy: string | null; turnedOn: boolean }
  | { id: string; kind: 'child_deleted_account'; createdAt: string; name: string }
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
  failed: 'Couldn’t save. Check your connection and try again.',
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

/** A notice's card words. `names` maps person ids to display names the caller can read. */
export function noticeWords(
  notice: NoticeView,
  names: ReadonlyMap<string, string>,
  timeZone: string | null,
): { title: string; body: string } {
  if (notice.kind === 'other') return { title: NOTICE_TEXT.otherTitle, body: NOTICE_TEXT.otherBody };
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
}

export interface LoadedNotices {
  notices: NoticeView[];
  names: Map<string, string>;
  timeZone: string | null;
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
    ...new Set(notices.flatMap((n) => (n.kind === 'visibility_changed' && n.changedBy ? [n.changedBy] : []))),
  ];
  const [names, timeZone] = await Promise.all([loadNames(client, ids), loadZone(client)]);
  return { notices, names, timeZone };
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
