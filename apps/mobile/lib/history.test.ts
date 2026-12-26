// STEW-118 / S11.2 History viewer (DIP-STEW-118). TC-11.2-1 (newest first), TC-11.2-2 (refused for
// a child or other adult), AC3 (read-only), and the plain words for each kind (D-4).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  HISTORY_PAGE,
  HISTORY_PATH,
  HISTORY_TEXT,
  loadHistory,
  loadOlder,
  newestFirst,
  toEvent,
  whatHappened,
  whenItHappened,
  whoDidIt,
  type HistoryClient,
  type HistoryEvent,
  type HistoryNames,
} from './history';
import { MENU_GROUPS, menuFor } from './menu';

const ME = 'p-me';
const names: HistoryNames = {
  meId: ME,
  people: new Map([
    [ME, 'Rana'],
    ['p-kid', 'Lina'],
    ['p-dad', 'Sami'],
  ]),
  budgets: new Map([['b-kid', "Lina's budget"]]),
};

function ev(over: Partial<HistoryEvent> = {}): HistoryEvent {
  return {
    id: 'e1',
    kind: 'visibility_changed',
    tableName: 'households',
    rowId: 'h1',
    budgetId: null,
    actorId: ME,
    before: { a: 1 },
    after: { a: 2 },
    createdAt: '2026-12-14T20:05:00Z',
    ...over,
  };
}

function rawEvent(i: number, minutesAgo: number) {
  return {
    id: `e${String(i).padStart(3, '0')}`,
    kind: 'role_changed',
    table_name: 'people',
    row_id: 'p-kid',
    budget_id: null,
    actor_person_id: 'p-dad',
    before: { role: 'child' },
    after: { role: 'parent' },
    created_at: new Date(Date.UTC(2026, 11, 14, 20, 0) - minutesAgo * 60000).toISOString(),
  };
}

interface Calls {
  tables: string[];
  ranges: [number, number][];
  rpcs: string[];
}

function fakeClient(opts: { role?: string; events?: unknown[]; fail?: boolean } = {}): { client: HistoryClient; calls: Calls } {
  const calls: Calls = { tables: [], ranges: [], rpcs: [] };
  const events = opts.events ?? [];
  const client = {
    rpc(fn: string) {
      calls.rpcs.push(fn);
      if (fn === 'my_person') return Promise.resolve({ data: [{ person_id: ME, display_name: 'Rana', role: opts.role ?? 'parent' }], error: null });
      return Promise.resolve({ data: [], error: null }); // my_budgets; budget names are tested in "plain words"
    },
    from(table: string) {
      calls.tables.push(table);
      return {
        select() {
          let from = 0;
          let to = 1000;
          const q = {
            order: () => q,
            range: (a: number, b: number) => {
              from = a;
              to = b;
              calls.ranges.push([a, b]);
              return q;
            },
            then(resolve: (r: unknown) => unknown) {
              if (opts.fail) return Promise.resolve({ data: null, error: { message: 'x' } }).then(resolve);
              if (table === 'audit_events') return Promise.resolve({ data: events.slice(from, to + 1), error: null }).then(resolve);
              if (table === 'people') return Promise.resolve({ data: [{ id: ME, display_name: 'Rana' }, { id: 'p-kid', display_name: 'Lina' }, { id: 'p-dad', display_name: 'Sami' }], error: null }).then(resolve);
              if (table === 'households') return Promise.resolve({ data: [{ time_zone: 'America/Toronto' }], error: null }).then(resolve);
              return Promise.resolve({ data: [], error: null }).then(resolve);
            },
          };
          return q;
        },
      };
    },
  };
  return { client: client as unknown as HistoryClient, calls };
}

describe('History page (AC1, AC2)', () => {
  it('opens from the Menu for parents only (D-1)', () => {
    const row = MENU_GROUPS.flatMap((g) => g.rows).find((r) => r.label === 'History');
    expect(row?.href).toBe(HISTORY_PATH);
    expect(row?.roles).toEqual(['parent']);
    const labels = (role: 'parent' | 'child' | 'other_adult') =>
      menuFor({ role, isOwner: false } as never).flatMap((g) => g.rows.map((r) => r.label));
    expect(labels('parent')).toContain('History');
    expect(labels('child')).not.toContain('History');
    expect(labels('other_adult')).not.toContain('History');
  });

  it('shows rows newest first (TC-11.2-1)', async () => {
    const { client } = fakeClient({ events: [rawEvent(1, 30), rawEvent(2, 5), rawEvent(3, 60)] });
    const page = await loadHistory(client, 'en-CA');
    expect(page.status).toBe('ok');
    if (page.status !== 'ok') return;
    expect(page.lines.map((l) => l.id)).toEqual(['e002', 'e001', 'e003']);
    expect(page.lines[0]).toMatchObject({ what: "Changed Lina's role from Child to Parent", who: 'Sami' });
    expect(page.more).toBe(false);
  });

  it('breaks a tie in time by id, so pages never swap rows', () => {
    const a = ev({ id: 'a', createdAt: '2026-12-14T20:00:00Z' });
    const b = ev({ id: 'b', createdAt: '2026-12-14T20:00:00Z' });
    expect(newestFirst([a, b]).map((e) => e.id)).toEqual(['b', 'a']);
  });

  for (const role of ['child', 'other_adult']) {
    it(`refuses a ${role} and reads no history rows (TC-11.2-2)`, async () => {
      const { client, calls } = fakeClient({ role, events: [rawEvent(1, 1)] });
      expect(await loadHistory(client)).toEqual({ status: 'not-parent' });
      expect(calls.tables).not.toContain('audit_events');
      expect(HISTORY_TEXT.parentsOnly).toBe('Only parents can see history.');
    });
  }

  it('says when a read fails', async () => {
    const { client } = fakeClient({ fail: true });
    expect(await loadHistory(client)).toEqual({ status: 'error' });
  });

  it('reads 50 at a time and shows older rows on request (D-6)', async () => {
    const events = Array.from({ length: 120 }, (_, i) => rawEvent(i, i));
    const { client, calls } = fakeClient({ events });
    const page = await loadHistory(client);
    if (page.status !== 'ok') throw new Error('not ok');
    expect(HISTORY_PAGE).toBe(50);
    expect(page.lines).toHaveLength(50);
    expect(page.more).toBe(true);
    expect(calls.ranges[0]).toEqual([0, 50]);
    const second = await loadOlder(client, page.lines, page.names, page.timeZone);
    expect(second?.lines).toHaveLength(100);
    expect(second?.more).toBe(true);
    expect(new Set(second?.lines.map((l) => l.id)).size).toBe(100);
    const third = await loadOlder(client, second!.lines, page.names, page.timeZone);
    expect(third?.lines).toHaveLength(120);
    expect(third?.more).toBe(false);
  });

  it('shows an empty page when nothing is recorded', async () => {
    const { client } = fakeClient({ events: [] });
    const page = await loadHistory(client);
    expect(page.status === 'ok' && page.lines).toEqual([]);
    expect(HISTORY_TEXT.none).toBe('Nothing has been recorded yet.');
  });

  it('rejects a row it cannot read rather than showing it half', () => {
    expect(toEvent({ id: 'x' })).toBeNull();
    expect(toEvent(rawEvent(1, 1))).toMatchObject({ kind: 'role_changed', actorId: 'p-dad', rowId: 'p-kid' });
  });
});

describe('plain words (D-4)', () => {
  const cases: [Partial<HistoryEvent>, string][] = [
    [{ kind: 'visibility_changed' }, 'Changed what parents can see'],
    [{ kind: 'owner_changed', after: { owner_person_id: 'p-dad' } }, 'Changed the account owner to Sami'],
    [{ kind: 'role_changed', rowId: 'p-kid', before: { role: 'child' }, after: { role: 'other_adult' } }, "Changed Lina's role from Child to Other adult"],
    [{ kind: 'person_status_changed', rowId: 'p-kid', after: { status: 'active', deleted_at: '2026-12-14' } }, 'Removed Lina'],
    [{ kind: 'person_status_changed', rowId: 'p-kid', after: { status: 'invited', deleted_at: null } }, "Changed Lina's status"],
    [{ kind: 'child_budget_edit', tableName: 'transactions', budgetId: 'b-kid', before: null, after: { amount: 5 } }, "Added an entry in Lina's budget"],
    [{ kind: 'child_budget_edit', tableName: 'budget_lines', budgetId: 'b-kid' }, "Changed a budget line in Lina's budget"],
    [{ kind: 'child_budget_edit', tableName: 'balance_records', budgetId: 'b-kid', after: null }, "Removed an account in Lina's budget"],
    [{ kind: 'child_budget_edit', tableName: 'transaction_splits', budgetId: 'b-gone' }, "Changed a split in a child's budget"],
    [{ kind: 'child_budget_edit', tableName: 'allowance_schedules', budgetId: 'b-kid' }, "Changed the allowance in Lina's budget"],
    [{ kind: 'request_decided', after: { status: 'approved' } }, 'Approved a request to buy'],
    [{ kind: 'request_decided', after: { status: 'declined' } }, 'Declined a request to buy'],
    [{ kind: 'pin_reset', rowId: 'p-kid' }, "Reset Lina's PIN"],
    [{ kind: 'password_set', rowId: 'p-dad' }, 'Sami set their password'],
    [{ kind: 'password_set', rowId: 'p-dad', after: { password: 'set' } }, 'Sami set their password'],
    [{ kind: 'password_set', rowId: 'p-dad', after: { password: 'changed' } }, 'Sami changed their password'],
    [{ kind: 'password_set', rowId: 'p-kid', after: { pin: 'changed' } }, 'Lina changed their PIN'],
    [{ kind: 'password_reset', rowId: 'p-dad' }, "Reset Sami's password"],
    [{ kind: 'two_step_removed', rowId: 'p-dad' }, 'Turned off two-step sign-in for Sami'],
    [{ kind: 'name_changed', rowId: 'p-kid', before: null, after: {} }, "Changed Lina's name"],
    [{ kind: 'birth_month_changed', rowId: 'p-kid', before: null, after: {} }, "Changed Lina's birth month"],
    [{ kind: 'budget_reset', budgetId: 'b-kid', tableName: 'budgets', before: null, after: {} }, "Reset Lina's budget"],
    [{ kind: 'budget_reset_undone', budgetId: 'b-kid', tableName: 'budgets', before: {}, after: {} }, "Undid the reset of Lina's budget"],
    [{ kind: 'something_new' }, 'Made a change'],
  ];
  for (const [over, words] of cases) {
    it(`${over.kind}: "${words}"`, () => expect(whatHappened(ev(over), names)).toBe(words));
  }

  it('never shows raw values', () => {
    const line = whatHappened(ev({ kind: 'child_budget_edit', tableName: 'transactions', budgetId: 'b-kid', after: { description: 'Secret thing', amount: 99 } }), names);
    expect(line).not.toMatch(/Secret|99/);
  });

  it('names who did it', () => {
    expect(whoDidIt(ME, names)).toBe('You');
    expect(whoDidIt('p-dad', names)).toBe('Sami');
    expect(whoDidIt(null, names)).toBe('No one signed in');
    expect(whoDidIt('p-gone', names)).toBe('Someone no longer in the household');
  });

  it('says when, in the household time zone', () => {
    expect(whenItHappened('2026-12-14T20:05:00Z', 'America/Toronto', 'en-US')).toBe('Dec 14, 3:05 PM');
    expect(whenItHappened('2026-12-14T20:05:00Z', 'Not/AZone', 'en-US')).toMatch(/Dec 1[45]/);
  });
});

describe('read-only (AC3, D-5)', () => {
  const sources = [join(__dirname, 'history.ts'), join(__dirname, '..', 'app', '(app)', 'history.tsx')].map((p) => readFileSync(p, 'utf8'));
  it('makes no write of any kind', () => {
    for (const source of sources) {
      expect(source).not.toMatch(/\.(insert|update|upsert|delete)\s*\(/);
      expect(source).not.toMatch(/rpc\(\s*'(?!my_person|my_budgets)/);
    }
  });
  it('renders through ShellPage with no row actions', () => {
    const screen = sources[1] ?? "";
    expect(screen).toContain('<ShellPage');
    expect(screen).not.toMatch(/onLongPress|Swipeable|Pressable/);
    expect(screen.match(/<Button/g)).toHaveLength(1); // Show older only
  });
});
