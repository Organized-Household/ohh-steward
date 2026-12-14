import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  ALLOWANCE_MESSAGES,
  allowanceChildHref,
  checkAmount,
  dayDate,
  dayFor,
  earliestStart,
  historyRows,
  LIMIT_TEXT,
  limitLine,
  limitMessage,
  limitMode,
  loadAllowanceChild,
  loadAllowanceList,
  markEntryReceived,
  markMessage,
  needsLastDayNote,
  ordinal,
  pickAccount,
  removeLimit,
  saveLimit,
  saveMessage,
  saveSchedule,
  scheduleLine,
  setActive,
  whenLine,
  type AllowanceChildState,
  type AllowanceClient,
  type ScheduleView,
} from './allowance';

// DIP-S7.2. The database is the real gate (pgTAP s7_2_allowance: who may save, mark received, once,
// no back-dated entries); these cover every decision the screens make.

const SHELL = join(__dirname, '..', 'app', '(app)');

describe('both screens sit inside the app shell (coordinator rule; DIP-UX8)', () => {
  for (const file of ['allowance.tsx', 'allowance-child.tsx']) {
    it(`${file} draws every state through ShellPage and draws no banner of its own`, () => {
      const body = readFileSync(join(SHELL, file), 'utf8');
      expect(body).toContain("import { ShellPage } from '../../components/ShellPage'");
      expect(body).not.toMatch(/<FamilyBanner\b|<SafeTop\b|<TopRow\b|<Screen\b/);
      const returns = body.match(/return\s*\(?\s*<([A-Za-z]+)/g) ?? [];
      expect(returns.length).toBeGreaterThan(0);
      for (const r of returns) expect(r).toMatch(/<(ShellPage|Redirect|Pressable|View|Card)$/);
    });
  }

  it("draws a parent's Mark received as the gold button, calling the same function as the child's", () => {
    const body = readFileSync(join(SHELL, 'allowance-child.tsx'), 'utf8');
    expect(body).toMatch(/label=\{ALLOWANCE_TEXT\.markReceived\}\s+variant="accent"/);
    expect(body).toContain('markEntryReceived(client, h.id)');
  });

  it('draws the daily limit inside the same page, for a child who signs in on their own too (S7.3)', () => {
    const body = readFileSync(join(SHELL, 'allowance-child.tsx'), 'utf8');
    // The section is a part of the page body, not a page: it returns a View, never its own shell.
    expect(body).toContain('function DailyLimit(');
    expect((body.match(/\{limitSection\}/g) ?? []).length).toBe(2);
    const section = body.slice(body.indexOf('function DailyLimit('), body.indexOf('function Stepper('));
    expect(section).not.toMatch(/<ShellPage|<FamilyBanner|<Screen\b/);
    expect(section).toContain('saveLimit(client, page, amount)');
    expect(section).toContain('removeLimit(client, page)');
  });
});

describe('the list line (D-1)', () => {
  const s = (over: Partial<ScheduleView> = {}): ScheduleView => ({
    id: 's',
    amount: 10,
    frequency: 'weekly',
    day: 6,
    startDate: '2026-12-01',
    destinationId: 'a',
    active: true,
    ...over,
  });

  it('says the amount and when', () => {
    expect(scheduleLine(s(), 'USD', 'en-US')).toBe('Allowance, $10.00 every Saturday');
    expect(scheduleLine(s({ frequency: 'every_two_weeks', day: 1 }), 'USD', 'en-US')).toBe('Allowance, $10.00 every other Monday');
    expect(scheduleLine(s({ frequency: 'monthly', day: 15 }), 'USD', 'en-US')).toBe('Allowance, $10.00 on the 15th of each month');
  });

  it('says when there is none, or it is stopped', () => {
    expect(scheduleLine(null, 'USD')).toBe('No allowance yet');
    expect(scheduleLine(s({ active: false }), 'USD')).toBe('Allowance stopped');
  });

  it('writes ordinals and weekdays', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map(ordinal)).toEqual([
      '1st',
      '2nd',
      '3rd',
      '4th',
      '11th',
      '12th',
      '13th',
      '21st',
      '22nd',
      '23rd',
      '31st',
    ]);
    expect(whenLine('weekly', 7)).toBe('every Sunday');
  });
});

describe('the form (D-1)', () => {
  it('takes an amount more than 0 and at most 10,000, like the table', () => {
    expect(checkAmount('10')).toEqual({ ok: true, value: 10 });
    expect(checkAmount('10.50')).toEqual({ ok: true, value: 10.5 });
    expect(checkAmount('10000')).toEqual({ ok: true, value: 10000 });
    expect(checkAmount('0')).toEqual({ ok: false, message: ALLOWANCE_MESSAGES.amountRange });
    expect(checkAmount('10000.01')).toEqual({ ok: false, message: ALLOWANCE_MESSAGES.amountRange });
    expect(checkAmount('ten')).toEqual({ ok: false, message: ALLOWANCE_MESSAGES.amountFormat });
    expect(checkAmount('')).toEqual({ ok: false, message: ALLOWANCE_MESSAGES.amountFormat });
  });

  it('keeps the day inside the frequency: 1 to 7 by the week, 1 to 31 by the month', () => {
    expect(dayFor('weekly', 6)).toBe(6);
    expect(dayFor('weekly', 15)).toBe(6);
    expect(dayFor('monthly', 15)).toBe(15);
    expect(dayFor('monthly', 0)).toBe(1);
  });

  it('notes the last day in shorter months for days 29 to 31 only', () => {
    expect(needsLastDayNote('monthly', 28)).toBe(false);
    expect(needsLastDayNote('monthly', 29)).toBe(true);
    expect(needsLastDayNote('monthly', 31)).toBe(true);
    expect(needsLastDayNote('weekly', 7)).toBe(false);
  });

  it('starts no earlier than today, or than the date the schedule already has', () => {
    expect(earliestStart('2026-12-14', null)).toBe('2026-12-14');
    expect(earliestStart('2026-12-14', '2026-11-01')).toBe('2026-11-01');
    expect(earliestStart('2026-12-14', '2026-12-20')).toBe('2026-12-14');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it("opens on the schedule's account while it is open, else spending money, else the first (B-3)", () => {
    const accounts = [
      { id: 'jar', name: 'Jar', isMainSpending: false },
      { id: 'main', name: 'Spending', isMainSpending: true },
    ];
    expect(pickAccount(accounts, 'jar')).toBe('jar');
    expect(pickAccount(accounts, 'closed')).toBe('main');
    expect(pickAccount(accounts, null)).toBe('main');
    expect(pickAccount([accounts[0]!], null)).toBe('jar');
    expect(pickAccount([], null)).toBeNull();
  });
});

describe('the history (D-5)', () => {
  const names = new Map([['p-leo', 'Leo']]);
  const today = '2026-12-14';
  const e = (id: string, dueDate: string, received: boolean, over: Record<string, unknown> = {}) => ({
    id,
    dueDate,
    amount: 10,
    received,
    receivedOn: received ? '2026-12-06' : null,
    receivedBy: received ? 'p-leo' : null,
    ...over,
  });

  it('lists newest first: expected with Mark received for a parent, received with when and by whom', () => {
    const rows = historyRows([e('a', '2026-12-05', true), e('b', '2026-12-12', false)], names, 'USD', today, true, 'en-US');
    expect(rows).toEqual([
      { id: 'b', line: 'Sat Dec 12, $10.00, Expected', received: false, canMark: true },
      { id: 'a', line: 'Sat Dec 5, $10.00, Received Dec 6 by Leo', received: true, canMark: false },
    ]);
  });

  it("offers Mark received only when the parent may edit and it's due", () => {
    expect(historyRows([e('b', '2026-12-12', false)], names, 'USD', today, false)[0]?.canMark).toBe(false);
    expect(historyRows([e('c', '2026-12-19', false)], names, 'USD', today, true)[0]?.canMark).toBe(false);
  });

  it('shows the stored amount of each entry, and someone who left', () => {
    const rows = historyRows([e('a', '2026-12-05', true, { amount: 5, receivedBy: 'p-gone' })], names, 'USD', today, true, 'en-US');
    expect(rows[0]?.line).toBe('Sat Dec 5, $5.00, Received Dec 6 by someone who left');
  });

  it('keeps 12 entries', () => {
    const many = Array.from({ length: 15 }, (_, i) => e(`x${i}`, addDays('2026-09-01', i * 7), false));
    expect(historyRows(many, names, 'USD', today, true)).toHaveLength(12);
    expect(dayDate('2026-12-12', 'en-US')).toBe('Sat Dec 12');
  });
});

describe('messages', () => {
  it('says plainly why a save or a mark was refused', () => {
    expect(saveMessage({ code: '42501', message: 'new row violates row-level security policy' })).toBe(ALLOWANCE_MESSAGES.notAllowed);
    expect(saveMessage({ message: 'violates check constraint "allowance_schedules_amount_range"' })).toBe(ALLOWANCE_MESSAGES.amountRange);
    expect(saveMessage({ message: 'fetch failed' })).toBe(ALLOWANCE_MESSAGES.failed);
    expect(markMessage({ code: 'P0001', message: 'not_due' })).toBe(ALLOWANCE_MESSAGES.notDue);
    expect(markMessage({ code: 'P0001', message: 'account_required' })).toBe(ALLOWANCE_MESSAGES.accountRequired);
    expect(markMessage({ code: '42501', message: 'not_allowed' })).toBe(ALLOWANCE_MESSAGES.notAllowed);
    expect(markMessage({ code: 'P0002', message: 'not_found' })).toBe(ALLOWANCE_MESSAGES.notAllowed);
    expect(markMessage({ message: 'fetch failed' })).toBe(ALLOWANCE_MESSAGES.markFailed);
  });

  it('links each child by budget id', () => {
    expect(allowanceChildHref('b1')).toBe('/allowance-child?budget=b1');
  });
});

// --- Reading and writing -------------------------------------------------------------------

type Answer = { data: unknown; error: { code?: string; message?: string } | null } | 'throw';
type Call = { table: string; op: string; args: unknown[] };

function fakeDb(answers: Record<string, Answer>) {
  const calls: Call[] = [];
  const reply = async (...keys: string[]) => {
    const key = keys.find((k) => k in answers);
    const answer = (key ? answers[key] : undefined) ?? { data: [], error: null };
    if (answer === 'throw') throw new Error('offline');
    return answer;
  };
  const chain = (table: string, key: string) => {
    const q: Record<string, unknown> = {};
    for (const op of ['eq', 'in', 'is', 'order', 'limit', 'select']) {
      q[op] = (...args: unknown[]) => (calls.push({ table, op, args }), q);
    }
    q.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => reply(key, table).then(ok, bad);
    return q;
  };
  const db = {
    rpc: (fn: string, args?: unknown) => (calls.push({ table: fn, op: 'rpc', args: args === undefined ? [] : [args] }), reply(fn)),
    from: (table: string) => ({
      select: (columns: string) => (calls.push({ table, op: 'select', args: [columns] }), chain(table, `${table}:select`)),
      insert: (values: unknown) => (calls.push({ table, op: 'insert', args: [values] }), chain(table, `${table}:insert`)),
      update: (values: unknown) => (calls.push({ table, op: 'update', args: [values] }), chain(table, `${table}:update`)),
      delete: () => (calls.push({ table, op: 'delete', args: [] }), chain(table, `${table}:delete`)),
    }),
  } as unknown as AllowanceClient;
  return { db, calls };
}

const budget = (over: Record<string, unknown> = {}) => ({
  id: 'b-leo',
  kind: 'personal',
  name: 'Leo',
  owner_display_name: 'Leo Oak',
  owner_role: 'child',
  is_mine: false,
  currency: 'USD',
  archived_at: null,
  can_edit: true,
  ...over,
});
const scheduleRow = (over: Record<string, unknown> = {}) => ({
  id: 's1',
  budget_id: 'b-leo',
  amount: '10.00',
  frequency: 'weekly',
  day: 6,
  start_date: '2026-11-01',
  destination_record_id: 'main',
  active: true,
  created_at: '2026-11-01T12:00:00Z',
  ...over,
});

describe('loading the list (D-1)', () => {
  it("lists only children's personal budgets, editable first, each with its newest schedule", async () => {
    const { db } = fakeDb({
      my_budgets: {
        data: [
          budget({ id: 'b-me', owner_role: 'parent', is_mine: true, owner_display_name: 'Pat' }),
          budget({ id: 'b-house', kind: 'household', owner_role: null, owner_display_name: null }),
          budget({ id: 'b-sam', owner_display_name: 'Sam Oak', can_edit: false }),
          budget(),
          budget({ id: 'b-old', owner_display_name: 'Old', archived_at: '2026-12-01T00:00:00Z' }),
        ],
        error: null,
      },
      'allowance_schedules:select': {
        data: [scheduleRow({ id: 'old', amount: '3.00', created_at: '2026-10-01T00:00:00Z' }), scheduleRow()],
        error: null,
      },
    });
    const state = await loadAllowanceList(db);
    expect(state).toMatchObject({
      status: 'ok',
      children: [
        { budgetId: 'b-leo', name: 'Leo Oak', canEdit: true, schedule: { id: 's1', amount: 10 } },
        { budgetId: 'b-sam', name: 'Sam Oak', canEdit: false, schedule: null },
      ],
    });
  });

  it('is an error when a read fails or the connection drops', async () => {
    expect(await loadAllowanceList(fakeDb({ my_budgets: { data: null, error: { message: 'no' } } }).db)).toEqual({ status: 'error' });
    expect(await loadAllowanceList(fakeDb({ my_budgets: 'throw' }).db)).toEqual({ status: 'error' });
    expect(
      await loadAllowanceList(fakeDb({ my_budgets: { data: [budget()], error: null }, 'allowance_schedules:select': { data: null, error: {} } }).db),
    ).toEqual({ status: 'error' });
  });
});

const childAnswers: Record<string, Answer> = {
  my_budgets: { data: [budget()], error: null },
  households: { data: [{ time_zone: 'America/Toronto' }], error: null },
  'budgets:select': { data: [{ household_id: 'h1', owner_person_id: 'p-leo' }], error: null },
  'balance_records:select': {
    data: [
      { id: 'jar', name: 'Jar', is_main_spending: false },
      { id: 'main', name: 'Spending', is_main_spending: true },
    ],
    error: null,
  },
  'allowance_schedules:select': { data: [scheduleRow()], error: null },
  'allowance_entries:select': {
    data: [
      { id: 'e2', due_date: '2026-12-12', status: 'expected', amount: '10.00', received_by: null, received_transaction_id: null },
      { id: 'e1', due_date: '2026-12-05', status: 'received', amount: '10.00', received_by: 'p-leo', received_transaction_id: 't1' },
    ],
    error: null,
  },
  'people:select': { data: [{ id: 'p-leo', display_name: 'Leo' }], error: null },
  household_people: { data: [{ id: 'p-leo', display_name: 'Leo', role: 'child', is_owner: false, is_minor: true }], error: null },
  'transactions:select': { data: [{ id: 't1', occurred_on: '2026-12-06' }], error: null },
};
const NOW = new Date('2026-12-14T17:00:00Z');

describe("loading one child's page (D-1, D-5)", () => {
  it('reads the child, the open accounts, the schedule and the history', async () => {
    const { db, calls } = fakeDb(childAnswers);
    const state = await loadAllowanceChild(db, 'b-leo', NOW);
    expect(state).toMatchObject({
      status: 'ok',
      today: '2026-12-14',
      budgetId: 'b-leo',
      householdId: 'h1',
      childPersonId: 'p-leo',
      name: 'Leo Oak',
      canEdit: true,
      schedule: { id: 's1', amount: 10, frequency: 'weekly', day: 6 },
      history: [
        { id: 'e2', canMark: true, received: false },
        { id: 'e1', canMark: false, received: true },
      ],
    });
    if (state.status === 'ok') expect(state.history[1]?.line).toMatch(/Received Dec 6 by Leo$/);
    // Only open accounts and savings (B-3): never a goal, an archived or a deleted one.
    expect(calls).toContainEqual({ table: 'balance_records', op: 'in', args: ['kind', ['account', 'savings']] });
    expect(calls).toContainEqual({ table: 'balance_records', op: 'is', args: ['archived_at', null] });
    expect(calls).toContainEqual({ table: 'allowance_entries', op: 'limit', args: [12] });
  });

  it("is unavailable for no budget, the parent's own, or one that isn't a child's", async () => {
    expect(await loadAllowanceChild(fakeDb(childAnswers).db, null, NOW)).toEqual({ status: 'unavailable' });
    expect(await loadAllowanceChild(fakeDb(childAnswers).db, 'b-other', NOW)).toEqual({ status: 'unavailable' });
    const mine = fakeDb({ ...childAnswers, my_budgets: { data: [budget({ is_mine: true })], error: null } }).db;
    expect(await loadAllowanceChild(mine, 'b-leo', NOW)).toEqual({ status: 'unavailable' });
  });

  it('is an error when a read fails', async () => {
    expect(await loadAllowanceChild(fakeDb({ ...childAnswers, 'allowance_entries:select': { data: null, error: {} } }).db, 'b-leo', NOW)).toEqual({
      status: 'error',
    });
    expect(await loadAllowanceChild(fakeDb({ ...childAnswers, 'budgets:select': { data: [], error: null } }).db, 'b-leo', NOW)).toEqual({
      status: 'error',
    });
  });
});

async function page(over: Record<string, Answer> = {}) {
  const state = await loadAllowanceChild(fakeDb({ ...childAnswers, ...over }).db, 'b-leo', NOW);
  if (state.status !== 'ok') throw new Error('page did not load');
  return state as Extract<AllowanceChildState, { status: 'ok' }>;
}

const form = { amount: '12', frequency: 'monthly' as const, day: 15, startDate: '2026-12-14', accountId: 'jar' };

describe('saving (AC1, B-4)', () => {
  it('adds the first schedule for the child', async () => {
    const p = await page({ 'allowance_schedules:select': { data: [], error: null } });
    const { db, calls } = fakeDb({ 'allowance_schedules:insert': { data: [{ id: 'new' }], error: null } });
    expect(await saveSchedule(db, p, form)).toEqual({ ok: true });
    expect(calls).toContainEqual({
      table: 'allowance_schedules',
      op: 'insert',
      args: [
        {
          amount: 12,
          frequency: 'monthly',
          day: 15,
          start_date: '2026-12-14',
          destination_record_id: 'jar',
          household_id: 'h1',
          budget_id: 'b-leo',
          child_person_id: 'p-leo',
        },
      ],
    });
  });

  it('changes the one schedule the child has, never adding a second', async () => {
    const p = await page();
    const { db, calls } = fakeDb({ 'allowance_schedules:update': { data: [{ id: 's1' }], error: null } });
    expect(await saveSchedule(db, p, form)).toEqual({ ok: true });
    expect(calls.some((c) => c.op === 'insert')).toBe(false);
    expect(calls).toContainEqual({ table: 'allowance_schedules', op: 'eq', args: ['id', 's1'] });
  });

  it('checks the form first and sends nothing when it is wrong', async () => {
    const p = await page();
    const { db, calls } = fakeDb({});
    expect(await saveSchedule(db, p, { ...form, amount: '0' })).toEqual({ ok: false, message: ALLOWANCE_MESSAGES.amountRange });
    expect(await saveSchedule(db, p, { ...form, accountId: null })).toEqual({ ok: false, message: ALLOWANCE_MESSAGES.accountRequired });
    expect(calls).toEqual([]);
  });

  it('says only a parent can change it when the rules refuse, or change no row (AC4)', async () => {
    const p = await page();
    const refused = fakeDb({ 'allowance_schedules:update': { data: null, error: { code: '42501', message: 'permission denied' } } }).db;
    expect(await saveSchedule(refused, p, form)).toEqual({ ok: false, message: ALLOWANCE_MESSAGES.notAllowed });
    const none = fakeDb({ 'allowance_schedules:update': { data: [], error: null } }).db;
    expect(await saveSchedule(none, p, form)).toEqual({ ok: false, message: ALLOWANCE_MESSAGES.notAllowed });
    expect(await saveSchedule(fakeDb({}).db, { ...p, canEdit: false }, form)).toEqual({ ok: false, message: ALLOWANCE_MESSAGES.notAllowed });
    expect(await saveSchedule(fakeDb({ 'allowance_schedules:update': 'throw' }).db, p, form)).toEqual({
      ok: false,
      message: ALLOWANCE_MESSAGES.failed,
    });
  });
});

describe('stop and start again (B-4)', () => {
  it('switches the one schedule off and on', async () => {
    const p = await page();
    const { db, calls } = fakeDb({ 'allowance_schedules:update': { data: [{ id: 's1' }], error: null } });
    expect(await setActive(db, p, false)).toEqual({ ok: true });
    expect(calls).toContainEqual({ table: 'allowance_schedules', op: 'update', args: [{ active: false }] });
    expect(await setActive(db, { ...p, schedule: null }, true)).toEqual({ ok: false, message: ALLOWANCE_MESSAGES.notAllowed });
  });
});

describe("a parent's Mark received (D-5)", () => {
  it('uses mark_allowance_received and counts a second tap as done', async () => {
    const { db, calls } = fakeDb({ mark_allowance_received: { data: { status: 'received', transaction_id: 't' }, error: null } });
    expect(await markEntryReceived(db, 'e2')).toEqual({ ok: true });
    expect(calls).toEqual([{ table: 'mark_allowance_received', op: 'rpc', args: [{ p_entry_id: 'e2' }] }]);
    const again = fakeDb({ mark_allowance_received: { data: { status: 'already_received', transaction_id: 't' }, error: null } }).db;
    expect(await markEntryReceived(again, 'e2')).toEqual({ ok: true });
  });

  it('says why it was refused', async () => {
    const notDue = fakeDb({ mark_allowance_received: { data: null, error: { code: 'P0001', message: 'not_due' } } }).db;
    expect(await markEntryReceived(notDue, 'e2')).toEqual({ ok: false, message: ALLOWANCE_MESSAGES.notDue });
    expect(await markEntryReceived(fakeDb({ mark_allowance_received: 'throw' }).db, 'e2')).toEqual({
      ok: false,
      message: ALLOWANCE_MESSAGES.markFailed,
    });
  });
});

// --- Daily limit (S7.3; DIP-S7.3 D-1). pgTAP s7_3_daily_limit pins who may set it. --------------

describe('the daily-limit section (S7.3 AC1, AC3)', () => {
  it('words the limit and its absence', () => {
    expect(limitLine(null, 'CAD', 'en-CA')).toBe(LIMIT_TEXT.none);
    expect(limitLine(5, 'CAD', 'en-CA')).toBe('Up to $5.00 a day');
  });

  it('offers the form under 18, and only a note (with Remove for an old limit) from 18', () => {
    expect(limitMode({ minor: true, limit: null })).toBe('form');
    expect(limitMode({ minor: true, limit: 5 })).toBe('form');
    expect(limitMode({ minor: false, limit: null })).toBe('adult');
    expect(limitMode({ minor: false, limit: 5 })).toBe('adult-old-limit');
  });

  it("reads the limit and whether the child is under 18 with the page", async () => {
    const { db, calls } = fakeDb({ ...childAnswers, 'daily_limits:select': { data: [{ amount: '5.00' }], error: null } });
    const state = await loadAllowanceChild(db, 'b-leo', NOW);
    expect(state).toMatchObject({ status: 'ok', minor: true, limit: 5 });
    expect(calls).toContainEqual({ table: 'daily_limits', op: 'eq', args: ['child_person_id', 'p-leo'] });
    expect((await page())).toMatchObject({ minor: true, limit: null });
    expect(calls).toContainEqual({ table: 'people', op: 'select', args: ['id, display_name'] });
    const grown = await page({ household_people: { data: [{ id: 'p-leo', display_name: 'Leo', role: 'child', is_owner: false, is_minor: false }], error: null } });
    expect(grown.minor).toBe(false);
    // The database leaves is_minor out for anyone but a parent: not under 18 then.
    const unknown = await page({ household_people: { data: [{ id: 'p-leo', display_name: 'Leo', role: 'child', is_owner: false, is_minor: null }], error: null } });
    expect(unknown.minor).toBe(false);
    expect(await loadAllowanceChild(fakeDb({ ...childAnswers, household_people: { data: null, error: {} } }).db, 'b-leo', NOW)).toEqual({
      status: 'error',
    });
    expect(await loadAllowanceChild(fakeDb({ ...childAnswers, 'daily_limits:select': { data: null, error: {} } }).db, 'b-leo', NOW)).toEqual({
      status: 'error',
    });
  });

  it('adds the first limit with the three columns a parent may write', async () => {
    const p = await page();
    const { db, calls } = fakeDb({ 'daily_limits:insert': { data: [{ child_person_id: 'p-leo' }], error: null } });
    expect(await saveLimit(db, p, '5')).toEqual({ ok: true });
    expect(calls).toContainEqual({ table: 'daily_limits', op: 'insert', args: [{ household_id: 'h1', child_person_id: 'p-leo', amount: 5 }] });
  });

  it('changes the limit the child has, never adding a second', async () => {
    const p = await page({ 'daily_limits:select': { data: [{ amount: 5 }], error: null } });
    const { db, calls } = fakeDb({ 'daily_limits:update': { data: [{ child_person_id: 'p-leo' }], error: null } });
    expect(await saveLimit(db, p, '7.50')).toEqual({ ok: true });
    expect(calls.some((c) => c.op === 'insert')).toBe(false);
    expect(calls).toContainEqual({ table: 'daily_limits', op: 'update', args: [{ amount: 7.5 }] });
    expect(calls).toContainEqual({ table: 'daily_limits', op: 'eq', args: ['child_person_id', 'p-leo'] });
  });

  it('checks the amount first and sends nothing for a wrong one or a child of 18 or over', async () => {
    const p = await page();
    const { db, calls } = fakeDb({});
    expect(await saveLimit(db, p, '0')).toEqual({ ok: false, message: ALLOWANCE_MESSAGES.amountRange });
    expect(await saveLimit(db, p, '10000.01')).toEqual({ ok: false, message: ALLOWANCE_MESSAGES.amountRange });
    expect(await saveLimit(db, p, 'abc')).toEqual({ ok: false, message: ALLOWANCE_MESSAGES.amountFormat });
    expect(await saveLimit(db, { ...p, minor: false }, '5')).toEqual({ ok: false, message: LIMIT_TEXT.adultsOnly });
    expect(calls).toEqual([]);
  });

  it("says why the database refused, and that no row changed is a refusal", async () => {
    const p = await page({ 'daily_limits:select': { data: [{ amount: 5 }], error: null } });
    const minor = fakeDb({ 'daily_limits:update': { data: null, error: { code: 'P0001', message: 'minor_required' } } }).db;
    expect(await saveLimit(minor, p, '6')).toEqual({ ok: false, message: LIMIT_TEXT.adultsOnly });
    const none = fakeDb({ 'daily_limits:update': { data: [], error: null } }).db;
    expect(await saveLimit(none, p, '6')).toEqual({ ok: false, message: LIMIT_TEXT.notAllowed });
    expect(await saveLimit(fakeDb({ 'daily_limits:update': 'throw' }).db, p, '6')).toEqual({ ok: false, message: LIMIT_TEXT.failed });
    expect(limitMessage({ code: '42501', message: 'permission denied' })).toBe(LIMIT_TEXT.notAllowed);
    expect(limitMessage({ code: '500' })).toBe(LIMIT_TEXT.failed);
  });

  it("removes the child's limit, an old one from before 18 included", async () => {
    const p = await page({ 'daily_limits:select': { data: [{ amount: 5 }], error: null } });
    const { db, calls } = fakeDb({ 'daily_limits:delete': { data: [{ child_person_id: 'p-leo' }], error: null } });
    expect(await removeLimit(db, { ...p, minor: false })).toEqual({ ok: true });
    expect(calls).toContainEqual({ table: 'daily_limits', op: 'delete', args: [] });
    expect(calls).toContainEqual({ table: 'daily_limits', op: 'eq', args: ['child_person_id', 'p-leo'] });
    expect(await removeLimit(fakeDb({}).db, { ...p, limit: null })).toEqual({ ok: false, message: LIMIT_TEXT.notAllowed });
    expect(await removeLimit(fakeDb({ 'daily_limits:delete': { data: [], error: null } }).db, p)).toEqual({
      ok: false,
      message: LIMIT_TEXT.notAllowed,
    });
  });
});
