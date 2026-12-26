// S5.6 (DIP-S5.6): the badge count, notice wording and the reads behind them. TC-5.6-1 to TC-5.6-3.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  NOTICE_TEXT,
  badgeCount,
  loadNotices,
  markNoticeRead,
  noticeDate,
  noticeWords,
  noticesFrom,
  seeSpendingBudget,
  withoutNotice,
  type NoticesClient,
  type NoticeView,
} from './notices';

const OWNER = '11111111-1111-4111-8111-111111111111';
const N1 = '22222222-2222-4222-8222-222222222222';
const N2 = '33333333-3333-4333-8333-333333333333';
const N3 = '44444444-4444-4444-8444-444444444444';

function row(id: string, createdAt: string, payload: unknown = { changed_by: OWNER, old: true, new: false }, kind = 'visibility_changed') {
  return { id, kind, payload, created_at: createdAt };
}

describe('badgeCount', () => {
  it('counts unread notices, plus requests once S7.5 adds them', () => {
    expect(badgeCount({ notices: 0 })).toBe(0);
    expect(badgeCount({ notices: 1 })).toBe(1);
    expect(badgeCount({ notices: 4, requests: 2 })).toBe(6);
  });

  it('never goes below 0 or shows a broken number', () => {
    expect(badgeCount({ notices: -2 })).toBe(0);
    expect(badgeCount({ notices: Number.NaN })).toBe(0);
  });
});

describe('noticesFrom', () => {
  it('reads visibility notices newest first', () => {
    const list = noticesFrom([row(N1, '2026-12-12T10:00:00Z'), row(N2, '2026-12-13T10:00:00Z', { changed_by: OWNER, old: false, new: true })]);
    expect(list.map((n) => n.id)).toEqual([N2, N1]);
    expect(list[0]).toEqual({ id: N2, kind: 'visibility_changed', createdAt: '2026-12-13T10:00:00Z', changedBy: OWNER, turnedOn: true });
    expect(list[1]).toMatchObject({ turnedOn: false });
  });

  it('keeps a notice of an unknown kind so it is counted and can be cleared', () => {
    const list = noticesFrom([row(N3, '2026-12-13T10:00:00Z', {}, 'child_deleted')]);
    expect(list).toEqual([{ id: N3, kind: 'other', createdAt: '2026-12-13T10:00:00Z' }]);
  });

  it('leaves out rows it cannot read', () => {
    expect(noticesFrom(null)).toEqual([]);
    expect(noticesFrom([{ id: 'x', kind: 'visibility_changed', created_at: '2026-12-13T10:00:00Z' }, row(N1, 'not a date'), null])).toEqual([]);
  });

  it('has no actor when changed_by is missing or not an id', () => {
    const list = noticesFrom([row(N1, '2026-12-13T10:00:00Z', { changed_by: null, old: true, new: false })]);
    expect(list[0]).toMatchObject({ changedBy: null });
  });
});

describe('noticeWords', () => {
  const names = new Map([[OWNER, 'Joseph']]);
  const off: NoticeView = { id: N1, kind: 'visibility_changed', createdAt: '2026-12-13T15:00:00Z', changedBy: OWNER, turnedOn: false };

  it('words the off case with who and when (reviewer wording)', () => {
    expect(noticeWords(off, names, 'America/Toronto')).toEqual({
      title: 'Parent visibility turned off',
      body: 'Joseph turned off parent visibility on Dec 13. Parents no longer see each other’s personal budgets.',
    });
  });

  it('words the on case', () => {
    expect(noticeWords({ ...off, turnedOn: true }, names, 'America/Toronto')).toEqual({
      title: 'Parent visibility turned on',
      body: 'Joseph turned on parent visibility on Dec 13. Parents can see each other’s personal budgets again.',
    });
  });

  it('says "The account owner" when the name cannot be read', () => {
    expect(noticeWords(off, new Map(), 'America/Toronto').body.startsWith('The account owner turned off')).toBe(true);
    expect(noticeWords({ ...off, changedBy: null }, names, null).body.startsWith('The account owner')).toBe(true);
  });

  it('gives an unknown kind plain words', () => {
    expect(noticeWords({ id: N3, kind: 'other', createdAt: '2026-12-13T15:00:00Z' }, names, null)).toEqual({
      title: NOTICE_TEXT.otherTitle,
      body: NOTICE_TEXT.otherBody,
    });
  });
});

describe('a child deleted their account (S3.4; DIP-S3.4 D-4)', () => {
  const kidRow = (payload: unknown) => row(N3, '2026-12-14T15:00:00Z', payload, 'child_deleted_account');

  it('is read with the child\'s name from the payload', () => {
    expect(noticesFrom([kidRow({ name: ' Kit ' })])).toEqual([
      { id: N3, kind: 'child_deleted_account', createdAt: '2026-12-14T15:00:00Z', name: 'Kit' },
    ]);
  });

  it('is still counted, in plain words, when the name can\'t be read', () => {
    expect(noticesFrom([kidRow({}), kidRow({ name: ' ' })]).map((n) => n.kind)).toEqual(['other', 'other']);
  });

  it('is worded with the name and the day, on the Home card', () => {
    const [notice] = noticesFrom([kidRow({ name: 'Kit' })]);
    expect(noticeWords(notice!, new Map(), 'America/Toronto')).toEqual({
      title: 'Kit deleted their account',
      body: 'Kit deleted their account and their budget on Dec 14.',
    });
  });

  it('counts on the badge with the other notices', () => {
    const list = noticesFrom([kidRow({ name: 'Kit' }), row(N1, '2026-12-13T10:00:00Z')]);
    expect(badgeCount({ notices: list.length })).toBe(2);
  });

  it('needs no name lookup: the payload already holds it', async () => {
    const { client, calls } = fakeClient({
      notices: { data: [kidRow({ name: 'Kit' })], error: null },
      households: { data: [{ time_zone: 'America/Toronto' }], error: null },
    });
    const loaded = await loadNotices(client);
    expect(loaded?.notices).toHaveLength(1);
    expect(calls.filter((c) => c.table === 'people')).toEqual([]);
  });
});

describe('noticeDate', () => {
  it('uses the household time zone', () => {
    // 03:00 UTC on Dec 14 is still Dec 13 in Toronto.
    expect(noticeDate('2026-12-14T03:00:00Z', 'America/Toronto')).toBe('Dec 13');
    expect(noticeDate('2026-12-14T03:00:00Z', 'UTC')).toBe('Dec 14');
  });

  it('falls back when the time zone is unknown or bad', () => {
    expect(noticeDate('2026-12-14T12:00:00Z', 'Not/AZone')).toMatch(/^Dec 1[34]$/);
    expect(noticeDate('2026-12-14T12:00:00Z', null)).toMatch(/^Dec 1[34]$/);
  });
});

type Answer = { data: unknown; error: { code?: string } | null };

function fakeClient(answers: { notices?: Answer; people?: Answer; households?: Answer; update?: Answer; budgets?: Answer }) {
  const calls: { table: string; op: string; args: unknown[] }[] = [];
  const client = {
    rpc(fn: string) {
      calls.push({ table: fn, op: 'rpc', args: [] });
      return Promise.resolve(answers.budgets ?? { data: [], error: null });
    },
    from(table: string) {
      return {
        select(columns: string) {
          calls.push({ table, op: 'select', args: [columns] });
          const answer = (table === 'notices' ? answers.notices : table === 'people' ? answers.people : answers.households) ?? { data: [], error: null };
          const result = Promise.resolve(answer);
          return Object.assign(result, {
            is: (column: string, value: unknown) => {
              calls.push({ table, op: 'is', args: [column, value] });
              return result;
            },
            in: (column: string, values: unknown) => {
              calls.push({ table, op: 'in', args: [column, values] });
              return result;
            },
          });
        },
        update(values: unknown) {
          calls.push({ table, op: 'update', args: [values] });
          return {
            eq: (column: string, value: string) => {
              calls.push({ table, op: 'eq', args: [column, value] });
              return {
                is: (c: string, v: unknown) => {
                  calls.push({ table, op: 'is', args: [c, v] });
                  return { select: () => Promise.resolve(answers.update ?? { data: [{ id: value }], error: null }) };
                },
              };
            },
          };
        },
      };
    },
  };
  return { client: client as unknown as NoticesClient, calls };
}

describe('loadNotices', () => {
  it('reads unread notices only, then the actors’ names and the time zone', async () => {
    const { client, calls } = fakeClient({
      notices: { data: [row(N1, '2026-12-13T10:00:00Z'), row(N2, '2026-12-12T10:00:00Z')], error: null },
      people: { data: [{ id: OWNER, display_name: ' Joseph ' }], error: null },
      households: { data: [{ time_zone: 'America/Toronto' }], error: null },
    });
    const loaded = await loadNotices(client);
    expect(loaded?.notices.map((n) => n.id)).toEqual([N1, N2]);
    expect(loaded?.names.get(OWNER)).toBe('Joseph');
    expect(loaded?.timeZone).toBe('America/Toronto');
    expect(calls).toContainEqual({ table: 'notices', op: 'is', args: ['read_at', null] });
    // One name lookup for the one actor; the phone never filters notices by a person id (RLS does).
    expect(calls).toContainEqual({ table: 'people', op: 'in', args: ['id', [OWNER]] });
    expect(calls.filter((c) => c.table === 'notices' && c.op === 'eq')).toEqual([]);
  });

  it('reads nothing more when there are no notices', async () => {
    const { client, calls } = fakeClient({ notices: { data: [], error: null } });
    expect(await loadNotices(client)).toEqual({ notices: [], names: new Map(), timeZone: null });
    expect(calls.map((c) => c.table)).toEqual(['notices', 'notices']);
  });

  it('returns null when the notices cannot be read', async () => {
    const { client } = fakeClient({ notices: { data: null, error: { code: '500' } } });
    expect(await loadNotices(client)).toBeNull();
  });

  it('still shows the notices when names cannot be read', async () => {
    const { client } = fakeClient({
      notices: { data: [row(N1, '2026-12-13T10:00:00Z')], error: null },
      people: { data: null, error: { code: '42501' } },
    });
    const loaded = await loadNotices(client);
    expect(loaded?.notices).toHaveLength(1);
    expect(loaded?.names.size).toBe(0);
  });
});

describe('markNoticeRead', () => {
  it('sets read_at on that one unread notice', async () => {
    const { client, calls } = fakeClient({});
    const now = new Date('2026-12-13T22:00:00Z');
    expect(await markNoticeRead(client, N1, now)).toEqual({ ok: true });
    expect(calls).toEqual([
      { table: 'notices', op: 'update', args: [{ read_at: '2026-12-13T22:00:00.000Z' }] },
      { table: 'notices', op: 'eq', args: ['id', N1] },
      { table: 'notices', op: 'is', args: ['read_at', null] },
    ]);
  });

  it('says it could not save when the database refuses', async () => {
    const { client } = fakeClient({ update: { data: null, error: { code: '42501' } } });
    expect(await markNoticeRead(client, N1)).toEqual({ ok: false, message: NOTICE_TEXT.failed });
  });

  it('says it could not save when the call throws', async () => {
    const client = { from: vi.fn(() => { throw new Error('offline'); }) } as unknown as NoticesClient;
    expect(await markNoticeRead(client, N1)).toEqual({ ok: false, message: NOTICE_TEXT.failed });
  });
});

describe('withoutNotice', () => {
  it('takes the pressed card off and lowers the count by one', () => {
    const loaded = { notices: noticesFrom([row(N1, '2026-12-13T10:00:00Z'), row(N2, '2026-12-12T10:00:00Z')]), names: new Map(), timeZone: null };
    const after = withoutNotice(loaded, N1);
    expect(after?.notices.map((n) => n.id)).toEqual([N2]);
    expect(badgeCount({ notices: after?.notices.length ?? 0 })).toBe(1);
    expect(withoutNotice(null, N1)).toBeNull();
  });
});

describe('a child went over their daily limit (S7.3; DIP-S7.3 B-2)', () => {
  const KID = '55555555-5555-4555-8555-555555555555';
  const BUDGET = '66666666-6666-4666-8666-666666666666';
  const TX = '77777777-7777-4777-8777-777777777777';
  const payload = { transaction_id: TX, budget_id: BUDGET, child_person_id: KID, amount: 12.5, occurred_on: '2026-12-13' };
  const overRow = (p: unknown = payload) => row(N3, '2026-12-14T01:00:00Z', p, 'over_daily_limit');
  const budgetRow = (over: Record<string, unknown> = {}) => ({
    id: BUDGET,
    kind: 'personal',
    name: 'Leo',
    owner_display_name: 'Leo',
    owner_role: 'child',
    is_mine: false,
    currency: 'CAD',
    archived_at: null,
    can_edit: true,
    ...over,
  });

  it('is read with the entry, the budget, the child, the amount and the day', () => {
    expect(noticesFrom([overRow()])).toEqual([
      {
        id: N3,
        kind: 'over_daily_limit',
        createdAt: '2026-12-14T01:00:00Z',
        transactionId: TX,
        budgetId: BUDGET,
        childPersonId: KID,
        amount: 12.5,
        occurredOn: '2026-12-13',
      },
    ]);
  });

  it('is still counted, in plain words, when its payload can\'t be read', () => {
    expect(noticesFrom([overRow({ ...payload, amount: '12.50' }), overRow({ ...payload, budget_id: 'x' })]).map((n) => n.kind)).toEqual([
      'other',
      'other',
    ]);
  });

  it("is worded with the child's name, the amount in the budget's currency and the entry's day", () => {
    const [notice] = noticesFrom([overRow()]);
    expect(noticeWords(notice!, new Map([[KID, 'Leo']]), 'America/Toronto', new Map([[BUDGET, 'CAD']]))).toEqual({
      title: 'Leo went over their daily limit',
      body: '$12.50 on Dec 13. Saved as not approved.',
    });
    expect(noticeWords(notice!, new Map(), null).title).toBe('Your child went over their daily limit');
  });

  it('offers "See spending" only for a budget the parent can view', () => {
    const [notice] = noticesFrom([overRow()]);
    expect(seeSpendingBudget(notice!, new Map([[BUDGET, 'CAD']]))).toBe(BUDGET);
    expect(seeSpendingBudget(notice!, new Map())).toBeNull();
    expect(seeSpendingBudget(notice!, undefined)).toBeNull();
    expect(seeSpendingBudget(noticesFrom([row(N1, '2026-12-13T10:00:00Z')])[0]!, new Map([[BUDGET, 'CAD']]))).toBeNull();
  });

  it("reads the child's name and the budgets the parent can view, leaving archived ones out", async () => {
    const { client, calls } = fakeClient({
      notices: { data: [overRow()], error: null },
      people: { data: [{ id: KID, display_name: 'Leo' }], error: null },
      households: { data: [{ time_zone: 'America/Toronto' }], error: null },
      budgets: { data: [budgetRow()], error: null },
    });
    const loaded = await loadNotices(client);
    expect(loaded?.names.get(KID)).toBe('Leo');
    expect(loaded?.viewable).toEqual(new Map([[BUDGET, 'CAD']]));
    expect(calls).toContainEqual({ table: 'people', op: 'in', args: ['id', [KID]] });
    expect(calls).toContainEqual({ table: 'my_budgets', op: 'rpc', args: [] });

    const archived = fakeClient({ notices: { data: [overRow()], error: null }, budgets: { data: [budgetRow({ archived_at: '2026-12-01T00:00:00Z' })], error: null } });
    expect((await loadNotices(archived.client))?.viewable).toEqual(new Map());
  });

  it('still shows the card, without "See spending", when the budgets cannot be read', async () => {
    const { client } = fakeClient({ notices: { data: [overRow()], error: null }, budgets: { data: null, error: { code: '500' } } });
    const loaded = await loadNotices(client);
    expect(loaded?.notices).toHaveLength(1);
    expect(loaded?.viewable).toEqual(new Map());
  });

  it('reads no budgets when no over-limit notice is shown', async () => {
    const { client, calls } = fakeClient({ notices: { data: [row(N1, '2026-12-13T10:00:00Z')], error: null } });
    const loaded = await loadNotices(client);
    expect(loaded?.viewable).toBeUndefined();
    expect(calls.some((c) => c.op === 'rpc')).toBe(false);
  });
});

describe("Home's notice card for an over-limit notice (S7.3)", () => {
  it('opens that child\'s entries from "See spending", shown only when the budget can be viewed', () => {
    const cards = readFileSync(join(__dirname, '..', 'components', 'NoticeCards.tsx'), 'utf8');
    expect(cards).toContain('seeSpendingBudget(notice, loaded.viewable)');
    expect(cards).toContain('{spendingBudget ? (');
    expect(cards).toContain('router.push(transactionsHref(spendingBudget))');
  });
});

describe('a parent turned off my two-step sign-in (S3.6; DIP-S3.6 B-2 (a), build note 2)', () => {
  const stepRow = (payload: unknown) => row(N3, '2026-12-14T15:00:00Z', payload, 'two_step_removed');

  it('is read with who did it', () => {
    expect(noticesFrom([stepRow({ removed_by: OWNER, removed_by_name: ' Ana ' })])).toEqual([
      { id: N3, kind: 'two_step_removed', createdAt: '2026-12-14T15:00:00Z', removedBy: OWNER, removedByName: 'Ana' },
    ]);
  });

  it('names who did it and the day, preferring the name the household shows now', () => {
    const [notice] = noticesFrom([stepRow({ removed_by: OWNER, removed_by_name: 'Ana' })]);
    expect(noticeWords(notice!, new Map(), 'America/Toronto')).toEqual({
      title: 'Two-step sign-in turned off',
      body: 'Ana turned off two-step sign-in for you on Dec 14. Your password alone signs you in now. You can turn it on again in Preferences.',
    });
    expect(noticeWords(notice!, new Map([[OWNER, 'Ana R']]), 'America/Toronto').body).toMatch(/^Ana R turned off/);
  });

  it('still says a parent did it when the name can\'t be read', () => {
    const [notice] = noticesFrom([stepRow({})]);
    expect(noticeWords(notice!, new Map(), 'America/Toronto').body).toMatch(/^A parent turned off two-step sign-in for you on Dec 14\./);
  });
});

describe('a parent deleted my goal (STEW-199, reviewer condition 2)', () => {
  const goalRow = (payload: unknown) => row(N3, '2026-12-26T15:00:00Z', payload, 'goal_deleted');

  it('names who, the goal and where the money went', () => {
    const [notice] = noticesFrom([
      goalRow({ goal_name: 'Bike fund', deleted_by: OWNER, deleted_by_name: 'Ana', balance: 15, moves: [{ name: 'Chequing', amount: 10 }, { name: 'Allowance', amount: 5 }] }),
    ]);
    expect(noticeWords(notice!, new Map(), 'America/Toronto', new Map([['x', 'CAD']]))).toEqual({
      title: 'Bike fund was deleted',
      body: 'Ana deleted your goal Bike fund on Dec 26. Its money moved to Chequing ($10.00) and Allowance ($5.00).',
    });
  });

  it('says so when the goal was empty, and reads only a named goal', () => {
    const [empty] = noticesFrom([goalRow({ goal_name: 'Trip', deleted_by: OWNER, balance: 0, moves: [] })]);
    expect(noticeWords(empty!, new Map([[OWNER, 'Ana R']]), 'America/Toronto').body).toBe('Ana R deleted your goal Trip on Dec 26. It had no money in it.');
    expect(noticesFrom([goalRow({ goal_name: '' })])[0]?.kind).toBe('other');
  });
});

describe('a parent reset my budget (STEW-200 D-2, D-3)', () => {
  const resetRow = (payload: unknown, kind = 'budget_reset') => row(N3, '2026-12-26T15:00:00Z', payload, kind);

  it('names who, when and how many entries', () => {
    const [notice] = noticesFrom([resetRow({ budget_id: OWNER, by: OWNER, by_name: 'Ana', entries: 42, records: 5 })]);
    expect(noticeWords(notice!, new Map(), 'America/Toronto')).toEqual({
      title: 'Your budget was reset',
      body: 'Ana reset your budget on Dec 26. Your 42 entries were archived and every balance is now 0. Your accounts, goals and allowance are still there.',
    });
  });

  it('words the undo, and a parent whose name can\'t be read', () => {
    const [notice] = noticesFrom([resetRow({ entries: 1 }, 'budget_reset_undone')]);
    expect(noticeWords(notice!, new Map(), 'America/Toronto')).toEqual({
      title: 'Your budget reset was undone',
      body: 'A parent undid the reset of your budget on Dec 26. Your entries and balances are back.',
    });
  });
});
