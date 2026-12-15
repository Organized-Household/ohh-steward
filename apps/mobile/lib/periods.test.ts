import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  linesFrom,
  loadBudgetHome,
  loadPlan,
  messageFor,
  PERIOD_MESSAGES,
  PERIOD_TEXT,
  periodLabel,
  planRows,
  planTotal,
  savePlan,
  setUpBudget,
  setupSteps,
  setupView,
  sortPeriods,
  stepPeriod,
  typedFrom,
  type CategoryRef,
  type Period,
  type PeriodsClient,
} from './periods';

// DIP-S6.5 D-8. The database is the real gate (pgTAP s6_5); these cover every decision the phone makes.
type Answer = { data: unknown; error: { code?: string; message?: string } | null } | 'throw';
type Call = { table: string; op: string; args: unknown[] };

/** A fake client: each table (and each rpc) answers from `answers`; every call is recorded. */
function fakeDb(answers: Record<string, Answer>) {
  const calls: Call[] = [];
  const reply = async (key: string) => {
    const answer = answers[key] ?? { data: [], error: null };
    if (answer === 'throw') throw new Error('offline');
    return answer;
  };
  type Q = ReturnType<PeriodsClient['from']>['select'] extends (c: string) => infer R ? R : never;
  const query = (table: string): Q => {
    const q: Q = {
      eq: (c, v) => (calls.push({ table, op: 'eq', args: [c, v] }), q),
      in: (c, v) => (calls.push({ table, op: 'in', args: [c, [...v]] }), q),
      is: (c, v) => (calls.push({ table, op: 'is', args: [c, v] }), q),
      then: (ok, bad) => reply(table).then(ok, bad),
    };
    return q;
  };
  const db = {
    rpc: (fn: string, args?: unknown) => (calls.push({ table: fn, op: 'rpc', args: [args] }), reply(fn)),
    from: (table: string) => ({
      select: (columns: string) => (calls.push({ table, op: 'select', args: [columns] }), query(table)),
    }),
  } as unknown as PeriodsClient;
  return { db, calls };
}

const budgetRow = (over: Record<string, unknown> = {}) => ({
  id: 'b-me',
  kind: 'personal',
  name: 'Avery',
  owner_display_name: 'Avery',
  owner_role: 'parent',
  is_mine: true,
  currency: 'CAD',
  archived_at: null,
  can_edit: true,
  ...over,
});
const periodRow = (id: string, start: string, end: string) => ({ id, start_date: start, end_date: end });
const p = (id: string, startDate: string): Period => ({ id, startDate, endDate: startDate });
const cat = (id: string, name: string, deleted = false): CategoryRef => ({ id, name, deleted });

describe('periodLabel', () => {
  it('names the month and year', () => {
    expect(periodLabel('2026-12-01', 'en-CA')).toBe('December 2026');
    expect(periodLabel('2027-01-01', 'en-CA')).toBe('January 2027');
  });
  it('shows the raw value when it is not a date', () => {
    expect(periodLabel('soon', 'en-CA')).toBe('soon');
  });
});

describe('sortPeriods and stepPeriod', () => {
  const periods = [p('oct', '2026-10-01'), p('dec', '2026-12-01'), p('nov', '2026-11-01')];
  it('lists newest first', () => {
    expect(sortPeriods(periods).map((x) => x.id)).toEqual(['dec', 'nov', 'oct']);
  });
  it('steps to the month before and after', () => {
    expect(stepPeriod(periods, 'nov', -1)).toBe('oct');
    expect(stepPeriod(periods, 'nov', 1)).toBe('dec');
  });
  it('stops at either end and for an unknown period', () => {
    expect(stepPeriod(periods, 'oct', -1)).toBeNull();
    expect(stepPeriod(periods, 'dec', 1)).toBeNull();
    expect(stepPeriod(periods, 'x', 1)).toBeNull();
  });
});

describe('planRows and planTotal', () => {
  const categories = [cat('c2', 'Groceries'), cat('c1', 'Bills'), cat('c3', 'Old', true), cat('c4', 'Gone', true)];
  it('lists live categories by name, then deleted ones that still have a line', () => {
    const rows = planRows(categories, new Map([['c3', 5], ['c2', 100]]));
    expect(rows).toEqual([
      { categoryId: 'c1', name: 'Bills', amount: null },
      { categoryId: 'c2', name: 'Groceries', amount: 100 },
      { categoryId: 'c3', name: 'Old', amount: 5 },
    ]);
  });
  it('adds to the cent', () => {
    expect(planTotal(new Map([['a', 0.1], ['b', 0.2], ['c', 10]]))).toBe(10.3);
    expect(planTotal(new Map())).toBe(0);
  });
});

describe('setupSteps', () => {
  it('a parent with nothing yet adds categories first', () => {
    expect(setupSteps({ liveCategories: 0, hasAccount: false, isParent: true })).toEqual({
      categories: 'todo',
      account: 'waiting',
      amounts: 'waiting',
    });
  });
  it('a child with no categories asks a parent', () => {
    expect(setupSteps({ liveCategories: 0, hasAccount: true, isParent: false }).categories).toBe('ask-parent');
  });
  it('then the account, then the amounts', () => {
    expect(setupSteps({ liveCategories: 3, hasAccount: false, isParent: false })).toEqual({
      categories: 'done',
      account: 'todo',
      amounts: 'waiting',
    });
    expect(setupSteps({ liveCategories: 3, hasAccount: true, isParent: true })).toEqual({
      categories: 'done',
      account: 'done',
      amounts: 'todo',
    });
  });
});

describe('linesFrom and typedFrom', () => {
  const rows = [
    { categoryId: 'c1', name: 'Bills', amount: 25 },
    { categoryId: 'c2', name: 'Fun', amount: 12.5 },
    { categoryId: 'c3', name: 'Gifts', amount: null },
  ];
  it('fills the boxes from the plan', () => {
    expect(typedFrom(rows)).toEqual({ c1: '25', c2: '12.50', c3: '' });
  });
  it('reads every box, empty as 0', () => {
    expect(linesFrom(rows, { c1: '25', c2: '12.50', c3: '' })).toEqual({
      ok: true,
      lines: [
        { category_id: 'c1', planned_amount: 25 },
        { category_id: 'c2', planned_amount: 12.5 },
        { category_id: 'c3', planned_amount: 0 },
      ],
    });
  });
  it('names the first box that can’t be read', () => {
    expect(linesFrom(rows, { c1: '25', c2: 'abc' })).toEqual({ ok: false, categoryId: 'c2', message: PERIOD_MESSAGES.amountFormat });
    expect(linesFrom(rows, { c1: '-3' })).toMatchObject({ ok: false, categoryId: 'c1' });
    expect(linesFrom(rows, { c1: '2000000' })).toEqual({ ok: false, categoryId: 'c1', message: PERIOD_MESSAGES.amountRange });
  });
});

describe('messageFor', () => {
  it('turns each refusal into plain words', () => {
    expect(messageFor({ code: '42501' })).toEqual({ message: PERIOD_MESSAGES.notAllowed, reload: false });
    expect(messageFor({ code: '23514' })).toEqual({ message: PERIOD_MESSAGES.amountRange, reload: false });
    expect(messageFor({ code: '22P02' })).toEqual({ message: PERIOD_MESSAGES.amountFormat, reload: false });
    expect(messageFor({ code: 'P0001', message: 'already_set_up' })).toEqual({ message: PERIOD_MESSAGES.alreadySetUp, reload: true });
    expect(messageFor({ code: 'P0001', message: 'category_unavailable' })).toEqual({ message: PERIOD_MESSAGES.categoryGone, reload: true });
    expect(messageFor({ code: 'P0001', message: 'period_unavailable' }).message).toBe(PERIOD_MESSAGES.notAllowed);
    expect(messageFor({ code: 'P0001', message: 'budget_unavailable' }).message).toBe(PERIOD_MESSAGES.notAllowed);
    expect(messageFor({ code: '08006' }).message).toBe(PERIOD_MESSAGES.failed);
    expect(messageFor(null).message).toBe(PERIOD_MESSAGES.failed);
  });
});

describe('loadBudgetHome', () => {
  const categories = { data: [{ id: 'c1', name: 'Bills', deleted_at: null }, { id: 'c9', name: 'Old', deleted_at: '2026-12-01T00:00:00Z' }], error: null };

  it('shows the plan and spending for this month, with every period listed newest first', async () => {
    const { db, calls } = fakeDb({
      my_budgets: { data: [budgetRow({ id: 'b-hh', kind: 'household', name: 'Family', is_mine: false }), budgetRow()], error: null },
      ensure_period: { data: [periodRow('dec', '2026-12-01', '2026-12-31')], error: null },
      categories,
      periods: { data: [periodRow('nov', '2026-11-01', '2026-11-30'), periodRow('dec', '2026-12-01', '2026-12-31')], error: null },
      budget_lines: { data: [{ category_id: 'c1', planned_amount: '40.00' }], error: null },
      period_spending: { data: [{ category_id: 'c1', spent: '12.50' }, { category_id: null, spent: 3 }], error: null },
      households: { data: [{ time_zone: 'America/Toronto' }], error: null },
    });
    const home = await loadBudgetHome(db);
    expect(home.status).toBe('ok');
    if (home.status !== 'ok') return;
    expect(home.budget.id).toBe('b-me');
    expect(home.budgets.map((b) => b.id)).toEqual(['b-me', 'b-hh']);
    expect(home.currentId).toBe('dec');
    expect(home.periods.map((x) => x.id)).toEqual(['dec', 'nov']);
    expect([...home.lines]).toEqual([['c1', 40]]);
    expect([...home.spent]).toEqual([['c1', 12.5], [null, 3]]);
    expect(home.timeZone).toBe('America/Toronto');
    expect(home.categories).toEqual([cat('c1', 'Bills'), cat('c9', 'Old', true)]);
    expect(calls).toContainEqual({ table: 'ensure_period', op: 'rpc', args: [{ p_budget_id: 'b-me' }] });
    expect(calls).toContainEqual({ table: 'periods', op: 'eq', args: ['budget_id', 'b-me'] });
    expect(calls).toContainEqual({ table: 'budget_lines', op: 'eq', args: ['period_id', 'dec'] });
    expect(calls).toContainEqual({ table: 'period_spending', op: 'eq', args: ['period_id', 'dec'] });
  });

  it('shows the picked budget, else the person’s own, else the first in use (DIP-S6.2 D-2)', async () => {
    const budgets = {
      data: [
        budgetRow({ id: 'b-kid', is_mine: false, owner_display_name: 'Kit', owner_role: 'child' }),
        budgetRow({ id: 'b-hh', kind: 'household', name: 'Family', is_mine: false }),
        budgetRow(),
      ],
      error: null,
    };
    const picked = fakeDb({ my_budgets: budgets, ensure_period: { data: [], error: null }, categories });
    await loadBudgetHome(picked.db, 'b-kid');
    expect(picked.calls).toContainEqual({ table: 'ensure_period', op: 'rpc', args: [{ p_budget_id: 'b-kid' }] });

    const gone = fakeDb({ my_budgets: budgets, ensure_period: { data: [], error: null }, categories });
    await loadBudgetHome(gone.db, 'b-removed');
    expect(gone.calls).toContainEqual({ table: 'ensure_period', op: 'rpc', args: [{ p_budget_id: 'b-me' }] });

    const noOwn = fakeDb({
      my_budgets: { data: [budgetRow({ archived_at: '2026-12-01T00:00:00Z' }), budgets.data[0], budgets.data[1]], error: null },
      ensure_period: { data: [], error: null },
      categories,
    });
    await loadBudgetHome(noOwn.db);
    expect(noOwn.calls).toContainEqual({ table: 'ensure_period', op: 'rpc', args: [{ p_budget_id: 'b-hh' }] });
  });

  it('shows first setup when there is no period and the person may edit', async () => {
    const { db, calls } = fakeDb({
      my_budgets: { data: [budgetRow()], error: null },
      ensure_period: { data: [], error: null },
      categories,
      balance_records: { data: [{ id: 'r2', name: 'Test Savings' }, { id: 'r1', name: 'Test Chequing' }], error: null },
      my_person: { data: [{ display_name: 'Kit', role: 'child', is_owner: false }], error: null },
    });
    const home = await loadBudgetHome(db);
    expect(home).toMatchObject({ status: 'setup', hasAccount: true, accountNames: ['Test Chequing', 'Test Savings'], isParent: false });
    expect(calls).toContainEqual({ table: 'balance_records', op: 'eq', args: ['budget_id', 'b-me'] });
    expect(calls).toContainEqual({ table: 'balance_records', op: 'in', args: ['kind', ['account', 'savings']] });
    expect(calls).toContainEqual({ table: 'balance_records', op: 'is', args: ['archived_at', null] });
    expect(calls).toContainEqual({ table: 'balance_records', op: 'is', args: ['deleted_at', null] });
  });

  it('decides "parent" in first setup by the person signed in, not the budget’s owner (DIP-S6.2 B-3)', async () => {
    const { db } = fakeDb({
      my_budgets: { data: [budgetRow(), budgetRow({ id: 'b-kid', is_mine: false, owner_display_name: 'Kit', owner_role: 'child' })], error: null },
      ensure_period: { data: [], error: null },
      categories,
      my_person: { data: [{ display_name: 'Avery', role: 'parent', is_owner: true }], error: null },
    });
    expect(await loadBudgetHome(db, 'b-kid')).toMatchObject({ status: 'setup', isParent: true });
  });

  it('says not set up when there is no period and the person may not edit', async () => {
    const { db } = fakeDb({
      my_budgets: { data: [budgetRow({ can_edit: false })], error: null },
      ensure_period: { data: [], error: null },
      categories,
    });
    expect((await loadBudgetHome(db)).status).toBe('not-set-up');
  });

  it('has no budget when none is in use', async () => {
    const { db, calls } = fakeDb({
      my_budgets: { data: [budgetRow({ archived_at: '2026-12-01T00:00:00Z' })], error: null },
    });
    expect((await loadBudgetHome(db)).status).toBe('no-budget');
    expect(calls.some((c) => c.table === 'ensure_period')).toBe(false);
  });

  it('is an error when any read fails or goes offline', async () => {
    const base = {
      my_budgets: { data: [budgetRow()], error: null },
      ensure_period: { data: [periodRow('dec', '2026-12-01', '2026-12-31')], error: null },
      categories,
      periods: { data: [periodRow('dec', '2026-12-01', '2026-12-31')], error: null },
    } satisfies Record<string, Answer>;
    const failures: Record<string, Answer>[] = [
      { my_budgets: { data: null, error: { code: '500' } } },
      { ensure_period: { data: null, error: { code: '42501' } } },
      { ensure_period: { data: [{ id: 'x' }], error: null } },
      { categories: { data: null, error: { code: '500' } } },
      { periods: 'throw' },
      { budget_lines: { data: [{ category_id: 'c1', planned_amount: 'lots' }], error: null } },
      { period_spending: { data: null, error: { code: '500' } } },
      { period_spending: 'throw' },
      { ensure_period: { data: [], error: null }, my_person: { data: null, error: { code: '500' } } },
    ];
    for (const failure of failures) {
      const { db } = fakeDb({ ...base, ...failure });
      expect((await loadBudgetHome(db)).status).toBe('error');
    }
  });
});

describe('loadPlan', () => {
  it('reads the amounts by category', async () => {
    const { db } = fakeDb({ budget_lines: { data: [{ category_id: 'c1', planned_amount: 12.5 }], error: null } });
    expect([...((await loadPlan(db, 'dec')) ?? [])]).toEqual([['c1', 12.5]]);
  });
  it('is null when the read fails', async () => {
    expect(await loadPlan(fakeDb({ budget_lines: 'throw' }).db, 'dec')).toBeNull();
    expect(await loadPlan(fakeDb({ budget_lines: { data: null, error: { code: '500' } } }).db, 'dec')).toBeNull();
  });
});

describe('setUpBudget and savePlan', () => {
  const lines = [{ category_id: 'c1', planned_amount: 25 }];
  it('sends the lines and says it worked', async () => {
    const { db, calls } = fakeDb({});
    expect(await setUpBudget(db, 'b-me', lines)).toEqual({ ok: true, message: PERIOD_MESSAGES.setUp });
    expect(await savePlan(db, 'dec', lines)).toEqual({ ok: true, message: PERIOD_MESSAGES.saved });
    expect(calls).toEqual([
      { table: 'set_up_budget', op: 'rpc', args: [{ p_budget_id: 'b-me', p_lines: lines }] },
      { table: 'save_plan', op: 'rpc', args: [{ p_period_id: 'dec', p_lines: lines }] },
    ]);
  });
  it('passes on the refusal, and asks for a reload when the screen is out of date', async () => {
    const { db } = fakeDb({
      set_up_budget: { data: null, error: { code: 'P0001', message: 'already_set_up' } },
      save_plan: { data: null, error: { code: '42501' } },
    });
    expect(await setUpBudget(db, 'b-me', lines)).toEqual({ ok: false, message: PERIOD_MESSAGES.alreadySetUp, reload: true });
    expect(await savePlan(db, 'dec', lines)).toEqual({ ok: false, message: PERIOD_MESSAGES.notAllowed, reload: false });
  });
  it('says it couldn’t save when offline', async () => {
    const { db } = fakeDb({ save_plan: 'throw' });
    expect(await savePlan(db, 'dec', lines)).toEqual({ ok: false, message: PERIOD_MESSAGES.failed });
  });
});

// DIP-S6.9 D-5: reopening a finished first-setup step.
describe('setupView', () => {
  const bothDone = setupSteps({ liveCategories: 3, hasAccount: true, isParent: true });
  const accountToDo = setupSteps({ liveCategories: 3, hasAccount: false, isParent: true });

  it('a parent can reopen Done categories; an adult who isn’t a parent can’t (B-2)', () => {
    expect(setupView(bothDone, null, true).categories).toEqual({ open: false, canReopen: true });
    expect(setupView(bothDone, null, false).categories).toEqual({ open: false, canReopen: false });
  });
  it('anyone in setup can reopen a Done account', () => {
    expect(setupView(bothDone, null, true).account).toEqual({ open: false, canReopen: true });
    expect(setupView(bothDone, null, false).account).toEqual({ open: false, canReopen: true });
  });
  it('a reopened step shows its content, and the next step stays as the data says (AC1, AC2)', () => {
    const view = setupView(accountToDo, 'categories', true);
    expect(view.categories).toEqual({ open: true, canReopen: false });
    expect(view.account).toEqual({ open: true, canReopen: false });
    expect(view.reopened).toBe('categories');
  });
  it('only one Done step is open at a time', () => {
    const view = setupView(bothDone, 'account', true);
    expect(view.account.open).toBe(true);
    expect(view.categories).toEqual({ open: false, canReopen: true });
  });
  it('closing shows Done again and setup carries on at the next step (AC2)', () => {
    const view = setupView(bothDone, null, true);
    expect(view.categories.open).toBe(false);
    expect(view.account.open).toBe(false);
    expect(view.amounts).toEqual({ open: true, canReopen: false });
  });
  it('a reopened step emptied elsewhere is to do again and drops the mark (B-3)', () => {
    const view = setupView(accountToDo, 'account', true);
    expect(view.account).toEqual({ open: true, canReopen: false });
    expect(view.reopened).toBeNull();
  });
  it('a step still waiting never opens or reopens, and Amounts never reopens', () => {
    const fresh = setupSteps({ liveCategories: 0, hasAccount: false, isParent: true });
    const view = setupView(fresh, 'account', true);
    expect(view.account).toEqual({ open: false, canReopen: false });
    expect(view.amounts).toEqual({ open: false, canReopen: false });
    expect(setupView(bothDone, null, true).amounts.canReopen).toBe(false);
  });
});

describe('Home first setup screen (DIP-S6.9)', () => {
  // First setup's steps live in FirstSetup, shown by Home and by Child home.
  const home = readFileSync(join(__dirname, '..', 'components', 'BudgetHome.tsx'), 'utf8');
  const childHome = readFileSync(join(__dirname, '..', 'components', 'ChildHome.tsx'), 'utf8');
  const firstSetup = readFileSync(join(__dirname, '..', 'components', 'FirstSetup.tsx'), 'utf8');
  const screen = firstSetup;
  const setup = firstSetup.slice(firstSetup.indexOf('export function FirstSetup'), firstSetup.indexOf('// One first-setup card'));
  const month = home.slice(home.indexOf('// --- A month'));

  it('Home and Child home both show the same FirstSetup for a budget with no month, one per budget', () => {
    const homeSetup = home.slice(home.indexOf("if (home.status === 'setup')"), home.indexOf('// --- A month'));
    expect(homeSetup).toContain('<FirstSetup');
    expect(homeSetup).toContain('key={home.budget.id}');
    expect(childHome).toContain("if (state.status === 'setup')");
    expect(childHome).toContain('<FirstSetup');
    expect(childHome).toContain('key={state.home.budget.id}');
  });

  it('Done steps can be tapped to reopen, with a close button and Edit accounts', () => {
    expect(setup).toContain("setReopened('categories')");
    expect(setup).toContain("setReopened('account')");
    expect(setup).toContain('PERIOD_TEXT.closeStep');
    expect(setup).toContain('PERIOD_TEXT.editAccounts');
    expect(setup).toContain('PERIOD_TEXT.inBudget(home.accountNames)');
    expect(screen).toContain('PERIOD_TEXT.doneChange');
  });
  it('the reopened Categories list shows live categories only', () => {
    expect(setup).toContain('const liveNames = [...live]');
    expect(setup).toContain("liveNames.join(', ')");
  });
  it('after setup the month view has no reopen control (AC3)', () => {
    expect(month).not.toContain('onReopen');
    expect(month).not.toContain('setReopened');
  });
  it('the reopen texts', () => {
    expect(PERIOD_TEXT.doneChange).toBe('Done · Change');
    expect(PERIOD_TEXT.closeStep).toBe('Done with this step');
    expect(PERIOD_TEXT.reopenLabel('Categories')).toBe('Categories, Done. Change');
    expect(PERIOD_TEXT.inBudget(['Test Chequing', 'Test Savings'])).toBe('In this budget: Test Chequing, Test Savings');
  });
});
