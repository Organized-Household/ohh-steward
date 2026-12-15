import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  allowanceLine,
  allowanceRows,
  CHILD_HOME_TEXT,
  firstName,
  homeKindFor,
  LATELY_LIMIT,
  latelyRows,
  answerRows,
  ANSWERS_LIMIT,
  limitView,
  loadChildHome,
  markReceived,
  pickGoal,
  spendingMoney,
  sumAmounts,
  type ChildHomeClient,
  type MoneyRecord,
} from './child-home';
import type { ListEntry } from './entries';
import type { Me } from './me';
import { formatMoney } from './money';

// DIP-S7.1. The database is the real gate (pgTAP s7_1_child_home, AC3); these cover every decision
// the phone makes, and which Home each role lands on (reviewer note 3).

const me = (role: Me['role']): Me => ({ displayName: 'Leo Oak', role, isOwner: false });
const SHELL = join(__dirname, '..', 'app', '(app)');
const COMPONENTS = join(__dirname, '..', 'components');

describe('which Home a person lands on (D-1, reviewer note 3)', () => {
  it('sends a child to Child home and never to the budget page', () => {
    expect(homeKindFor({ status: 'ok', me: me('child') })).toBe('child');
  });

  it('sends a parent and another adult to the budget page and never to Child home', () => {
    expect(homeKindFor({ status: 'ok', me: me('parent') })).toBe('budget');
    expect(homeKindFor({ status: 'ok', me: { ...me('parent'), isOwner: true } })).toBe('budget');
    expect(homeKindFor({ status: 'ok', me: me('other_adult') })).toBe('budget');
  });

  it('shows neither Home until the role is read, nor when it cannot be read', () => {
    expect(homeKindFor(null)).toBe('loading');
    expect(homeKindFor({ status: 'error' })).toBe('error');
  });

  it('treats someone with no person as a refused session (DIP-STEW-139 B-2)', () => {
    // DIP-STEW-139 B-2 (a): no person row is a refused session, not an empty budget page.
    expect(homeKindFor({ status: 'none' })).toBe('refused');
  });

  it('picks the body from the role read on the page, never from the address', () => {
    const home = readFileSync(join(SHELL, 'home.tsx'), 'utf8');
    expect(home).toMatch(/const kind = homeKindFor\(me\)/);
    expect(home).toMatch(/kind === 'child'[^]*<ChildHome\b/);
    expect(home).not.toMatch(/useLocalSearchParams|usePathname|useSegments/);
  });

  it('draws Child home inside My budget\'s ShellPage, so the banner and menu stay fixed (reviewer note 1)', () => {
    const home = readFileSync(join(SHELL, 'home.tsx'), 'utf8');
    const at = home.indexOf('<ChildHome');
    const opened = home.lastIndexOf('<ShellPage', at);
    expect(at).toBeGreaterThan(0);
    expect(opened).toBeGreaterThan(0);
    expect(home.slice(opened, at)).not.toContain('</ShellPage>');
    expect(home.slice(opened, at)).toContain('<NoticeCards');
    expect(home.indexOf('</ShellPage>', at)).toBeGreaterThan(at);
    const body = readFileSync(join(COMPONENTS, 'ChildHome.tsx'), 'utf8');
    expect(body).not.toMatch(/<ShellPage\b|<FamilyBanner\b|<SafeTop\b|<TopRow\b/);
  });

  it('makes Ask to buy open the Ask to buy page (S7.4 D-3)', () => {
    const body = readFileSync(join(COMPONENTS, 'ChildHome.tsx'), 'utf8');
    expect(body).toMatch(/label=\{CHILD_HOME_TEXT\.askToBuy\} variant="secondary" onPress=\{\(\) => router\.push\(ASK_TO_BUY_PATH\)\}/);
    expect(body).not.toMatch(/label=\{CHILD_HOME_TEXT\.askToBuy\}[^>]*disabled/);
    expect(body).not.toContain('comingSoon');
  });

  it('draws the gold "I got it" on an expected allowance only, and it marks that entry (S7.2 D-4)', () => {
    const body = readFileSync(join(COMPONENTS, 'ChildHome.tsx'), 'utf8');
    expect(body).toMatch(/row\.entryId === null \? null : \(\s*<Button\s+label=\{CHILD_HOME_TEXT\.gotIt\}\s+variant="accent"/);
    expect(body).toContain('markReceived(client, entryId)');
    expect(CHILD_HOME_TEXT.gotIt).toBe('I got it');
  });
});

describe('the title', () => {
  it('greets the child by the first word of their name', () => {
    expect(firstName('Leo Oak')).toBe('Leo');
    expect(firstName('  Mia  ')).toBe('Mia');
    expect(CHILD_HOME_TEXT.hi(firstName('Leo Oak'))).toBe('Hi Leo');
  });
});

const record = (over: Partial<MoneyRecord>): MoneyRecord => ({
  id: 'r1',
  kind: 'account',
  name: 'Spending',
  currency: 'CAD',
  openingBalance: 0,
  balance: 0,
  target: null,
  isMainSpending: false,
  archived: false,
  ...over,
});

describe('your spending money (B-3)', () => {
  it("is the live main spending account's balance", () => {
    const records = [
      record({ id: 'a', balance: 12, isMainSpending: false }),
      record({ id: 'm', balance: 31.5, isMainSpending: true }),
      record({ id: 'g', kind: 'goal', balance: 86, target: 150 }),
    ];
    expect(spendingMoney(records)).toBe(31.5);
  });

  it('is nothing when the main spending account is archived or missing', () => {
    expect(spendingMoney([record({ isMainSpending: true, archived: true, balance: 5 })])).toBeNull();
    expect(spendingMoney([record({ balance: 5 })])).toBeNull();
    expect(spendingMoney([])).toBeNull();
  });
});

describe("today's limit (D-5)", () => {
  it("sums today's spending in cents", () => {
    expect(sumAmounts([0.1, 0.2, 2.7])).toBe(3);
    expect(sumAmounts([])).toBe(0);
  });

  it("shows what's left and how much of the limit is used", () => {
    expect(limitView(10, 3)).toEqual({ limit: 10, used: 3, left: 7, share: 0.3, reached: false });
  });

  it('says the limit is used up at or over it, with nothing left', () => {
    expect(limitView(10, 10)).toMatchObject({ left: 0, share: 1, reached: true });
    expect(limitView(10, 14.5)).toMatchObject({ left: 0, share: 1, reached: true });
    expect(CHILD_HOME_TEXT.limitUsed('$10.00')).toBe("You've used today's $10.00. Ask before you spend more.");
  });
});

describe('allowance rows (D-6)', () => {
  const today = '2026-12-14';
  const s = (id: string, startDate: string) => ({ id, amount: 10, startDate });
  const e = (scheduleId: string, dueDate: string, received: boolean, amount = 10) => ({
    id: `${scheduleId}-${dueDate}`,
    scheduleId,
    dueDate,
    amount,
    received,
  });

  it('shows the entry due today or earlier that waits, with its own amount and id for "I got it"', () => {
    const rows = allowanceRows(
      [s('w', '2026-11-01')],
      [e('w', '2026-12-07', true), e('w', '2026-12-14', false, 8), e('w', '2026-12-21', false)],
      today,
    );
    expect(rows).toEqual([{ id: 'w', amount: 8, status: { kind: 'expected', date: '2026-12-14' }, entryId: 'w-2026-12-14' }]);
  });

  it('shows the oldest waiting entry first after a missed week (S7.2 D-4)', () => {
    const rows = allowanceRows([s('w', '2026-11-01')], [e('w', '2026-12-14', false), e('w', '2026-12-07', false, 5)], today);
    expect(rows).toEqual([{ id: 'w', amount: 5, status: { kind: 'expected', date: '2026-12-07' }, entryId: 'w-2026-12-07' }]);
  });

  it('shows the latest received entry when nothing waits, with no button', () => {
    const rows = allowanceRows([s('w', '2026-11-01')], [e('w', '2026-12-07', true, 5), e('w', '2026-12-14', true, 8)], today);
    expect(rows).toEqual([{ id: 'w', amount: 8, status: { kind: 'received', date: '2026-12-14' }, entryId: null }]);
  });

  it("keeps each schedule's own entries apart", () => {
    const rows = allowanceRows(
      [s('a', '2026-11-01'), s('b', '2026-12-01')],
      [e('a', '2026-12-12', true), e('b', '2026-12-13', false)],
      today,
    );
    expect(rows.map((r) => r.status)).toEqual([
      { kind: 'received', date: '2026-12-12' },
      { kind: 'expected', date: '2026-12-13' },
    ]);
  });

  it('says when a schedule starts, or that nothing is due yet', () => {
    const rows = allowanceRows([s('later', '2026-12-19'), s('now', '2026-12-10')], [], today);
    expect(rows.map((r) => r.status)).toEqual([{ kind: 'nothing' }, { kind: 'starts', date: '2026-12-19' }]);
  });

  it('words each status plainly', () => {
    expect(allowanceLine({ kind: 'expected', date: today }, today, 'en-US')).toBe('Expected today. Tap when you have it.');
    expect(allowanceLine({ kind: 'expected', date: '2026-12-12' }, today, 'en-US')).toBe('Expected Dec 12. Tap when you have it.');
    expect(allowanceLine({ kind: 'received', date: today }, today, 'en-US')).toBe('Received today. Added to your money.');
    expect(allowanceLine({ kind: 'received', date: '2026-12-12' }, today, 'en-US')).toBe('Received Dec 12. Added to your money.');
    expect(allowanceLine({ kind: 'starts', date: '2026-12-19' }, today, 'en-US')).toBe('Starts Dec 19');
    expect(allowanceLine({ kind: 'nothing' }, today, 'en-US')).toBe('Nothing due yet');
  });
});

describe('the goal card (D-7)', () => {
  it("picks the first live goal in the Savings goals screen's order", () => {
    const goal = pickGoal([
      record({ id: 'done', kind: 'goal', name: 'Book', balance: 20, target: 20 }),
      record({ id: 'bike', kind: 'goal', name: 'New bike', balance: 86, target: 150 }),
      record({ id: 'off', kind: 'goal', name: 'Amp', balance: 1, target: 10, archived: true }),
      record({ id: 'acct', isMainSpending: true, balance: 31.5 }),
    ]);
    expect(goal).toEqual({ id: 'bike', name: 'New bike', percent: 57, saved: 86, target: 150 });
  });

  it('shows no card without a goal', () => {
    expect(pickGoal([record({ isMainSpending: true })])).toBeNull();
  });
});

const entry = (over: Partial<ListEntry>): ListEntry => ({
  id: 'e',
  budgetId: 'b-me',
  accountId: 'r1',
  categoryId: null,
  direction: 'expense',
  amount: 3,
  description: 'Snack at school',
  occurredOn: '2026-12-14',
  createdAt: '2026-12-14T15:00:00Z',
  createdBy: 'p-me',
  updatedBy: null,
  deletedAt: null,
  notApproved: false,
  fromRequest: false,
  isMove: false,
  ...over,
});

describe('"Lately" (D-8)', () => {
  const people = new Map([
    ['p-me', 'Leo Oak'],
    ['p-dad', 'Dad'],
  ]);

  it('lists the newest entries first, with "added by" only when someone else added it', () => {
    const rows = latelyRows(
      [
        entry({ id: 'old', occurredOn: '2026-12-06', description: 'Comic book', amount: 6.5 }),
        entry({ id: 'gift', occurredOn: '2026-12-08', direction: 'income', amount: 20, description: 'Birthday money' }),
        entry({ id: 'snack', createdBy: 'p-dad' }),
      ],
      people,
      'p-me',
      '2026-12-14',
      'en-US',
    );
    expect(rows).toEqual([
      { id: 'snack', what: 'Snack at school', when: 'Today · added by Dad', amount: 3, moneyIn: false },
      { id: 'gift', what: 'Birthday money', when: 'Dec 8', amount: 20, moneyIn: true },
      { id: 'old', what: 'Comic book', when: 'Dec 6', amount: 6.5, moneyIn: false },
    ]);
  });

  it(`shows at most ${LATELY_LIMIT}, leaving out deleted entries and goal moves`, () => {
    const many = Array.from({ length: 8 }, (_, i) => entry({ id: `e${i}`, occurredOn: `2026-12-0${i + 1}` }));
    const rows = latelyRows(
      [...many, entry({ id: 'gone', deletedAt: '2026-12-14T00:00:00Z' }), entry({ id: 'move', isMove: true })],
      people,
      'p-me',
      '2026-12-14',
    );
    expect(rows.map((r) => r.id)).toEqual(['e7', 'e6', 'e5', 'e4', 'e3']);
  });

  it('says which parent approved a request expense (DIP-S7.5 B-2)', () => {
    expect(latelyRows([entry({ createdBy: 'p-dad', fromRequest: true })], people, 'p-me', '2026-12-14')[0]?.when).toBe('Today · approved by Dad');
  });

  it('names someone who left', () => {
    expect(latelyRows([entry({ createdBy: 'p-gone' })], people, 'p-me', '2026-12-14')[0]?.when).toBe(
      'Today · added by someone who left',
    );
  });
});

describe('"Answers" (DIP-S7.5 B-1)', () => {
  const people = new Map([['p-mom', 'Mom']]);
  const cad = (n: number) => formatMoney(n, 'CAD');
  it('says which parent said yes or no, and falls back to "A parent"', () => {
    const rows = answerRows(
      [
        { id: 'r1', description: 'Comic book', amount: 6.5, approved: true, decidedBy: 'p-mom' },
        { id: 'r2', description: 'Game coins', amount: 9, approved: false, decidedBy: 'p-gone' },
        { id: 'r3', description: 'Stickers', amount: 3, approved: false, decidedBy: null },
      ],
      people,
      'CAD',
    );
    expect(rows).toEqual([
      { id: 'r1', text: `Mom said yes to Comic book, ${cad(6.5)}.`, yes: true },
      { id: 'r2', text: `A parent said no to Game coins, ${cad(9)}.`, yes: false },
      { id: 'r3', text: `A parent said no to Stickers, ${cad(3)}.`, yes: false },
    ]);
  });
  it(`shows at most ${ANSWERS_LIMIT}`, () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ id: `r${i}`, description: 'x', amount: 1, approved: true, decidedBy: 'p-mom' }));
    expect(answerRows(many, people, 'CAD')).toHaveLength(ANSWERS_LIMIT);
  });
});

// --- Reading -------------------------------------------------------------------------------

type Answer = { data: unknown; error: { message?: string } | null } | 'throw';
type Call = { table: string; op: string; args: unknown[] };

function fakeDb(answers: Record<string, Answer>) {
  const calls: Call[] = [];
  const reply = async (...keys: string[]) => {
    const key = keys.find((k) => k in answers);
    const answer = (key ? answers[key] : undefined) ?? { data: [], error: null };
    if (answer === 'throw') throw new Error('offline');
    return answer;
  };
  const query = (table: string, columns: string) => {
    const q: Record<string, unknown> = {};
    for (const op of ['eq', 'in', 'is', 'gte', 'lte', 'order', 'limit']) {
      q[op] = (...args: unknown[]) => (calls.push({ table, op, args }), q);
    }
    q.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => reply(`${table}:${columns}`, table).then(ok, bad);
    return q;
  };
  const db = {
    rpc: (fn: string, args?: unknown) => (calls.push({ table: fn, op: 'rpc', args: args === undefined ? [] : [args] }), reply(fn)),
    from: (table: string) => ({
      select: (columns: string) => (calls.push({ table, op: 'select', args: [columns] }), query(table, columns)),
    }),
  } as unknown as ChildHomeClient;
  return { db, calls };
}

const budgetRow = (over: Record<string, unknown> = {}) => ({
  id: 'b-me',
  kind: 'personal',
  name: 'Leo',
  owner_display_name: 'Leo Oak',
  owner_role: 'child',
  is_mine: true,
  currency: 'CAD',
  archived_at: null,
  can_edit: true,
  ...over,
});
const NOW = new Date('2026-12-14T17:00:00Z');
const full: Record<string, Answer> = {
  my_budgets: { data: [budgetRow()], error: null },
  ensure_period: { data: [{ id: 'p-dec', start_date: '2026-12-01', end_date: '2026-12-31' }], error: null },
  households: { data: [{ time_zone: 'America/Toronto' }], error: null },
  people: {
    data: [
      { id: 'p-me', display_name: 'Leo Oak' },
      { id: 'p-dad', display_name: 'Dad' },
    ],
    error: null,
  },
  my_person: { data: [{ display_name: 'Leo Oak', role: 'child', is_owner: false, person_id: 'p-me', is_minor: true }], error: null },
  balance_records: {
    data: [
      { id: 'm', kind: 'account', name: 'Spending', currency: 'CAD', opening_balance: '0', target_amount: null, is_main_spending: true, archived_at: null },
      { id: 'g', kind: 'goal', name: 'New bike', currency: 'CAD', opening_balance: '0', target_amount: '150.00', is_main_spending: false, archived_at: null },
    ],
    error: null,
  },
  balance_record_totals: {
    data: [
      { balance_record_id: 'm', current_balance: '31.50' },
      { balance_record_id: 'g', current_balance: '86.00' },
    ],
    error: null,
  },
  'transactions:amount': { data: [{ amount: '3.00' }], error: null },
  transactions: { data: [], error: null },
  daily_limits: { data: [{ amount: '10.00' }], error: null },
  allowance_schedules: { data: [{ id: 's1', amount: '10.00', start_date: '2026-11-01' }], error: null },
  allowance_entries: { data: [{ id: 'e1', schedule_id: 's1', due_date: '2026-12-14', status: 'expected', amount: '10.00' }], error: null },
};

describe('loading Child home (D-2, D-9)', () => {
  it("reads only the child's own budget and shows each part", async () => {
    const { db, calls } = fakeDb(full);
    const state = await loadChildHome(db, NOW);
    expect(state).toMatchObject({
      status: 'ok',
      today: '2026-12-14',
      spending: { ok: true, value: 31.5 },
      limit: { ok: true, value: { limit: 10, used: 3, left: 7 } },
      allowance: { ok: true, value: [{ id: 's1', amount: 10, status: { kind: 'expected', date: '2026-12-14' }, entryId: 'e1' }] },
      goal: { ok: true, value: { id: 'g', percent: 57 } },
      lately: { ok: true, value: [] },
      answers: { ok: true, value: [] },
    });
    // Answers: approved or declined in the last 7 days, newest first, at most 3 (DIP-S7.5 B-1).
    expect(calls).toContainEqual({ table: 'purchase_requests', op: 'in', args: ['status', ['approved', 'declined']] });
    expect(calls).toContainEqual({ table: 'purchase_requests', op: 'gte', args: ['decided_at', '2026-12-07T17:00:00.000Z'] });
    expect(calls).toContainEqual({ table: 'purchase_requests', op: 'limit', args: [3] });
    const budgetFilters = calls.filter((c) => c.op === 'eq' && c.args[0] === 'budget_id');
    expect(budgetFilters.length).toBeGreaterThanOrEqual(5);
    expect(budgetFilters.every((c) => c.args[1] === 'b-me')).toBe(true);
    expect(calls).toContainEqual({ table: 'daily_limits', op: 'eq', args: ['child_person_id', 'p-me'] });
    // Names only from people: birth dates and sign-ins are not readable (the fix before S7.4).
    expect(calls).toContainEqual({ table: 'people', op: 'select', args: ['id, display_name'] });
    expect(calls).toContainEqual({ table: 'my_person', op: 'rpc', args: [] });
  });

  it('fails the limit and Lately parts, not the page, when my_person fails', async () => {
    const { db, calls } = fakeDb({ ...full, my_person: { data: null, error: { message: 'no' } } });
    const state = await loadChildHome(db, NOW);
    expect(state).toMatchObject({ status: 'ok', limit: { ok: false }, lately: { ok: false }, spending: { ok: true, value: 31.5 } });
    expect(calls.some((c) => c.table === 'daily_limits')).toBe(false);
    expect(await loadChildHome(fakeDb({ ...full, my_person: 'throw' }).db, NOW)).toMatchObject({ status: 'ok', limit: { ok: false } });
  });

  it("counts today's spending as the daily-limit trigger does", async () => {
    const { db, calls } = fakeDb(full);
    await loadChildHome(db, NOW);
    const today = calls.filter((c) => c.table === 'transactions');
    expect(today).toContainEqual({ table: 'transactions', op: 'eq', args: ['direction', 'expense'] });
    expect(today).toContainEqual({ table: 'transactions', op: 'is', args: ['transfer_id', null] });
    expect(today).toContainEqual({ table: 'transactions', op: 'is', args: ['deleted_at', null] });
    expect(today).toContainEqual({ table: 'transactions', op: 'gte', args: ['occurred_on', '2026-12-14'] });
  });

  it('never picks a budget that is not the child\'s own personal budget', async () => {
    const { db } = fakeDb({
      ...full,
      my_budgets: { data: [budgetRow({ id: 'b-house', kind: 'household', is_mine: false }), budgetRow({ id: 'b-sis', is_mine: false })], error: null },
    });
    expect(await loadChildHome(db, NOW)).toEqual({ status: 'no-budget' });
  });

  it('shows no limit line at 18 or over, without reading the limit', async () => {
    const { db, calls } = fakeDb({
      ...full,
      my_person: { data: [{ display_name: 'Leo Oak', role: 'child', is_owner: false, person_id: 'p-me', is_minor: false }], error: null },
    });
    const state = await loadChildHome(db, NOW);
    expect(state).toMatchObject({ status: 'ok', limit: { ok: true, value: null } });
    expect(calls.some((c) => c.table === 'daily_limits')).toBe(false);
  });

  it('shows no limit line when the child has no limit', async () => {
    const { db } = fakeDb({ ...full, daily_limits: { data: [], error: null } });
    expect(await loadChildHome(db, NOW)).toMatchObject({ limit: { ok: true, value: null } });
  });

  it('lets one part fail on its own', async () => {
    const { db } = fakeDb({ ...full, allowance_entries: { data: null, error: { message: 'no' } } });
    const state = await loadChildHome(db, NOW);
    expect(state).toMatchObject({ status: 'ok', allowance: { ok: false }, spending: { ok: true, value: 31.5 } });
  });

  it('fails the money and goal parts together when the accounts read fails', async () => {
    const { db } = fakeDb({ ...full, balance_records: { data: null, error: { message: 'no' } } });
    expect(await loadChildHome(db, NOW)).toMatchObject({ spending: { ok: false }, goal: { ok: false } });
  });

  it('fails as a whole when the budget read fails or the phone is offline', async () => {
    expect(await loadChildHome(fakeDb({ ...full, my_budgets: { data: null, error: { message: 'no' } } }).db, NOW)).toEqual({
      status: 'error',
    });
    expect(await loadChildHome(fakeDb({ ...full, my_budgets: 'throw' }).db, NOW)).toEqual({ status: 'error' });
  });
});

describe("first setup on Child home (DIP-S6.5 D-3)", () => {
  const noPeriod: Record<string, Answer> = {
    ...full,
    ensure_period: { data: [], error: null },
    categories: {
      data: [
        { id: 'c-food', name: 'Food', deleted_at: null, kind: 'expense' },
        { id: 'c-old', name: 'Old', deleted_at: '2026-12-01T00:00:00Z', kind: 'expense' },
      ],
      error: null,
    },
  };

  it("shows the three setup steps when the child's own budget has no month yet", async () => {
    const { db, calls } = fakeDb(noPeriod);
    const state = await loadChildHome(db, NOW);
    expect(state).toMatchObject({
      status: 'setup',
      home: {
        status: 'setup',
        budget: { id: 'b-me', canEdit: true },
        hasAccount: true,
        isParent: false,
        categories: [
          { id: 'c-food', deleted: false },
          { id: 'c-old', deleted: true },
        ],
      },
    });
    expect(calls).toContainEqual({ table: 'ensure_period', op: 'rpc', args: [{ p_budget_id: 'b-me' }] });
    // Nothing else of Child home is read while setup shows.
    expect(calls.some((c) => c.table === 'allowance_entries' || c.table === 'purchase_requests')).toBe(false);
  });

  it('a child with no categories yet still gets the steps, and step 1 says to ask a parent', async () => {
    const state = await loadChildHome(fakeDb({ ...noPeriod, categories: { data: [], error: null } }).db, NOW);
    expect(state).toMatchObject({ status: 'setup', home: { categories: [], isParent: false } });
  });

  it('starts each new month through ensure_period and then shows Child home as before', async () => {
    const { db, calls } = fakeDb(full);
    expect(await loadChildHome(db, NOW)).toMatchObject({ status: 'ok' });
    expect(calls).toContainEqual({ table: 'ensure_period', op: 'rpc', args: [{ p_budget_id: 'b-me' }] });
  });

  it('still shows Child home when ensure_period fails or the phone drops off', async () => {
    expect(await loadChildHome(fakeDb({ ...noPeriod, ensure_period: { data: null, error: { message: 'no' } } }).db, NOW)).toMatchObject({
      status: 'ok',
    });
    expect(await loadChildHome(fakeDb({ ...noPeriod, ensure_period: 'throw' }).db, NOW)).toMatchObject({ status: 'ok' });
  });

  it('shows Child home, not setup, when the budget may not be edited', async () => {
    const state = await loadChildHome(fakeDb({ ...noPeriod, my_budgets: { data: [budgetRow({ can_edit: false })], error: null } }).db, NOW);
    expect(state).toMatchObject({ status: 'ok' });
  });

  it('fails as a whole when setup is due but its reads fail', async () => {
    expect(await loadChildHome(fakeDb({ ...noPeriod, categories: { data: null, error: { message: 'no' } } }).db, NOW)).toEqual({
      status: 'error',
    });
    expect(await loadChildHome(fakeDb({ ...noPeriod, my_person: { data: null, error: { message: 'no' } } }).db, NOW)).toEqual({
      status: 'error',
    });
  });
});

describe("this month's blocks on Child home (owner, Dec 15)", () => {
  const withMonth: Record<string, Answer> = {
    ...full,
    categories: {
      data: [
        { id: 'c-food', name: 'Food', deleted_at: null, kind: 'expense' },
        { id: 'c-fun', name: 'Fun', deleted_at: null, kind: 'expense' },
      ],
      error: null,
    },
    budget_lines: {
      data: [
        { category_id: 'c-food', planned_amount: '40.00' },
        { category_id: 'c-fun', planned_amount: '20.00' },
      ],
      error: null,
    },
    period_spending: { data: [{ category_id: 'c-food', spent: '12.50' }], error: null },
    period_received: { data: [], error: null },
  };

  it('reads this month as My budget does: categories, plan, spending and received', async () => {
    const { db, calls } = fakeDb(withMonth);
    const state = await loadChildHome(db, NOW);
    expect(state).toMatchObject({
      status: 'ok',
      month: {
        ok: true,
        value: {
          currency: 'CAD',
          period: { id: 'p-dec', startDate: '2026-12-01' },
          timeZone: 'America/Toronto',
          categories: [{ id: 'c-food' }, { id: 'c-fun' }],
        },
      },
    });
    if (state.status !== 'ok' || !state.month.ok) throw new Error('no month');
    expect(state.month.value.lines.get('c-food')).toBe(40);
    expect(state.month.value.spent.get('c-food')).toBe(12.5);
    expect(calls).toContainEqual({ table: 'budget_lines', op: 'eq', args: ['period_id', 'p-dec'] });
    expect(calls).toContainEqual({ table: 'period_spending', op: 'eq', args: ['period_id', 'p-dec'] });
    expect(calls).toContainEqual({ table: 'period_received', op: 'eq', args: ['period_id', 'p-dec'] });
  });

  it('lets the month fail on its own (D-9)', async () => {
    const state = await loadChildHome(fakeDb({ ...withMonth, period_spending: { data: null, error: { message: 'no' } } }).db, NOW);
    expect(state).toMatchObject({ status: 'ok', month: { ok: false }, spending: { ok: true, value: 31.5 } });
  });

  it('shows the month as failed, and the rest of Child home, when this month could not be started', async () => {
    const state = await loadChildHome(fakeDb({ ...withMonth, ensure_period: { data: null, error: { message: 'no' } } }).db, NOW);
    expect(state).toMatchObject({ status: 'ok', month: { ok: false }, spending: { ok: true } });
  });

  it('calls the latest entries "Recently"', () => {
    expect(CHILD_HOME_TEXT.lately).toBe('Recently');
  });

  it('draws the same two blocks as My budget, without the month picker or Edit plan', () => {
    const screen = readFileSync(join(__dirname, '..', 'components', 'ChildHome.tsx'), 'utf8');
    const home = readFileSync(join(__dirname, '..', 'components', 'BudgetHome.tsx'), 'utf8');
    expect(screen).toContain('<LeftToSpendBlock figures={figures} />');
    expect(screen).toContain('<CategoriesCard figures={figures} />');
    expect(home).toContain('<CategoriesCard figures={figures} />');
    expect(screen).not.toContain('PERIOD_TEXT.editPlan');
    expect(screen).not.toContain('PERIOD_TEXT.choosePeriod');
  });
});

describe('"I got it" (S7.2 D-4)', () => {
  const client = (answer: { data: unknown; error: { message?: string } | null } | 'throw') => {
    const calls: unknown[][] = [];
    const db = {
      rpc: (...args: unknown[]) => {
        calls.push(args);
        return answer === 'throw' ? Promise.reject(new Error('offline')) : Promise.resolve(answer);
      },
    } as unknown as ChildHomeClient;
    return { db, calls };
  };

  it('marks the one entry through mark_allowance_received', async () => {
    const { db, calls } = client({ data: { status: 'received', transaction_id: 't1' }, error: null });
    expect(await markReceived(db, 'e1')).toBe(true);
    expect(calls).toEqual([['mark_allowance_received', { p_entry_id: 'e1' }]]);
  });

  it('counts a second tap as done: the database adds nothing the second time', async () => {
    const { db } = client({ data: { status: 'already_received', transaction_id: 't1' }, error: null });
    expect(await markReceived(db, 'e1')).toBe(true);
  });

  it('reports a refusal or a lost connection as not done', async () => {
    expect(await markReceived(client({ data: null, error: { message: 'not_due' } }).db, 'e1')).toBe(false);
    expect(await markReceived(client('throw').db, 'e1')).toBe(false);
    expect(await markReceived(client({ data: { status: 'odd' }, error: null }).db, 'e1')).toBe(false);
  });
});

describe('loading Answers (DIP-S7.5 B-1)', () => {
  it('reads the answers with the parent names', async () => {
    const { db } = fakeDb({
      ...full,
      purchase_requests: {
        data: [{ id: 'r1', description: 'Comic book', amount: '6.50', status: 'approved', decided_by: 'p-dad' }],
        error: null,
      },
    });
    const state = await loadChildHome(db, NOW);
    expect(state).toMatchObject({ status: 'ok', answers: { ok: true, value: [{ id: 'r1', yes: true }] } });
    if (state.status === 'ok' && state.answers.ok) expect(state.answers.value[0]?.text).toMatch(/^Dad said yes to Comic book, /);
  });

  it('fails only the Answers part when its read fails', async () => {
    const { db } = fakeDb({ ...full, purchase_requests: { data: null, error: { message: 'offline' } } });
    expect(await loadChildHome(db, NOW)).toMatchObject({ status: 'ok', answers: { ok: false }, spending: { ok: true } });
  });
});
