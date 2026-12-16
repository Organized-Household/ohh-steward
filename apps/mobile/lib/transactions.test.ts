import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Budget } from './accounts';
import {
  accountsFor,
  addEntry,
  budgetChipLabel,
  changeEntry,
  currencySymbol,
  dateLabel,
  defaultAccount,
  editableBudgets,
  ENTRY_MESSAGES,
  loadForm,
  messageFor,
  pickBudget,
  readForm,
  setEntryDeleted,
  startingInput,
  stepDate,
  toEditedEntry,
  toInsert,
  toUpdate,
  type EditedEntry,
  type EntryAccount,
  type EntryClient,
  type FormInput,
} from './transactions';

// DIP-S6.3 D-8. The database is the real gate (pgTAP s6_3); these cover every decision the phone makes.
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
  const query = (table: string) => {
    const q = {
      eq: (c: string, v: string) => (calls.push({ table, op: 'eq', args: [c, v] }), q),
      in: (c: string, v: readonly string[]) => (calls.push({ table, op: 'in', args: [c, [...v]] }), q),
      is: (c: string, v: null) => (calls.push({ table, op: 'is', args: [c, v] }), q),
      select: (c: string) => (calls.push({ table, op: 'select', args: [c] }), q),
      then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => reply(`${table}`).then(ok, bad),
    };
    return q;
  };
  const db = {
    rpc: (fn: string) => (calls.push({ table: fn, op: 'rpc', args: [] }), reply(fn)),
    from: (table: string) => ({
      select: (columns: string) => (calls.push({ table, op: 'select', args: [columns] }), query(table)),
      insert: (row: unknown) => {
        calls.push({ table, op: 'insert', args: [row] });
        return { select: (c: string) => (calls.push({ table, op: 'select', args: [c] }), reply(`${table}:insert`)) };
      },
      update: (row: unknown) => {
        calls.push({ table, op: 'update', args: [row] });
        const q = {
          eq: (c: string, v: string) => (calls.push({ table, op: 'eq', args: [c, v] }), q),
          select: (c: string) => (calls.push({ table, op: 'select', args: [c] }), reply(`${table}:update`)),
        };
        return q;
      },
    }),
  } as unknown as EntryClient;
  return { db, calls };
}

const budget = (over: Partial<Budget> = {}): Budget => ({
  id: 'b-me',
  kind: 'personal',
  name: 'Avery',
  ownerName: 'Avery',
  ownerRole: 'parent',
  isMine: true,
  currency: 'CAD',
  archivedAt: null,
  canEdit: true,
  ...over,
});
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
const account = (over: Partial<EntryAccount> = {}): EntryAccount => ({
  id: 'a1',
  householdId: 'h1',
  budgetId: 'b-me',
  name: 'Chequing',
  isMainSpending: false,
  archivedAt: null,
  deletedAt: null,
  ...over,
});
const accountRow = (over: Record<string, unknown> = {}) => ({
  id: 'a1',
  household_id: 'h1',
  budget_id: 'b-me',
  kind: 'account',
  name: 'Chequing',
  is_main_spending: true,
  archived_at: null,
  deleted_at: null,
  ...over,
});
const entryRow = (over: Record<string, unknown> = {}) => ({
  id: 'e1',
  budget_id: 'b-me',
  balance_record_id: 'a1',
  category_id: 'c1',
  direction: 'expense',
  amount: 12.5,
  description: 'Groceries',
  occurred_on: '2026-12-11',
  ...over,
});
const input = (over: Partial<FormInput> = {}): FormInput => ({
  direction: 'expense',
  amountText: '12.50',
  description: 'Groceries',
  accountId: 'a1',
  categoryId: null,
  occurredOn: '2026-12-13',
  ...over,
});

describe('readForm (D-2, AC4, AC5)', () => {
  it('reads a good entry', () => {
    expect(readForm(input({ amountText: '12,5', categoryId: 'c1' }))).toEqual({
      ok: true,
      draft: { direction: 'expense', amount: 12.5, description: 'Groceries', accountId: 'a1', categoryId: 'c1', occurredOn: '2026-12-13' },
    });
  });
  it('refuses zero, negative, non-numeric and over the limit with a plain message', () => {
    expect(readForm(input({ amountText: '0' }))).toEqual({ ok: false, field: 'amount', message: ENTRY_MESSAGES.amountZero });
    expect(readForm(input({ amountText: '0.00' }))).toEqual({ ok: false, field: 'amount', message: ENTRY_MESSAGES.amountZero });
    for (const bad of ['-1', 'twelve', '', '  ', '1.234', '1e3', '$5', '1,000.00']) {
      expect(readForm(input({ amountText: bad }))).toEqual({ ok: false, field: 'amount', message: ENTRY_MESSAGES.amountFormat });
    }
    expect(readForm(input({ amountText: '1000000.01' }))).toEqual({ ok: false, field: 'amount', message: ENTRY_MESSAGES.amountTooBig });
    expect(readForm(input({ amountText: '1000000' })).ok).toBe(true);
  });
  it('needs a description of 1 to 200 characters, trimmed', () => {
    expect(readForm(input({ description: '   ' }))).toEqual({ ok: false, field: 'description', message: ENTRY_MESSAGES.description });
    expect(readForm(input({ description: 'x'.repeat(201) })).ok).toBe(false);
    const ok = readForm(input({ description: `  ${'x'.repeat(200)}  ` }));
    expect(ok.ok && ok.draft.description).toBe('x'.repeat(200));
  });
  it('keeps HTML and SQL characters exactly as typed (AC5)', () => {
    const text = `<script>alert(1)</script>'); drop table transactions;--`;
    const read = readForm(input({ description: text }));
    expect(read.ok && read.draft.description).toBe(text);
  });
  it('needs an account', () => {
    expect(readForm(input({ accountId: null }))).toEqual({ ok: false, field: 'account', message: ENTRY_MESSAGES.account });
  });
});

describe('budgets (B-3)', () => {
  const mine = budget();
  const home = budget({ id: 'b-home', kind: 'household', name: 'Home', isMine: false, ownerName: null, ownerRole: null });
  const kid = budget({ id: 'b-kid', name: 'Kit', ownerName: 'Kit', ownerRole: 'child', isMine: false });
  const other = budget({ id: 'b-sam', name: 'Sam', ownerName: 'Sam', isMine: false, canEdit: false });
  const archived = budget({ id: 'b-old', isMine: false, ownerName: 'Old', archivedAt: '2026-12-01' });
  it('lists only budgets the caller can edit, in the picker order', () => {
    expect(editableBudgets([kid, other, home, archived, mine]).map((b) => b.id)).toEqual(['b-me', 'b-home', 'b-kid']);
  });
  it('writes to the budget from the address if editable, else the own budget', () => {
    const editable = editableBudgets([mine, home, kid, other]);
    expect(pickBudget(editable, 'b-kid')?.id).toBe('b-kid');
    expect(pickBudget(editable, 'b-sam')?.id).toBe('b-me');
    expect(pickBudget(editable, null)?.id).toBe('b-me');
    expect(pickBudget([home], 'b-sam')?.id).toBe('b-home');
    expect(pickBudget([], 'b-me')).toBeNull();
  });
  it('labels the chip with the budget and the month', () => {
    expect(budgetChipLabel(mine, '2026-12-13', 'en-CA')).toBe('My budget · December');
    expect(budgetChipLabel(kid, '2027-01-01', 'en-CA')).toBe('Kit · January');
  });
});

describe('accounts (B-1, D-1)', () => {
  const list = [
    account({ id: 'z', name: 'Zed' }),
    account({ id: 'gone', name: 'Gone', deletedAt: '2026-12-01' }),
    account({ id: 'old', name: 'Old', archivedAt: '2026-12-01' }),
    account({ id: 'main', name: 'Spending', isMainSpending: true }),
    account({ id: 'b', name: 'bank' }),
    account({ id: 'other', budgetId: 'b-kid' }),
  ];
  it('offers live accounts of the budget, the main spending account first, then by name', () => {
    expect(accountsFor(list, 'b-me').map((a) => a.id)).toEqual(['main', 'b', 'z']);
  });
  it('starts on the first offered, or none', () => {
    expect(defaultAccount(accountsFor(list, 'b-me'))).toBe('main');
    expect(defaultAccount([])).toBeNull();
  });
});

describe('dates (B-4)', () => {
  it('steps a day at a time and never past today', () => {
    expect(stepDate('2026-12-13', -1, '2026-12-13')).toBe('2026-12-12');
    expect(stepDate('2026-12-01', -1, '2026-12-13')).toBe('2026-11-30');
    expect(stepDate('2026-03-01', -1, '2026-12-13')).toBe('2026-02-28');
    expect(stepDate('2026-12-12', 1, '2026-12-13')).toBe('2026-12-13');
    expect(stepDate('2026-12-13', 1, '2026-12-13')).toBe('2026-12-13');
  });
  it('labels today and other days', () => {
    expect(dateLabel('2026-12-13', '2026-12-13', 'en-US')).toBe('Today, Dec 13');
    expect(dateLabel('2026-12-11', '2026-12-13', 'en-US')).toBe('Fri, Dec 11');
  });
  it('shows the currency sign', () => {
    expect(currencySymbol('CAD', 'en-CA')).toBe('$');
    expect(currencySymbol('USD', 'en-US')).toBe('$');
    expect(currencySymbol('XYZ!', 'en-CA')).toBe('XYZ!');
  });
});

describe('startingInput (D-1, D-4)', () => {
  const offered = [account({ id: 'main', isMainSpending: true }), account({ id: 'a2' })];
  const cats = [{ id: 'c1', name: 'Food' }];
  const entry: EditedEntry = {
    id: 'e1',
    budgetId: 'b-me',
    accountId: 'a2',
    categoryId: 'c1',
    direction: 'income',
    amount: 40,
    description: 'Refund',
    occurredOn: '2026-12-10',
  };
  it('starts a new entry as Spent, empty, on the main account, no category, today', () => {
    expect(startingInput(offered, cats, '2026-12-13')).toEqual(input({ amountText: '', description: '', accountId: 'main', occurredOn: '2026-12-13' }));
  });
  it('starts an edit on the entry as saved', () => {
    expect(startingInput(offered, cats, '2026-12-13', entry)).toEqual({
      direction: 'income',
      amountText: '40.00',
      description: 'Refund',
      accountId: 'a2',
      categoryId: 'c1',
      occurredOn: '2026-12-10',
    });
  });
  it("asks to pick again when the entry's account or category is gone (B-1)", () => {
    const started = startingInput([account({ id: 'main' })], [], '2026-12-13', entry);
    expect(started.accountId).toBeNull();
    expect(started.categoryId).toBeNull();
  });
});

describe('rows sent (AC1, D-3)', () => {
  const draft = { direction: 'expense' as const, amount: 5, description: 'Bus', accountId: 'a1', categoryId: null, occurredOn: '2026-12-13' };
  it('sends only the granted columns, never who added or changed it', () => {
    expect(toInsert(account(), draft)).toEqual({
      household_id: 'h1',
      budget_id: 'b-me',
      balance_record_id: 'a1',
      category_id: null,
      direction: 'expense',
      amount: 5,
      description: 'Bus',
      occurred_on: '2026-12-13',
    });
    const change = toUpdate(draft);
    expect(Object.keys(change).sort()).toEqual(['amount', 'balance_record_id', 'category_id', 'description', 'direction', 'occurred_on']);
  });
});

describe('messageFor (D-3)', () => {
  it('puts database answers in plain words', () => {
    expect(messageFor({ code: '42501' })).toBe(ENTRY_MESSAGES.notAllowed);
    expect(messageFor({ code: '23503' })).toBe(ENTRY_MESSAGES.gone);
    expect(messageFor({ code: '23514', message: 'violates check constraint "transactions_amount_range"' })).toBe(ENTRY_MESSAGES.amountFormat);
    expect(messageFor({ code: '23514', message: 'violates check constraint "transactions_description_length"' })).toBe(ENTRY_MESSAGES.description);
    expect(messageFor({ code: '22P02' })).toBe(ENTRY_MESSAGES.amountFormat);
    expect(messageFor({ code: 'P0001', message: 'person_required' })).toBe(ENTRY_MESSAGES.noPerson);
    expect(messageFor({ code: 'XX000' })).toBe(ENTRY_MESSAGES.failed);
    expect(messageFor(null)).toBe(ENTRY_MESSAGES.failed);
  });
});

describe('toEditedEntry', () => {
  it('reads a row and refuses a broken one', () => {
    expect(toEditedEntry(entryRow({ amount: '12.50' }))?.amount).toBe(12.5);
    expect(toEditedEntry(entryRow({ category_id: null }))?.categoryId).toBeNull();
    expect(toEditedEntry(entryRow({ direction: 'transfer' }))).toBeNull();
    expect(toEditedEntry(entryRow({ amount: 'x' }))).toBeNull();
    expect(toEditedEntry(null)).toBeNull();
  });
});

describe('loadForm', () => {
  const now = new Date('2026-12-13T17:00:00Z');
  const base = {
    my_budgets: { data: [budgetRow(), budgetRow({ id: 'b-sam', is_mine: false, can_edit: false, owner_display_name: 'Sam' })], error: null },
    categories: { data: [{ id: 'c1', name: 'Food' }], error: null },
    households: { data: [{ time_zone: 'America/Toronto' }], error: null },
    balance_records: { data: [accountRow(), accountRow({ id: 'g1', kind: 'goal' })], error: null },
  };
  it('adds to the budget from the address only when editable, reading accounts of editable budgets', async () => {
    const { db, calls } = fakeDb(base);
    const form = await loadForm(db, { budgetId: 'b-sam', entryId: null }, now);
    expect(form.status).toBe('ok');
    if (form.status !== 'ok') return;
    expect(form.budget.id).toBe('b-me');
    expect(form.budgets.map((b) => b.id)).toEqual(['b-me']);
    expect(form.accounts.map((a) => a.id)).toEqual(['a1']);
    expect(form.today).toBe('2026-12-13');
    expect(calls).toContainEqual({ table: 'balance_records', op: 'in', args: ['budget_id', ['b-me']] });
  });
  it('says so when no budget can be edited', async () => {
    const { db } = fakeDb({ ...base, my_budgets: { data: [budgetRow({ can_edit: false })], error: null } });
    expect((await loadForm(db, { budgetId: null, entryId: null }, now)).status).toBe('no-budget');
  });
  it('opens an entry to edit, read-only when its budget can only be viewed (AC3)', async () => {
    const { db, calls } = fakeDb({ ...base, transactions: { data: [entryRow({ budget_id: 'b-sam' })], error: null } });
    const form = await loadForm(db, { budgetId: null, entryId: 'e1' }, now);
    expect(form.status === 'ok' && form.readOnly).toBe(true);
    expect(calls).toContainEqual({ table: 'transactions', op: 'select', args: [expect.stringContaining('deleted_at')] });
    const { db: db2 } = fakeDb({ ...base, transactions: { data: [entryRow()], error: null } });
    const editable = await loadForm(db2, { budgetId: null, entryId: 'e1' }, now);
    expect(editable.status === 'ok' && !editable.readOnly && editable.entry?.id).toBe('e1');
  });
  it('says an entry is not available when it is gone or its budget is not visible', async () => {
    const { db } = fakeDb({ ...base, transactions: { data: [], error: null } });
    expect((await loadForm(db, { budgetId: null, entryId: 'e1' }, now)).status).toBe('unavailable');
    const { db: db2 } = fakeDb({ ...base, transactions: { data: [entryRow({ budget_id: 'b-x' })], error: null } });
    expect((await loadForm(db2, { budgetId: null, entryId: 'e1' }, now)).status).toBe('unavailable');
  });
  it('opens a split entry with its parts in order, and reads no parts for one with a category (S11.6 D-7)', async () => {
    const parts = [
      { transaction_id: 'e1', category_id: 'c2', amount: 4.5, position: 2 },
      { transaction_id: 'e1', category_id: 'c1', amount: '8.00', position: 1 },
    ];
    const { db, calls } = fakeDb({
      ...base,
      transactions: { data: [entryRow({ category_id: null })], error: null },
      transaction_splits: { data: parts, error: null },
    });
    const form = await loadForm(db, { budgetId: null, entryId: 'e1' }, now);
    expect(form.status === 'ok' && form.parts.map((p) => [p.categoryId, p.amount])).toEqual([
      ['c1', 8],
      ['c2', 4.5],
    ]);
    expect(calls).toContainEqual({ table: 'transaction_splits', op: 'in', args: ['transaction_id', ['e1']] });
    const { db: db2, calls: calls2 } = fakeDb({ ...base, transactions: { data: [entryRow()], error: null } });
    const plain = await loadForm(db2, { budgetId: null, entryId: 'e1' }, now);
    expect(plain.status === 'ok' && plain.parts).toEqual([]);
    expect(calls2.some((c) => c.table === 'transaction_splits')).toBe(false);
    const { db: db3 } = fakeDb({
      ...base,
      transactions: { data: [entryRow({ category_id: null })], error: null },
      transaction_splits: { data: null, error: { code: 'XX000' } },
    });
    expect((await loadForm(db3, { budgetId: null, entryId: 'e1' }, now)).status).toBe('error');
  });
  it('says a deleted entry was deleted (S6.4)', async () => {
    const { db } = fakeDb({ ...base, transactions: { data: [entryRow({ deleted_at: '2026-12-13T10:00:00Z' })], error: null } });
    expect((await loadForm(db, { budgetId: null, entryId: 'e1' }, now)).status).toBe('deleted');
  });
  it('is an error when anything can not be read', async () => {
    for (const key of ['my_budgets', 'categories', 'balance_records']) {
      const { db } = fakeDb({ ...base, [key]: { data: null, error: { code: 'XX000' } } });
      expect((await loadForm(db, { budgetId: null, entryId: null }, now)).status).toBe('error');
    }
    const { db } = fakeDb({ ...base, my_budgets: 'throw' });
    expect((await loadForm(db, { budgetId: null, entryId: null }, now)).status).toBe('error');
  });
});

describe('saving', () => {
  const draft = { direction: 'expense' as const, amount: 5, description: 'Bus', accountId: 'a1', categoryId: null, occurredOn: '2026-12-13' };
  it('adds an entry', async () => {
    const { db, calls } = fakeDb({});
    expect(await addEntry(db, account(), draft)).toEqual({ ok: true });
    expect(calls.find((c) => c.op === 'insert')?.args[0]).toEqual(toInsert(account(), draft));
  });
  it('gives back the new entry\'s id for Favourites (STEW-160)', async () => {
    const { db, calls } = fakeDb({ 'transactions:insert': { data: [{ id: 'e9' }], error: null } });
    expect(await addEntry(db, account(), draft)).toEqual({ ok: true, id: 'e9' });
    expect(calls).toContainEqual({ table: 'transactions', op: 'select', args: ['id'] });
  });
  it('shows a refusal in plain words and reloads when something was removed', async () => {
    const { db } = fakeDb({ 'transactions:insert': { data: null, error: { code: '42501' } } });
    expect(await addEntry(db, account(), draft)).toEqual({ ok: false, message: ENTRY_MESSAGES.notAllowed, reload: false });
    const { db: db2 } = fakeDb({ 'transactions:insert': { data: null, error: { code: '23503' } } });
    expect(await addEntry(db2, account(), draft)).toEqual({ ok: false, message: ENTRY_MESSAGES.gone, reload: true });
    const { db: db3 } = fakeDb({ 'transactions:insert': 'throw' });
    expect(await addEntry(db3, account(), draft)).toEqual({ ok: false, message: ENTRY_MESSAGES.failed });
  });
  it('changes an entry, and a change that reads back no row was refused (AC3)', async () => {
    const { db, calls } = fakeDb({ 'transactions:update': { data: [{ id: 'e1' }], error: null } });
    expect(await changeEntry(db, 'e1', draft)).toEqual({ ok: true });
    expect(calls).toContainEqual({ table: 'transactions', op: 'eq', args: ['id', 'e1'] });
    const { db: db2 } = fakeDb({ 'transactions:update': { data: [], error: null } });
    expect(await changeEntry(db2, 'e1', draft)).toEqual({ ok: false, message: ENTRY_MESSAGES.notAllowed });
  });
  it('deletes and restores an entry through deleted_at only (S6.4 AC2)', async () => {
    const now = new Date('2026-12-13T17:00:00Z');
    const { db, calls } = fakeDb({ 'transactions:update': { data: [{ id: 'e1' }], error: null } });
    expect(await setEntryDeleted(db, 'e1', true, now)).toEqual({ ok: true });
    expect(calls).toContainEqual({ table: 'transactions', op: 'update', args: [{ deleted_at: '2026-12-13T17:00:00.000Z' }] });
    expect(await setEntryDeleted(db, 'e1', false, now)).toEqual({ ok: true });
    expect(calls).toContainEqual({ table: 'transactions', op: 'update', args: [{ deleted_at: null }] });
  });
  it('a delete or restore that changes no row, is refused or fails says so', async () => {
    const { db } = fakeDb({ 'transactions:update': { data: [], error: null } });
    expect(await setEntryDeleted(db, 'e1', true)).toEqual({ ok: false, message: ENTRY_MESSAGES.notAllowed });
    const { db: db2 } = fakeDb({ 'transactions:update': { data: null, error: { code: '42501' } } });
    expect(await setEntryDeleted(db2, 'e1', false)).toEqual({ ok: false, message: ENTRY_MESSAGES.notAllowed });
    const { db: db3 } = fakeDb({ 'transactions:update': { data: null, error: { code: 'XX000' } } });
    expect(await setEntryDeleted(db3, 'e1', true)).toEqual({ ok: false, message: ENTRY_MESSAGES.failed });
    const { db: db4 } = fakeDb({ 'transactions:update': 'throw' });
    expect(await setEntryDeleted(db4, 'e1', true)).toEqual({ ok: false, message: ENTRY_MESSAGES.failed });
  });
});

// STEW-151 (owner, Dec 15): Transactions has My budget's round "+" for the budget on screen, above
// the Back bar, only where the person can add to that budget.
describe('the round "+" on Transactions (STEW-151)', () => {
  const screen = readFileSync(new URL('../app/(app)/transactions.tsx', import.meta.url), 'utf8');
  it('uses the same button as My budget, for the budget on screen, only when it can be edited', () => {
    expect(screen).toContain(
      'after={canEdit ? <AddSpendingButton budgetId={ok.budget.id} bottom={Math.max(bottomInset, insets.bottom)} /> : undefined}',
    );
    expect(screen).toMatch(/const bottomInset = useContext\(ShellBottomInsetContext\);/);
  });
  it('leaves room under the last row so the button covers nothing', () => {
    expect(screen).toContain('{canEdit ? <View style={{ height: ADD_BUTTON_SPACE }} /> : null}');
  });
});
