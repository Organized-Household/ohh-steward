import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  addGoal,
  changeGoal,
  changeGoalMove,
  goalDateProblem,
  goalEntryMessage,
  goalEntryProblem,
  noteToSend,
  setGoalMoveDeleted,
  addMonths,
  amountFrom,
  canStepEarlier,
  GOAL_MESSAGES,
  GOAL_TEXT,
  goalHref,
  goalsHref,
  savedPercent,
  targetText,
  loadGoal,
  loadGoals,
  loadNewGoal,
  longDate,
  moveMessage,
  moveMoney,
  moveProblem,
  newGoalHref,
  progress,
  progressLine,
  sortGoals,
  sortMoveAccounts,
  stepTargetDate,
  targetDateLine,
  targetFrom,
  type Goal,
  type GoalsClient,
} from './goals';

// DIP-S6.8 D-6, D-9. The database is the real gate (pgTAP s6_8); these cover every decision the phone makes.
type Answer = { data: unknown; error: { code?: string; message?: string } | null } | 'throw';
type Call = { table: string; op: string; args: unknown[] };

/** Answers by "table:columns" first, then by table, so two reads of one table can differ. */
function fakeDb(answers: Record<string, Answer>) {
  const calls: Call[] = [];
  const reply = async (...keys: string[]) => {
    const key = keys.find((k) => k in answers);
    const answer = (key ? answers[key] : undefined) ?? { data: [], error: null };
    if (answer === 'throw') throw new Error('offline');
    return answer;
  };
  const query = (table: string, columns: string) => {
    const q = {
      eq: (c: string, v: string) => (calls.push({ table, op: 'eq', args: [c, v] }), q),
      in: (c: string, v: readonly string[]) => (calls.push({ table, op: 'in', args: [c, v] }), q),
      is: (c: string, v: null) => (calls.push({ table, op: 'is', args: [c, v] }), q),
      order: (c: string, o: unknown) => (calls.push({ table, op: 'order', args: [c, o] }), q),
      limit: (n: number) => (calls.push({ table, op: 'limit', args: [n] }), q),
      then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => reply(`${table}:${columns}`, table).then(ok, bad),
    };
    return q;
  };
  const db = {
    rpc: (fn: string, args?: unknown) => (calls.push({ table: fn, op: 'rpc', args: [args] }), reply(fn)),
    from: (table: string) => ({
      select: (columns: string) => (calls.push({ table, op: 'select', args: [columns] }), query(table, columns)),
      insert: (values: unknown) => ({
        select: (columns: string) => (calls.push({ table, op: 'insert', args: [values, columns] }), reply(`${table}:insert`)),
      }),
      update: (values: unknown) => {
        calls.push({ table, op: 'update', args: [values] });
        const u = {
          eq: (c: string, v: string) => (calls.push({ table, op: 'eq', args: [c, v] }), u),
          select: (columns: string) => (calls.push({ table, op: 'select', args: [columns] }), reply(`${table}:update`)),
        };
        return u;
      },
    }),
  } as unknown as GoalsClient;
  return { db, calls };
}

const budgetRow = (over: Record<string, unknown> = {}) => ({
  id: 'b-me',
  kind: 'personal',
  name: 'Kit',
  owner_display_name: 'Kit',
  owner_role: 'child',
  is_mine: true,
  currency: 'CAD',
  archived_at: null,
  can_edit: true,
  ...over,
});
const GOAL_COLUMNS = 'id, household_id, budget_id, name, currency, opening_balance, target_amount, target_date, created_at';
const ACCOUNT_COLUMNS = 'id, name, opening_balance, is_main_spending';
const goalRow = (over: Record<string, unknown> = {}) => ({
  id: 'g1',
  household_id: 'h1',
  budget_id: 'b-me',
  name: 'New bike',
  currency: 'CAD',
  opening_balance: 0,
  target_amount: '150.00',
  target_date: null,
  created_at: '2026-12-13T15:00:00Z',
  ...over,
});
const goal = (over: Partial<Goal> = {}): Goal => ({
  id: 'g1',
  householdId: 'h1',
  budgetId: 'b-me',
  name: 'New bike',
  currency: 'CAD',
  target: 150,
  targetDate: null,
  openingBalance: 0,
  balance: 86,
  createdAt: '2026-12-13T15:00:00Z',
  ...over,
});
const budget = {
  id: 'b-me',
  kind: 'personal' as const,
  name: 'Kit',
  ownerName: 'Kit',
  ownerRole: 'child' as const,
  isMine: true,
  currency: 'CAD',
  archivedAt: null,
  canEdit: true,
};

describe('rules', () => {
  it('reads a target and an amount: above 0, up to 1,000,000, 2 decimals', () => {
    expect(targetFrom('150')).toEqual({ ok: true, value: 150 });
    expect(targetFrom('150,5')).toEqual({ ok: true, value: 150.5 });
    expect(targetFrom('0')).toEqual({ ok: false, message: GOAL_MESSAGES.targetRange });
    expect(targetFrom('')).toEqual({ ok: false, message: GOAL_MESSAGES.targetFormat });
    expect(targetFrom('1000000.01')).toEqual({ ok: false, message: GOAL_MESSAGES.targetRange });
    expect(amountFrom('8.50')).toEqual({ ok: true, value: 8.5 });
    expect(amountFrom('-8')).toEqual({ ok: false, message: GOAL_MESSAGES.amountFormat });
    expect(amountFrom('0.00')).toEqual({ ok: false, message: GOAL_MESSAGES.amountRange });
  });
  it('works out progress, capped at full (AC3)', () => {
    expect(progress(86, 150)).toEqual({ share: 86 / 150, left: 64, reached: false });
    expect(progress(150, 150)).toEqual({ share: 1, left: 0, reached: true });
    expect(progress(200, 150)).toEqual({ share: 1, left: 0, reached: true });
    expect(progress(-5, 150).share).toBe(0);
    expect(progress(149.99, 150).reached).toBe(false);
  });
  it('shows the saved percent in the ring, rounded down until reached', () => {
    expect(savedPercent(37.5, 150)).toBe('25%');
    expect(savedPercent(0, 150)).toBe('0%');
    expect(savedPercent(149.99, 150)).toBe('99%');
    expect(savedPercent(150, 150)).toBe('100%');
    expect(savedPercent(200, 150)).toBe('100%');
    expect(savedPercent(-5, 150)).toBe('0%');
    expect(savedPercent(29, 100)).toBe('29%');
    expect(savedPercent(43.5, 150)).toBe('29%');
    expect(savedPercent(57, 100)).toBe('57%');
    expect(savedPercent(14.5, 50)).toBe('29%');
    expect(savedPercent(10, 0)).toBe('0%');
  });
  it('puts the percent in the middle of the Goal screen ring', () => {
    const screen = readFileSync(new URL('../app/(app)/goal.tsx', import.meta.url), 'utf8');
    expect(screen).toContain('label={savedPercent(goal.balance, goal.target)}');
    const ring = readFileSync(new URL('../components/GoalBar.tsx', import.meta.url), 'utf8');
    expect(ring).toContain('<Text variant="title" align="center">');
  });
  it('says what is left, or that the goal is reached', () => {
    expect(progressLine(goal())).toMatch(/64\.00 to go$/);
    expect(progressLine(goal({ balance: 150 }))).toBe(GOAL_TEXT.reachedLine);
  });
  it('steps the date by month, never before today (D-2)', () => {
    expect(addMonths('2026-12-13', 1)).toBe('2027-01-13');
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2027-03-31', -1)).toBe('2027-02-28');
    expect(stepTargetDate('2027-01-13', -1, '2026-12-13')).toBe('2026-12-13');
    expect(stepTargetDate('2027-01-13', -1, '2026-12-14')).toBe('2027-01-13');
    expect(stepTargetDate('2027-01-13', 1, '2026-12-13')).toBe('2027-02-13');
    expect(canStepEarlier('2027-01-13', '2026-12-13')).toBe(true);
    expect(canStepEarlier('2027-01-13', '2026-12-14')).toBe(false);
  });
  it('writes the date with the month in full', () => {
    expect(longDate('2027-03-13', 'en-US')).toBe('March 13, 2027');
    expect(targetDateLine('2027-03-13', 'en-US')).toBe('By March 13, 2027');
    expect(longDate('soon')).toBe('soon');
  });
  it('lists goals not reached first, then by name (B-4)', () => {
    const list = [
      goal({ id: 'a', name: 'zoo', balance: 10 }),
      goal({ id: 'b', name: 'Apple', balance: 150 }),
      goal({ id: 'c', name: 'bike', balance: 0 }),
    ];
    expect(sortGoals(list).map((g) => g.id)).toEqual(['c', 'a', 'b']);
  });
  it('offers the main spending account first, then by name (B-2)', () => {
    const list = [
      { id: 'p', name: 'Piggy', balance: 5, isMainSpending: false },
      { id: 'a', name: 'allowance jar', balance: 1, isMainSpending: false },
      { id: 'w', name: 'Wallet', balance: 30, isMainSpending: true },
    ];
    expect(sortMoveAccounts(list).map((a) => a.id)).toEqual(['w', 'a', 'p']);
  });
  it('refuses a take-out larger than the goal on the phone first (AC4)', () => {
    expect(moveProblem('out', 86.01, goal())).toMatch(/You can't take out more than this goal has: .*86\.00\.$/);
    expect(moveProblem('out', 86, goal())).toBeNull();
    expect(moveProblem('in', 5000, goal())).toBeNull();
  });
  it('says what the database refused', () => {
    expect(moveMessage({ code: 'P0001', message: 'goal_balance_too_low' }, goal())).toMatch(/86\.00\.$/);
    expect(moveMessage({ code: '42501', message: 'not_allowed' }, goal())).toBe(GOAL_MESSAGES.notAllowed);
    expect(moveMessage({ code: 'P0001', message: 'budget_unavailable' }, goal())).toBe(GOAL_MESSAGES.gone);
    expect(moveMessage({ code: 'P0001', message: 'account_unavailable' }, goal())).toBe(GOAL_MESSAGES.gone);
    expect(moveMessage({ message: 'network' }, goal())).toBe(GOAL_MESSAGES.failed);
  });
  it('builds addresses with the id encoded', () => {
    expect(goalHref('g 1')).toBe('/goal?id=g%201');
    expect(newGoalHref('b-me')).toBe('/new-goal?budget=b-me');
    expect(goalsHref('b-me')).toBe('/goals?budget=b-me');
  });
});

describe('loadGoals', () => {
  const base = {
    my_budgets: { data: [budgetRow(), budgetRow({ id: 'b-dad', is_mine: false, can_edit: false, owner_display_name: 'Dad' })], error: null },
    balance_records: { data: [goalRow(), goalRow({ id: 'g2', name: 'Game', target_amount: 60 })], error: null },
    balance_record_totals: {
      data: [
        { balance_record_id: 'g1', current_balance: '86.00' },
        { balance_record_id: 'g2', current_balance: 60 },
      ],
      error: null,
    },
  };
  it('reads one budget’s live goals with their balances, sorted (D-1)', async () => {
    const { db, calls } = fakeDb(base);
    const list = await loadGoals(db, null);
    expect(list.status).toBe('ok');
    if (list.status !== 'ok') return;
    expect(list.budget.id).toBe('b-me');
    expect(list.canEdit).toBe(true);
    expect(list.goals.map((g) => [g.id, g.balance, g.target])).toEqual([
      ['g1', 86, 150],
      ['g2', 60, 60],
    ]);
    expect(calls).toContainEqual({ table: 'balance_records', op: 'eq', args: ['kind', 'goal'] });
    expect(calls).toContainEqual({ table: 'balance_records', op: 'is', args: ['archived_at', null] });
    expect(calls).toContainEqual({ table: 'balance_records', op: 'is', args: ['deleted_at', null] });
  });
  it('shows another budget read-only to someone who can only view it', async () => {
    const { db, calls } = fakeDb(base);
    const list = await loadGoals(db, 'b-dad');
    expect(list.status === 'ok' && [list.budget.id, list.canEdit]).toEqual(['b-dad', false]);
    expect(calls).toContainEqual({ table: 'balance_records', op: 'eq', args: ['budget_id', 'b-dad'] });
  });
  it('says when there is no budget, and when anything can’t be read', async () => {
    expect((await loadGoals(fakeDb({ ...base, my_budgets: { data: [], error: null } }).db, null)).status).toBe('no-budget');
    expect((await loadGoals(fakeDb({ ...base, balance_records: { data: null, error: { code: 'x' } } }).db, null)).status).toBe('error');
    expect((await loadGoals(fakeDb({ ...base, balance_records: { data: [goalRow({ target_amount: 'x' })], error: null } }).db, null)).status).toBe(
      'error',
    );
    expect((await loadGoals(fakeDb({ ...base, balance_record_totals: { data: null, error: { code: 'x' } } }).db, null)).status).toBe('error');
    expect((await loadGoals(fakeDb({ ...base, my_budgets: 'throw' }).db, null)).status).toBe('error');
  });
});

describe('loadGoal', () => {
  const base = {
    my_budgets: { data: [budgetRow()], error: null },
    [`balance_records:${GOAL_COLUMNS}`]: { data: [goalRow({ target_date: '2027-03-13' })], error: null },
    [`balance_records:${ACCOUNT_COLUMNS}`]: {
      data: [
        { id: 'a2', name: 'Piggy', opening_balance: 5, is_main_spending: false },
        { id: 'a1', name: 'Wallet', opening_balance: 100, is_main_spending: true },
      ],
      error: null,
    },
    balance_record_totals: {
      data: [
        { balance_record_id: 'g1', current_balance: 86 },
        { balance_record_id: 'a1', current_balance: 14 },
      ],
      error: null,
    },
    transactions: {
      data: [
        { id: 't1', description: 'Put in from Wallet', occurred_on: '2026-12-13', direction: 'income', amount: '86.00', transfer_id: 'x1' },
        { id: 't2', description: 'Leftover from November', occurred_on: '2026-12-01', direction: 'income', amount: '5.00', transfer_id: 'x2' },
      ],
      error: null,
    },
    leftover_moves: { data: [{ transfer_id: 'x2' }], error: null },
    households: { data: [{ id: 'h1', time_zone: 'America/Toronto' }], error: null },
  } as Record<string, Answer>;
  it('reads the goal, where money can come from, and the latest entries (D-3)', async () => {
    const { db, calls } = fakeDb(base);
    const detail = await loadGoal(db, 'g1', new Date('2026-12-14T03:00:00Z'));
    expect(detail.status).toBe('ok');
    if (detail.status !== 'ok') return;
    expect([detail.goal.balance, detail.goal.targetDate, detail.canEdit, detail.today]).toEqual([86, '2027-03-13', true, '2026-12-13']);
    expect(detail.accounts.map((a) => [a.id, a.balance])).toEqual([
      ['a1', 14],
      ['a2', 5],
    ]);
    expect(detail.history).toEqual([
      { id: 't1', description: 'Put in from Wallet', occurredOn: '2026-12-13', moneyIn: true, amount: 86, transferId: 'x1', editable: true },
      { id: 't2', description: 'Leftover from November', occurredOn: '2026-12-01', moneyIn: true, amount: 5, transferId: 'x2', editable: false },
    ]);
    expect(detail.firstDay).toBe('2026-12-13');
    expect(calls).toContainEqual({ table: 'leftover_moves', op: 'in', args: ['transfer_id', ['x1', 'x2']] });
    expect(calls).toContainEqual({ table: 'balance_records', op: 'in', args: ['kind', ['account', 'savings']] });
    expect(calls).toContainEqual({ table: 'transactions', op: 'eq', args: ['balance_record_id', 'g1'] });
    expect(calls).toContainEqual({ table: 'transactions', op: 'limit', args: [20] });
  });
  it('is read-only where the person can only view the budget', async () => {
    const { db } = fakeDb({ ...base, my_budgets: { data: [budgetRow({ can_edit: false })], error: null } });
    const detail = await loadGoal(db, 'g1');
    expect(detail.status === 'ok' && detail.canEdit).toBe(false);
  });
  it('says the goal isn’t available when it can’t be found or seen (D-7)', async () => {
    expect((await loadGoal(fakeDb(base).db, '')).status).toBe('unavailable');
    expect((await loadGoal(fakeDb({ ...base, [`balance_records:${GOAL_COLUMNS}`]: { data: [], error: null } }).db, 'g1')).status).toBe(
      'unavailable',
    );
    expect((await loadGoal(fakeDb({ ...base, my_budgets: { data: [], error: null } }).db, 'g1')).status).toBe('unavailable');
  });
  it('leaves an entry that isn’t a move untappable, and asks about leftovers only for moves (STEW-167 D-2)', async () => {
    const plain = { id: 't3', description: 'Opening', occurred_on: '2026-12-13', direction: 'income', amount: '1.00', transfer_id: null };
    const { db, calls } = fakeDb({ ...base, transactions: { data: [plain], error: null } });
    const detail = await loadGoal(db, 'g1');
    expect(detail.status === 'ok' && detail.history.map((e) => [e.transferId, e.editable])).toEqual([[null, false]]);
    expect(calls.some((c) => c.table === 'leftover_moves')).toBe(false);
  });
  it('is an error when anything can’t be read', async () => {
    expect((await loadGoal(fakeDb({ ...base, leftover_moves: { data: null, error: { code: 'x' } } }).db, 'g1')).status).toBe('error');
    expect((await loadGoal(fakeDb({ ...base, transactions: { data: null, error: { code: 'x' } } }).db, 'g1')).status).toBe('error');
    expect((await loadGoal(fakeDb({ ...base, [`balance_records:${ACCOUNT_COLUMNS}`]: { data: null, error: { code: 'x' } } }).db, 'g1')).status).toBe(
      'error',
    );
    expect((await loadGoal(fakeDb({ ...base, my_budgets: 'throw' }).db, 'g1')).status).toBe('error');
  });
});

describe('loadNewGoal', () => {
  const base = {
    my_budgets: { data: [budgetRow(), budgetRow({ id: 'b-dad', is_mine: false, can_edit: false })], error: null },
    households: { data: [{ id: 'h1', time_zone: 'America/Toronto' }], error: null },
  };
  it('gives the budget, the household and today in the household’s time zone', async () => {
    const state = await loadNewGoal(fakeDb(base).db, 'b-me', new Date('2026-12-14T03:00:00Z'));
    expect(state).toMatchObject({ status: 'ok', householdId: 'h1', today: '2026-12-13' });
  });
  it('turns away a budget the person can’t edit or doesn’t name', async () => {
    expect((await loadNewGoal(fakeDb(base).db, 'b-dad')).status).toBe('not-allowed');
    expect((await loadNewGoal(fakeDb(base).db, null)).status).toBe('not-allowed');
    expect((await loadNewGoal(fakeDb({ ...base, my_budgets: { data: null, error: { code: 'x' } } }).db, 'b-me')).status).toBe('error');
  });
});

describe('addGoal (AC1)', () => {
  it('checks the form before saving', async () => {
    const { db, calls } = fakeDb({});
    expect(await addGoal(db, 'h1', budget, { name: ' ', target: '150', date: null })).toMatchObject({ ok: false });
    expect(await addGoal(db, 'h1', budget, { name: 'Bike', target: '0', date: null })).toEqual({
      ok: false,
      message: GOAL_MESSAGES.targetRange,
    });
    expect(await addGoal(db, 'h1', { ...budget, canEdit: false }, { name: 'Bike', target: '150', date: null })).toEqual({
      ok: false,
      message: GOAL_MESSAGES.notAllowed,
    });
    expect(calls.filter((c) => c.op === 'insert')).toEqual([]);
  });
  it('adds a goal with its target and date, and nothing in it yet', async () => {
    const { db, calls } = fakeDb({ 'balance_records:insert': { data: [{ id: 'g9' }], error: null } });
    expect(await addGoal(db, 'h1', budget, { name: '  New bike ', target: '150', date: '2027-03-13' })).toEqual({ ok: true, id: 'g9' });
    expect(calls).toContainEqual({
      table: 'balance_records',
      op: 'insert',
      args: [
        {
          household_id: 'h1',
          budget_id: 'b-me',
          kind: 'goal',
          name: 'New bike',
          currency: 'CAD',
          target_amount: 150,
          target_date: '2027-03-13',
        },
        'id',
      ],
    });
  });
  it('says what went wrong', async () => {
    const refused = fakeDb({ 'balance_records:insert': { data: null, error: { code: '42501' } } }).db;
    expect(await addGoal(refused, 'h1', budget, { name: 'Bike', target: '150', date: null })).toEqual({
      ok: false,
      message: GOAL_MESSAGES.notAllowed,
    });
    const offline = fakeDb({ 'balance_records:insert': 'throw' }).db;
    expect(await addGoal(offline, 'h1', budget, { name: 'Bike', target: '150', date: null })).toEqual({
      ok: false,
      message: GOAL_MESSAGES.failed,
    });
    expect(await addGoal(offline, null, budget, { name: 'Bike', target: '150', date: null })).toEqual({
      ok: false,
      message: GOAL_MESSAGES.failed,
    });
  });
});

describe('moveMoney (AC2, AC4)', () => {
  it('moves money through the database function', async () => {
    const { db, calls } = fakeDb({ move_goal_money: { data: 't1', error: null } });
    expect(await moveMoney(db, goal(), 'a1', '8', 'in')).toEqual({ ok: true, message: GOAL_MESSAGES.putIn });
    expect(calls).toContainEqual({
      table: 'move_goal_money',
      op: 'rpc',
      args: [{ p_goal_id: 'g1', p_account_id: 'a1', p_amount: 8, p_direction: 'in' }],
    });
    expect(await moveMoney(db, goal(), 'a1', '86', 'out')).toEqual({ ok: true, message: GOAL_MESSAGES.takenOut });
  });
  it('checks before calling: amount, account, and no more out than the goal has', async () => {
    const { db, calls } = fakeDb({});
    expect(await moveMoney(db, goal(), 'a1', 'x', 'in')).toEqual({ ok: false, message: GOAL_MESSAGES.amountFormat });
    expect(await moveMoney(db, goal(), null, '8', 'in')).toEqual({ ok: false, message: GOAL_MESSAGES.pickAccount });
    expect((await moveMoney(db, goal(), 'a1', '86.01', 'out')).ok).toBe(false);
    expect(calls).toEqual([]);
  });
  it('says what the database refused', async () => {
    const low = fakeDb({ move_goal_money: { data: null, error: { code: 'P0001', message: 'goal_balance_too_low' } } }).db;
    expect((await moveMoney(low, goal({ balance: 200 }), 'a1', '100', 'out')).ok).toBe(false);
    const offline = fakeDb({ move_goal_money: 'throw' }).db;
    expect(await moveMoney(offline, goal(), 'a1', '8', 'in')).toEqual({ ok: false, message: GOAL_MESSAGES.failed });
  });
});

describe('changeGoal (STEW-158, STEW-166)', () => {
  const today = '2026-12-16';
  const goal = { id: 'g1', targetDate: '2027-03-13' };
  const edit = { name: '  Bigger bike ', target: '250.5', date: '2027-03-13' };
  it('checks the form and who may change it before saving', async () => {
    const { db, calls } = fakeDb({});
    expect((await changeGoal(db, goal, true, { ...edit, name: ' ' }, today)).ok).toBe(false);
    expect(await changeGoal(db, goal, true, { ...edit, target: '0' }, today)).toEqual({
      ok: false,
      message: GOAL_MESSAGES.targetRange,
    });
    expect(await changeGoal(db, goal, true, { ...edit, date: '2026-12-15' }, today)).toEqual({
      ok: false,
      message: GOAL_MESSAGES.datePast,
    });
    expect(await changeGoal(db, goal, false, edit, today)).toEqual({ ok: false, message: GOAL_MESSAGES.notAllowed });
    expect(calls.filter((c) => c.op === 'update')).toEqual([]);
  });
  it('saves the trimmed name, the new target and the date on that goal only', async () => {
    const { db, calls } = fakeDb({ 'balance_records:update': { data: [{ id: 'g1' }], error: null } });
    expect(await changeGoal(db, goal, true, { ...edit, date: '2027-06-01' }, today)).toEqual({ ok: true, message: GOAL_MESSAGES.changed });
    expect(calls).toEqual([
      { table: 'balance_records', op: 'update', args: [{ name: 'Bigger bike', target_amount: 250.5, target_date: '2027-06-01' }] },
      { table: 'balance_records', op: 'eq', args: ['id', 'g1'] },
      { table: 'balance_records', op: 'eq', args: ['kind', 'goal'] },
      { table: 'balance_records', op: 'select', args: ['id'] },
    ]);
  });
  it('can clear the date, set one on a goal without one, or keep one that has passed', async () => {
    const saved = { 'balance_records:update': { data: [{ id: 'g1' }], error: null } } as Record<string, Answer>;
    const cleared = fakeDb(saved);
    expect((await changeGoal(cleared.db, goal, true, { ...edit, date: null }, today)).ok).toBe(true);
    expect(cleared.calls[0]?.args[0]).toMatchObject({ target_date: null });
    const set = fakeDb(saved);
    expect((await changeGoal(set.db, { id: 'g1', targetDate: null }, true, { ...edit, date: today }, today)).ok).toBe(true);
    expect(set.calls[0]?.args[0]).toMatchObject({ target_date: today });
    const kept = fakeDb(saved);
    expect((await changeGoal(kept.db, { id: 'g1', targetDate: '2026-11-30' }, true, { ...edit, date: '2026-11-30' }, today)).ok).toBe(true);
  });
  it('allows no date, the current date, or a real day from today on', () => {
    expect(goalDateProblem(null, '2026-01-01', today)).toBeNull();
    expect(goalDateProblem('2026-01-01', '2026-01-01', today)).toBeNull();
    expect(goalDateProblem(today, null, today)).toBeNull();
    expect(goalDateProblem('2026-12-15', null, today)).toBe(GOAL_MESSAGES.datePast);
    expect(goalDateProblem('2027-02-30', null, today)).toBe(GOAL_MESSAGES.datePast);
    expect(goalDateProblem('soon', null, today)).toBe(GOAL_MESSAGES.datePast);
  });
  it('says no when the database saves nothing or refuses', async () => {
    const none = fakeDb({ 'balance_records:update': { data: [], error: null } }).db;
    expect(await changeGoal(none, goal, true, edit, today)).toEqual({ ok: false, message: GOAL_MESSAGES.notAllowed });
    const refused = fakeDb({ 'balance_records:update': { data: null, error: { code: '42501' } } }).db;
    expect(await changeGoal(refused, goal, true, edit, today)).toEqual({ ok: false, message: GOAL_MESSAGES.notAllowed });
    const broken = fakeDb({ 'balance_records:update': { data: null, error: { code: '23514' } } }).db;
    expect(await changeGoal(broken, goal, true, edit, today)).toEqual({ ok: false, message: GOAL_MESSAGES.failed });
    const offline = fakeDb({ 'balance_records:update': 'throw' }).db;
    expect(await changeGoal(offline, goal, true, edit, today)).toEqual({ ok: false, message: GOAL_MESSAGES.failed });
  });
  it('starts the form with the target as typed', () => {
    expect(targetText(150)).toBe('150');
    expect(targetText(150.5)).toBe('150.50');
  });
});

describe('changing or deleting a goal entry (STEW-167)', () => {
  const today = '2026-12-16';
  const firstDay = '2026-12-01';
  const entry = { transferId: 'x1', editable: true, description: 'Put in from Wallet' };
  const edit = { amount: '25', date: '2026-12-10', note: 'Put in from Wallet' };
  it('changes both halves through the database function, keeping the description when the note is unchanged', async () => {
    const { db, calls } = fakeDb({ change_goal_move: { data: 'x1', error: null } });
    expect(await changeGoalMove(db, entry, true, edit, firstDay, today)).toEqual({ ok: true, message: GOAL_MESSAGES.entryChanged });
    expect(calls).toEqual([
      { table: 'change_goal_move', op: 'rpc', args: [{ p_transfer_id: 'x1', p_amount: 25, p_occurred_on: '2026-12-10', p_note: null }] },
    ]);
  });
  it('sends a new note, or an empty one to put back the automatic text (D-5)', () => {
    expect(noteToSend(' Put in from Wallet ', 'Put in from Wallet')).toBeNull();
    expect(noteToSend('  Birthday money ', 'Put in from Wallet')).toBe('Birthday money');
    expect(noteToSend('   ', 'Birthday money')).toBe('');
  });
  it('checks the amount, a day from the goal’s first day to today, and the note before calling', async () => {
    const { db, calls } = fakeDb({});
    expect(goalEntryProblem(entry, { ...edit, amount: 'x' }, firstDay, today)).toEqual({ ok: false, message: GOAL_MESSAGES.amountFormat });
    expect(goalEntryProblem(entry, { ...edit, amount: '0' }, firstDay, today)).toEqual({ ok: false, message: GOAL_MESSAGES.amountRange });
    expect(goalEntryProblem(entry, { ...edit, date: '2026-12-17' }, firstDay, today)).toEqual({ ok: false, message: GOAL_MESSAGES.entryDate });
    expect(goalEntryProblem(entry, { ...edit, date: '2026-11-30' }, firstDay, today)).toEqual({ ok: false, message: GOAL_MESSAGES.entryDate });
    expect(goalEntryProblem(entry, { ...edit, date: '2026-02-30' }, '2026-01-01', today)).toEqual({ ok: false, message: GOAL_MESSAGES.entryDate });
    expect(goalEntryProblem(entry, { ...edit, note: 'x'.repeat(121) }, firstDay, today)).toEqual({ ok: false, message: GOAL_MESSAGES.noteLong });
    expect(goalEntryProblem(entry, { ...edit, date: firstDay }, firstDay, today).ok).toBe(true);
    expect(goalEntryProblem(entry, { ...edit, date: today }, firstDay, today).ok).toBe(true);
    expect(await changeGoalMove(db, entry, false, edit, firstDay, today)).toEqual({ ok: false, message: GOAL_MESSAGES.notAllowed });
    expect(await changeGoalMove(db, { ...entry, editable: false }, true, edit, firstDay, today)).toEqual({ ok: false, message: GOAL_MESSAGES.entryGone });
    expect(await changeGoalMove(db, { ...entry, transferId: null }, true, edit, firstDay, today)).toEqual({ ok: false, message: GOAL_MESSAGES.entryGone });
    expect(calls).toEqual([]);
  });
  it('deletes both halves, and brings them back with Undo', async () => {
    const { db, calls } = fakeDb({ set_goal_move_deleted: { data: 'x1', error: null } });
    expect(await setGoalMoveDeleted(db, 'x1', true, true)).toEqual({ ok: true, message: GOAL_MESSAGES.entryDeleted });
    expect(await setGoalMoveDeleted(db, 'x1', true, false)).toEqual({ ok: true, message: GOAL_MESSAGES.entryBack });
    expect(calls.map((c) => c.args[0])).toEqual([
      { p_transfer_id: 'x1', p_deleted: true },
      { p_transfer_id: 'x1', p_deleted: false },
    ]);
    expect(await setGoalMoveDeleted(db, null, true, true)).toEqual({ ok: false, message: GOAL_MESSAGES.entryGone });
    expect(await setGoalMoveDeleted(db, 'x1', false, true)).toEqual({ ok: false, message: GOAL_MESSAGES.notAllowed });
    expect(calls).toHaveLength(2);
  });
  it('puts each refusal in plain words (D-9)', async () => {
    const cases: [{ code?: string; message?: string }, string][] = [
      [{ code: '42501', message: 'not_allowed' }, GOAL_MESSAGES.notAllowed],
      [{ code: 'P0001', message: 'goal_balance_too_low' }, GOAL_MESSAGES.belowZero],
      [{ code: 'P0001', message: 'move_unavailable' }, GOAL_MESSAGES.entryGone],
      [{ code: 'P0001', message: 'budget_unavailable' }, GOAL_MESSAGES.gone],
      [{ code: 'P0001', message: 'goal_unavailable' }, GOAL_MESSAGES.gone],
      [{ code: 'P0001', message: 'account_unavailable' }, GOAL_MESSAGES.gone],
      [{ code: 'P0001', message: 'amount_invalid' }, GOAL_MESSAGES.amountRange],
      [{ code: 'P0001', message: 'date_invalid' }, GOAL_MESSAGES.entryDate],
      [{ code: 'P0001', message: 'note_invalid' }, GOAL_MESSAGES.noteLong],
      [{ code: '08006' }, GOAL_MESSAGES.failed],
    ];
    for (const [error, text] of cases) expect(goalEntryMessage(error)).toBe(text);
    const refused = fakeDb({ set_goal_move_deleted: { data: null, error: { code: 'P0001', message: 'goal_balance_too_low' } } }).db;
    expect(await setGoalMoveDeleted(refused, 'x1', true, true)).toEqual({ ok: false, message: GOAL_MESSAGES.belowZero });
    const offline = fakeDb({ change_goal_move: 'throw' }).db;
    expect(await changeGoalMove(offline, entry, true, edit, firstDay, today)).toEqual({ ok: false, message: GOAL_MESSAGES.failed });
  });
});
