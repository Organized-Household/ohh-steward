import { describe, expect, it } from 'vitest';
import {
  accountChips,
  amountLabel,
  categoryLabel,
  ENTRIES_LIMIT,
  filterByAccount,
  groupByDay,
  LIST_TEXT,
  loadList,
  monthLabel,
  monthName,
  monthOf,
  monthRange,
  moveLabel,
  nameOf,
  splitDeleted,
  stepMonth,
  tagsFor,
  toListEntry,
  transactionsHref,
  type ListClient,
  type ListEntry,
} from './entries';

// DIP-S6.4 D-6, D-9. The database is the real gate (pgTAP s6_4); these cover every decision the phone makes.
type Answer = { data: unknown; error: { code?: string; message?: string } | null } | 'throw';
type Call = { table: string; op: string; args: unknown[] };

function fakeDb(answers: Record<string, Answer>) {
  const calls: Call[] = [];
  const reply = async (key: string) => {
    const answer = answers[key] ?? { data: [], error: null };
    if (answer === 'throw') throw new Error('offline');
    return answer;
  };
  const query = (table: string) => {
    const q = {
      eq: (c: string, v: string) => (calls.push({ table, op: 'eq', args: [c, v] }), q),
      in: (c: string, v: readonly string[]) => (calls.push({ table, op: 'in', args: [c, [...v]] }), q),
      is: (c: string, v: null) => (calls.push({ table, op: 'is', args: [c, v] }), q),
      gte: (c: string, v: string) => (calls.push({ table, op: 'gte', args: [c, v] }), q),
      lte: (c: string, v: string) => (calls.push({ table, op: 'lte', args: [c, v] }), q),
      order: (c: string, o: unknown) => (calls.push({ table, op: 'order', args: [c, o] }), q),
      limit: (n: number) => (calls.push({ table, op: 'limit', args: [n] }), q),
      then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => reply(table).then(ok, bad),
    };
    return q;
  };
  const db = {
    rpc: (fn: string) => (calls.push({ table: fn, op: 'rpc', args: [] }), reply(fn)),
    from: (table: string) => ({
      select: (columns: string) => (calls.push({ table, op: 'select', args: [columns] }), query(table)),
    }),
  } as unknown as ListClient;
  return { db, calls };
}

const entry = (over: Partial<ListEntry> = {}): ListEntry => ({
  id: 'e1',
  budgetId: 'b-me',
  accountId: 'a1',
  categoryId: 'c1',
  direction: 'expense',
  amount: 12.5,
  description: 'Groceries',
  occurredOn: '2026-12-11',
  createdAt: '2026-12-11T15:00:00Z',
  createdBy: 'p-kit',
  updatedBy: 'p-kit',
  deletedAt: null,
  notApproved: false,
  fromRequest: false,
  isMove: false,
  transferId: null,
  movable: false,
  ...over,
});
const entryRow = (over: Record<string, unknown> = {}) => ({
  id: 'e1',
  budget_id: 'b-me',
  balance_record_id: 'a1',
  category_id: 'c1',
  direction: 'expense',
  amount: '12.50',
  description: 'Groceries',
  occurred_on: '2026-12-11',
  created_at: '2026-12-11T15:00:00Z',
  created_by: 'p-kit',
  updated_by: 'p-kit',
  deleted_at: null,
  approval_status: 'not_needed',
  transfer_id: null,
  ...over,
});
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
const people = new Map([
  ['p-kit', 'Kit'],
  ['p-pat', 'Dad'],
]);

describe('months (B-2)', () => {
  it('finds the month and its days, leap years included', () => {
    expect(monthOf('2026-12-13')).toBe('2026-12-01');
    expect(monthRange('2026-12-01')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(monthRange('2028-02-01')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(monthRange('2027-02-01').to).toBe('2027-02-28');
  });
  it('steps back across a year and never past the current month', () => {
    expect(stepMonth('2026-01-01', -1, '2026-12-01')).toBe('2025-12-01');
    expect(stepMonth('2026-11-01', 1, '2026-12-01')).toBe('2026-12-01');
    expect(stepMonth('2026-12-01', 1, '2026-12-01')).toBe('2026-12-01');
  });
  it('names the month', () => {
    expect(monthLabel('2026-12-01', 'en-CA')).toBe('December 2026');
    expect(monthName('2026-12-01', 'en-CA')).toBe('December');
  });
});

describe('the account filter (B-3)', () => {
  const accounts = [
    { id: 'a2', name: 'savings jar', isMainSpending: false, archived: false },
    { id: 'a3', name: 'Old card', isMainSpending: false, archived: true },
    { id: 'a1', name: 'Wallet', isMainSpending: true, archived: false },
  ];
  it('lists the main account first, then by name, archived ones last and marked', () => {
    expect(accountChips(accounts)).toEqual([
      { id: 'a1', label: 'Wallet' },
      { id: 'a2', label: 'savings jar' },
      { id: 'a3', label: 'Old card (archived)' },
    ]);
  });
  it('shows all entries, or one account’s', () => {
    const list = [entry(), entry({ id: 'e2', accountId: 'a2' })];
    expect(filterByAccount(list, null).map((e) => e.id)).toEqual(['e1', 'e2']);
    expect(filterByAccount(list, 'a2').map((e) => e.id)).toEqual(['e2']);
  });
});

describe('the list (D-1, B-4)', () => {
  const list = [
    entry({ id: 'old', occurredOn: '2026-12-01' }),
    entry({ id: 'late', occurredOn: '2026-12-13', createdAt: '2026-12-13T20:00:00Z' }),
    entry({ id: 'early', occurredOn: '2026-12-13', createdAt: '2026-12-13T09:00:00Z' }),
    entry({ id: 'gone', occurredOn: '2026-12-12', deletedAt: '2026-12-13T10:00:00Z' }),
  ];
  it('groups live entries by day, newest first', () => {
    const groups = groupByDay(splitDeleted(list, true).live, '2026-12-13', 'en-CA');
    expect(groups.map((g) => [g.label, g.entries.map((e) => e.id)])).toEqual([
      ['Today, Dec 13', ['late', 'early']],
      ['Tue, Dec 1', ['old']],
    ]);
  });
  it('shows deleted entries only to someone who can edit the budget', () => {
    expect(splitDeleted(list, true).deleted.map((e) => e.id)).toEqual(['gone']);
    expect(splitDeleted(list, false).deleted).toEqual([]);
    expect(splitDeleted(list, false).live.map((e) => e.id)).not.toContain('gone');
  });
  it('signs amounts by direction', () => {
    expect(amountLabel(entry(), 'CAD', 'en-CA')).toBe('−$12.50');
    expect(amountLabel(entry({ direction: 'income', amount: 40 }), 'CAD', 'en-CA')).toBe('+$40.00');
  });
  it('names the category, none, or one removed since', () => {
    const categories = [{ id: 'c1', name: 'Food' }];
    expect(categoryLabel(entry(), categories)).toBe('Food');
    expect(categoryLabel(entry({ categoryId: null }), categories)).toBe(LIST_TEXT.noCategory);
    expect(categoryLabel(entry({ categoryId: 'c9' }), categories)).toBe(LIST_TEXT.removedCategory);
    // A split entry (S11.6 D-8).
    expect(categoryLabel(entry({ categoryId: null }), categories, new Map([['e1', 3]]))).toBe('Split · 3 categories');
    expect(categoryLabel(entry({ categoryId: null }), categories, new Map([['e2', 3]]))).toBe(LIST_TEXT.noCategory);
  });
});

describe('tags (D-2; PSDD J11)', () => {
  it('says who added it', () => {
    expect(tagsFor(entry(), people)).toEqual(['Added by Kit']);
  });
  it('says who changed it when someone else did', () => {
    expect(tagsFor(entry({ updatedBy: 'p-pat' }), people)).toEqual(['Added by Kit', 'Changed by Dad']);
  });
  it('says who deleted a deleted entry', () => {
    expect(tagsFor(entry({ updatedBy: 'p-pat', deletedAt: '2026-12-13T10:00:00Z' }), people)).toEqual(['Deleted by Dad']);
  });
  it('says who approved a request expense (DIP-S7.5 B-2)', () => {
    expect(tagsFor(entry({ fromRequest: true, createdBy: 'p-pat', updatedBy: 'p-pat' }), people)).toEqual(['Approved by Dad']);
  });
  it('names someone no longer in the household plainly', () => {
    expect(nameOf(people, 'p-gone')).toBe(LIST_TEXT.someoneWhoLeft);
    expect(nameOf(people, null)).toBe(LIST_TEXT.someoneWhoLeft);
  });
});

describe('reading rows', () => {
  it('reads a row, with the not approved mark (DVP 3)', () => {
    expect(toListEntry(entryRow())).toEqual(entry());
    expect(toListEntry(entryRow({ approval_status: 'not_approved' }))?.notApproved).toBe(true);
    expect(toListEntry(entryRow({ source: 'request' }))?.fromRequest).toBe(true);
    expect(toListEntry(entryRow({ source: 'manual' }))?.fromRequest).toBe(false);
    expect(toListEntry(entryRow({ deleted_at: '2026-12-13T10:00:00Z' }))?.deletedAt).toBe('2026-12-13T10:00:00Z');
  });
  it('marks savings goal moves (S6.8 D-4)', () => {
    expect(toListEntry(entryRow({ transfer_id: 't1' }))?.isMove).toBe(true);
    expect(toListEntry(entryRow({ transfer_id: undefined }))?.isMove).toBe(false);
    expect(toListEntry(entryRow({ transfer_id: 5 }))).toBeNull();
  });
  it('opens a move to change or delete it (STEW-168 D-6)', () => {
    expect(toListEntry(entryRow({ transfer_id: 't1' }))).toMatchObject({ transferId: 't1', movable: true });
    expect(toListEntry(entryRow({ transfer_id: null }))).toMatchObject({ transferId: null, movable: false });
  });
  it('turns away rows of an unexpected shape', () => {
    expect(toListEntry(entryRow({ direction: 'sideways' }))).toBeNull();
    expect(toListEntry(entryRow({ amount: 'x' }))).toBeNull();
    expect(toListEntry(entryRow({ created_at: null }))).toBeNull();
    expect(toListEntry(null)).toBeNull();
  });
  it('builds the list address with a UUID only', () => {
    expect(transactionsHref('0b3f5c1e-2a4d-4e6f-8a9b-1c2d3e4f5a6b')).toBe('/transactions?budget=0b3f5c1e-2a4d-4e6f-8a9b-1c2d3e4f5a6b');
    expect(transactionsHref('../x')).toBe('/transactions');
    expect(transactionsHref(null)).toBe('/transactions');
  });
});

describe('moveLabel (S6.8 D-4)', () => {
  const accounts = [{ id: 'a1', name: 'Wallet', isMainSpending: true, archived: false }];
  const goals = new Map([['g1', 'Bike']]);
  it('names the account or goal the half is on', () => {
    expect(moveLabel(entry({ isMove: true }), accounts, goals)).toBe('Savings goal move · Wallet');
    expect(moveLabel(entry({ isMove: true, accountId: 'g1' }), accounts, goals)).toBe('Savings goal move · Bike');
    expect(moveLabel(entry({ isMove: true, accountId: 'x' }), accounts, goals)).toBe('Savings goal move');
  });
});

describe('moveLabel for a move between two accounts (STEW-177)', () => {
  const accounts = [
    { id: 'a1', name: "Dad's Chequing", isMainSpending: true, archived: false },
    { id: 'a2', name: 'Auto Maintenance', isMainSpending: false, archived: false },
  ];
  const goals = new Map([['g1', 'Bike']]);
  const sent = entry({ id: 'e1', isMove: true, transferId: 't1', accountId: 'a1', direction: 'expense' });
  const received = entry({ id: 'e2', isMove: true, transferId: 't1', accountId: 'a2', direction: 'income' });

  it('names where the money went on the sending half and where it came from on the receiving half', () => {
    expect(moveLabel(sent, accounts, goals, [sent, received])).toBe('Account move · To: Auto Maintenance');
    expect(moveLabel(received, accounts, goals, [sent, received])).toBe("Account move · From: Dad's Chequing");
  });

  it('says only Account move when the other half is not in the list', () => {
    expect(moveLabel(sent, accounts, goals, [sent])).toBe('Account move');
  });

  it('keeps the savings goal wording when either side is a goal', () => {
    const intoGoal = entry({ id: 'e3', isMove: true, transferId: 't2', accountId: 'g1', direction: 'income' });
    const fromAccount = entry({ id: 'e4', isMove: true, transferId: 't2', accountId: 'a1', direction: 'expense' });
    expect(moveLabel(fromAccount, accounts, goals, [intoGoal, fromAccount])).toBe("Savings goal move · Dad's Chequing");
    expect(moveLabel(intoGoal, accounts, goals, [intoGoal, fromAccount])).toBe('Savings goal move · Bike');
  });
});

describe('loadList', () => {
  const now = new Date('2026-12-13T17:00:00Z');
  const base = {
    my_budgets: { data: [budgetRow(), budgetRow({ id: 'b-dad', is_mine: false, can_edit: false, owner_display_name: 'Dad' })], error: null },
    categories: { data: [{ id: 'c1', name: 'Food' }], error: null },
    households: { data: [{ time_zone: 'America/Toronto' }], error: null },
    balance_records: {
      data: [
        { id: 'a1', kind: 'account', name: 'Wallet', is_main_spending: true, archived_at: null, deleted_at: null },
        { id: 'a3', kind: 'account', name: 'Old', is_main_spending: false, archived_at: '2026-11-01T00:00:00Z', deleted_at: null },
        { id: 'a4', kind: 'account', name: 'Gone', is_main_spending: false, archived_at: null, deleted_at: '2026-11-01T00:00:00Z' },
        { id: 'g1', kind: 'goal', name: 'Bike', is_main_spending: false, archived_at: null, deleted_at: null },
      ],
      error: null,
    },
    people: { data: [{ id: 'p-kit', display_name: 'Kit' }, { id: 'p-pat', display_name: 'Dad' }], error: null },
    transactions: { data: [entryRow()], error: null },
  };
  it('reads one budget’s entries for this month, bounded, newest first', async () => {
    const { db, calls } = fakeDb(base);
    const list = await loadList(db, { budgetId: null, month: null }, now);
    expect(list.status).toBe('ok');
    if (list.status !== 'ok') return;
    expect(list.budget.id).toBe('b-me');
    expect(list.month).toBe('2026-12-01');
    expect(list.accounts.map((a) => [a.id, a.archived])).toEqual([
      ['a1', false],
      ['a3', true],
    ]);
    expect(list.goals.get('g1')).toBe('Bike');
    expect(list.people.get('p-pat')).toBe('Dad');
    expect(list.entries.map((e) => e.id)).toEqual(['e1']);
    expect(list.capped).toBe(false);
    expect(calls).toContainEqual({ table: 'transactions', op: 'eq', args: ['budget_id', 'b-me'] });
    expect(calls).toContainEqual({ table: 'transactions', op: 'gte', args: ['occurred_on', '2026-12-01'] });
    expect(calls).toContainEqual({ table: 'transactions', op: 'lte', args: ['occurred_on', '2026-12-31'] });
    expect(calls).toContainEqual({ table: 'transactions', op: 'limit', args: [ENTRIES_LIMIT] });
  });
  it('keeps leftover moves fixed and lets other moves open (STEW-168 D-6)', async () => {
    const { db, calls } = fakeDb({
      ...base,
      transactions: { data: [entryRow({ id: 'm1', transfer_id: 't1' }), entryRow({ id: 'm2', transfer_id: 't2' })], error: null },
      leftover_moves: { data: [{ transfer_id: 't2' }], error: null },
    });
    const list = await loadList(db, { budgetId: null, month: null }, now);
    expect(list.status === 'ok' && list.entries.map((e) => [e.id, e.movable])).toEqual([
      ['m1', true],
      ['m2', false],
    ]);
    expect(calls).toContainEqual({ table: 'leftover_moves', op: 'in', args: ['transfer_id', ['t1', 't2']] });
    const broken = fakeDb({ ...base, transactions: { data: [entryRow({ transfer_id: 't1' })], error: null }, leftover_moves: { data: null, error: { code: 'x' } } });
    expect((await loadList(broken.db, { budgetId: null, month: null }, now)).status).toBe('error');
  });
  it('opens a budget the person can only view, and an earlier month', async () => {
    const { db, calls } = fakeDb(base);
    const list = await loadList(db, { budgetId: 'b-dad', month: '2026-10-01' }, now);
    expect(list.status === 'ok' && [list.budget.id, list.month]).toEqual(['b-dad', '2026-10-01']);
    expect(calls).toContainEqual({ table: 'transactions', op: 'lte', args: ['occurred_on', '2026-10-31'] });
  });
  it('reads a later month as this one, and an unknown budget as the person’s own', async () => {
    const { db } = fakeDb(base);
    const list = await loadList(db, { budgetId: 'b-x', month: '2027-03-01' }, now);
    expect(list.status === 'ok' && [list.budget.id, list.month]).toEqual(['b-me', '2026-12-01']);
  });
  it('counts the parts of split entries only, in one read (S11.6 D-8)', async () => {
    const rows = [
      entryRow({ category_id: null }),
      entryRow({ id: 'e2', category_id: null, direction: 'income' }),
      entryRow({ id: 'e3', category_id: null, transfer_id: 't1' }),
      entryRow({ id: 'e4' }),
    ];
    const parts = [
      { transaction_id: 'e1', category_id: 'c1', amount: '5.00', position: 1 },
      { transaction_id: 'e1', category_id: 'c2', amount: '7.50', position: 2 },
    ];
    const { db, calls } = fakeDb({ ...base, transactions: { data: rows, error: null }, transaction_splits: { data: parts, error: null } });
    const list = await loadList(db, { budgetId: null, month: null }, now);
    expect(list.status === 'ok' && [...list.splitCounts]).toEqual([['e1', 2]]);
    expect(calls.filter((c) => c.table === 'transaction_splits' && c.op === 'in')).toEqual([
      { table: 'transaction_splits', op: 'in', args: ['transaction_id', ['e1']] },
    ]);
    const { db: none, calls: noCalls } = fakeDb(base);
    expect(await loadList(none, { budgetId: null, month: null }, now)).toMatchObject({ status: 'ok' });
    expect(noCalls.some((c) => c.table === 'transaction_splits')).toBe(false);
    const { db: broken } = fakeDb({
      ...base,
      transactions: { data: rows, error: null },
      transaction_splits: { data: null, error: { code: 'XX000' } },
    });
    expect((await loadList(broken, { budgetId: null, month: null }, now)).status).toBe('error');
  });
  it('says when the person can see no budget', async () => {
    const { db } = fakeDb({ ...base, my_budgets: { data: [], error: null } });
    expect((await loadList(db, { budgetId: null, month: null }, now)).status).toBe('no-budget');
  });
  it('says when a full month was cut short', async () => {
    const rows = Array.from({ length: ENTRIES_LIMIT }, (_, i) => entryRow({ id: `e${i}` }));
    const { db } = fakeDb({ ...base, transactions: { data: rows, error: null } });
    const list = await loadList(db, { budgetId: null, month: null }, now);
    expect(list.status === 'ok' && list.capped).toBe(true);
  });
  it('is an error when anything can’t be read', async () => {
    for (const key of ['my_budgets', 'categories', 'balance_records', 'people', 'transactions']) {
      const { db } = fakeDb({ ...base, [key]: { data: null, error: { code: 'XX000' } } });
      expect((await loadList(db, { budgetId: null, month: null }, now)).status).toBe('error');
    }
    const { db } = fakeDb({ ...base, transactions: { data: [entryRow({ amount: 'x' })], error: null } });
    expect((await loadList(db, { budgetId: null, month: null }, now)).status).toBe('error');
    const { db: offline } = fakeDb({ ...base, my_budgets: 'throw' });
    expect((await loadList(offline, { budgetId: null, month: null }, now)).status).toBe('error');
  });
});
