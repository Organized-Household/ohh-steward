import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_MESSAGES,
  ACCOUNT_TEXT,
  accountNameError,
  addAccount,
  groupAccounts,
  pickSection,
  buildSections,
  HISTORY_LIMIT,
  isSpendingMoney,
  KIND_LABELS,
  loadAccount,
  loadAccounts,
  messageFor,
  openingBalanceFrom,
  pickableAccounts,
  sectionTitle,
  setArchived,
  changeAccount,
  amountText,
  type UpdateQuery,
  sortSections,
  splitArchived,
  type Account,
  type AccountsClient,
  type Budget,
  type Query,
} from './accounts';

// DIP-S6.7 D-9. The database is the real gate (pgTAP s6_7); these cover every decision the phone makes.
type Answer = { data: unknown; error: { code?: string } | null } | 'throw';
type Call = { table: string; op: string; args: unknown[] };

/** A fake client: each table (and the rpc) answers from `answers`; every call is recorded. */
function fakeDb(answers: Record<string, Answer>) {
  const calls: Call[] = [];
  const reply = async (key: string) => {
    const answer = answers[key] ?? { data: [], error: null };
    if (answer === 'throw') throw new Error('offline');
    return answer;
  };
  const query = (table: string): Query => {
    const q: Query = {
      eq: (c, v) => (calls.push({ table, op: 'eq', args: [c, v] }), q),
      in: (c, v) => (calls.push({ table, op: 'in', args: [c, [...v]] }), q),
      is: (c, v) => (calls.push({ table, op: 'is', args: [c, v] }), q),
      order: (c, o) => (calls.push({ table, op: 'order', args: [c, o] }), q),
      limit: (n) => (calls.push({ table, op: 'limit', args: [n] }), q),
      then: (ok, bad) => reply(table).then(ok, bad),
    };
    return q;
  };
  const db: AccountsClient = {
    rpc: (fn) => (calls.push({ table: fn, op: 'rpc', args: [] }), reply(fn)),
    from: (table) => ({
      select: (columns) => (calls.push({ table, op: 'select', args: [columns] }), query(table)),
      insert: (values) => (calls.push({ table, op: 'insert', args: [values] }), reply(`${table}:insert`)),
      update: (values) => {
        const filters: unknown[] = [];
        const u: UpdateQuery = {
          eq: (c, v) => (filters.push(c, v), u),
          in: (c, v) => (filters.push(c, [...v]), u),
          select: (cols) => (calls.push({ table, op: 'update', args: [values, ...filters, cols] }), reply(`${table}:update`)),
        };
        return u;
      },
    }),
  };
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
const recordRow = (over: Record<string, unknown> = {}) => ({
  id: 'r1',
  household_id: 'h1',
  budget_id: 'b-me',
  kind: 'account',
  name: 'Chequing',
  currency: 'CAD',
  opening_balance: 10,
  is_main_spending: false,
  archived_at: null,
  deleted_at: null,
  ...over,
});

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
const account = (over: Partial<Account> = {}): Account => ({
  id: 'r1',
  householdId: 'h1',
  budgetId: 'b-me',
  kind: 'account',
  name: 'Chequing',
  currency: 'CAD',
  openingBalance: 10,
  currentBalance: 10,
  isMainSpending: false,
  archivedAt: null,
  deletedAt: null,
  ...over,
});

describe('form checks (D-3, D-6)', () => {
  it('needs a name of 1 to 60 characters a person sees', () => {
    expect(accountNameError('  ')).toBe(ACCOUNT_MESSAGES.emptyName);
    expect(accountNameError('a'.repeat(60))).toBeNull();
    expect(accountNameError('a'.repeat(61))).toBe(ACCOUNT_MESSAGES.tooLong);
    expect(accountNameError('🐷'.repeat(60))).toBeNull();
    expect(accountNameError(` ${'b'.repeat(60)} `)).toBeNull();
  });

  it('counts an empty opening balance as 0 and words the two amount problems', () => {
    expect(openingBalanceFrom('')).toEqual({ ok: true, value: 0 });
    expect(openingBalanceFrom('12,5')).toEqual({ ok: true, value: 12.5 });
    expect(openingBalanceFrom('12.345')).toEqual({ ok: false, message: ACCOUNT_MESSAGES.amountFormat });
    expect(openingBalanceFrom('2000000')).toEqual({ ok: false, message: ACCOUNT_MESSAGES.amountRange });
  });

  it('holds the fixed words', () => {
    expect(KIND_LABELS).toEqual({ account: 'Spending', savings: 'Holding' }); // STEW-168 B-2 (a)
    expect(ACCOUNT_MESSAGES.amountFormat).toBe('Enter an amount like 25 or 25.50.');
    expect(ACCOUNT_MESSAGES.amountRange).toBe('Use an amount from 0 to 1,000,000.');
    expect(ACCOUNT_TEXT.confirmArchive('Savings')).toBe(
      'Archive “Savings”? It won\'t show when you pick an account, and its history stays.',
    );
    expect(ACCOUNT_TEXT.unavailable).toBe("This account isn't available.");
  });
});

describe('sections (D-2)', () => {
  const kid = budget({ id: 'b-kid', name: 'Kit', ownerName: 'Kit', ownerRole: 'child', isMine: false });
  const zed = budget({ id: 'b-zed', name: 'Zed', ownerName: 'Zed', isMine: false, canEdit: false });
  const house = budget({ id: 'b-house', kind: 'household', name: 'Household', ownerName: null, ownerRole: null, isMine: false });

  it('puts the person\'s own budget first, then the household, then others by name', () => {
    expect(sortSections([zed, house, kid, budget()]).map(sectionTitle)).toEqual([
      'My accounts',
      'Household',
      'Kit’s accounts',
      'Zed’s accounts',
    ]);
  });

  it('leaves archived budgets out', () => {
    expect(sortSections([budget(), budget({ id: 'b-old', isMine: false, archivedAt: '2026-01-01' })])).toHaveLength(1);
  });

  it('splits live and archived, the main spending account first, deleted ones left out', () => {
    const list = [
      account({ id: 'a', name: 'Zoo' }),
      account({ id: 'b', name: 'Bank', archivedAt: '2026-12-01T00:00:00Z' }),
      account({ id: 'c', name: 'Wallet', isMainSpending: true }),
      account({ id: 'd', name: 'Apple' }),
      account({ id: 'e', name: 'Gone', deletedAt: '2026-12-01T00:00:00Z' }),
    ];
    const { live, archived } = splitArchived(list);
    expect(live.map((a) => a.id)).toEqual(['c', 'd', 'a']);
    expect(archived.map((a) => a.id)).toEqual(['b']);
  });

  it('puts each account under its own budget', () => {
    const sections = buildSections([kid, budget()], [account(), account({ id: 'k', budgetId: 'b-kid' })]);
    expect(sections.map((s) => [s.title, s.live.map((a) => a.id)])).toEqual([
      ['My accounts', ['r1']],
      ['Kit’s accounts', ['k']],
    ]);
  });

  it('shows Spending money only on a live main spending account', () => {
    expect(isSpendingMoney(account({ isMainSpending: true }))).toBe(true);
    expect(isSpendingMoney(account())).toBe(false);
    expect(isSpendingMoney(account({ isMainSpending: true, archivedAt: '2026-12-01' }))).toBe(false);
  });
});

describe('pickers (D-5, AC2)', () => {
  it('offer only live, not deleted accounts and savings', () => {
    const list = [
      account({ id: 'live' }),
      account({ id: 'saved', kind: 'savings' }),
      account({ id: 'archived', archivedAt: '2026-12-01' }),
      account({ id: 'deleted', deletedAt: '2026-12-01' }),
      { ...account({ id: 'goal' }), kind: 'goal' as unknown as 'account' },
    ];
    expect(pickableAccounts(list).map((a) => a.id)).toEqual(['live', 'saved']);
  });
});

describe('messages', () => {
  it('maps a refusal to plain words and anything else to the connection line', () => {
    expect(messageFor({ code: '42501' })).toBe(ACCOUNT_MESSAGES.notAllowed);
    expect(messageFor({ code: '23514' })).toBe(ACCOUNT_MESSAGES.failed);
    expect(messageFor(null)).toBe(ACCOUNT_MESSAGES.failed);
  });
});

describe('loading the list (D-2, AC3)', () => {
  it('reads budgets, then their accounts and balances, and builds the sections', async () => {
    const { db, calls } = fakeDb({
      my_budgets: { data: [budgetRow(), budgetRow({ id: 'b-old', is_mine: false, archived_at: '2026-01-01' })], error: null },
      balance_records: { data: [recordRow(), recordRow({ id: 'g', kind: 'goal', target_amount: '150.00' })], error: null },
      balance_record_totals: { data: [{ balance_record_id: 'r1', current_balance: '22.50' }], error: null },
    });
    const sections = await loadAccounts(db);
    expect(sections?.map((s) => [s.title, s.live.map((a) => [a.id, a.openingBalance, a.currentBalance])])).toEqual([
      ['My accounts', [['r1', 10, 22.5]]],
    ]);
    expect(calls).toContainEqual({ table: 'balance_records', op: 'in', args: ['budget_id', ['b-me']] });
    expect(calls).toContainEqual({ table: 'balance_records', op: 'in', args: ['kind', ['account', 'savings', 'goal']] });
    expect(sections?.[0]?.goals).toEqual([{ id: 'g', budgetId: 'b-me', name: recordRow().name, currency: 'CAD', balance: 10, target: 150 }]);
    expect(calls).toContainEqual({ table: 'balance_records', op: 'is', args: ['deleted_at', null] });
    expect(calls).toContainEqual({ table: 'balance_record_totals', op: 'in', args: ['balance_record_id', ['r1', 'g']] });
  });

  it('gives an empty list with no visible budgets, without reading records', async () => {
    const { db, calls } = fakeDb({ my_budgets: { data: [], error: null } });
    expect(await loadAccounts(db)).toEqual([]);
    expect(calls.some((c) => c.table === 'balance_records')).toBe(false);
  });

  it('uses the opening balance when the totals row is missing', async () => {
    const { db } = fakeDb({
      my_budgets: { data: [budgetRow()], error: null },
      balance_records: { data: [recordRow()], error: null },
      balance_record_totals: { data: [], error: null },
    });
    expect((await loadAccounts(db))?.[0]?.live[0]?.currentBalance).toBe(10);
  });

  it('gives null for an error, an odd row or no connection', async () => {
    const cases: Record<string, Answer>[] = [
      { my_budgets: { data: null, error: { code: 'XX000' } } },
      { my_budgets: { data: [budgetRow({ owner_role: 'boss' })], error: null } },
      { my_budgets: 'throw' },
      { my_budgets: { data: [budgetRow()], error: null }, balance_records: { data: [recordRow({ opening_balance: 'x' })], error: null } },
      { my_budgets: { data: [budgetRow()], error: null }, balance_records: { data: [recordRow()], error: null }, balance_record_totals: 'throw' },
    ];
    for (const answers of cases) expect(await loadAccounts(fakeDb(answers).db)).toBeNull();
  });
});

describe('loading one account (D-4)', () => {
  const base = {
    my_budgets: { data: [budgetRow({ can_edit: false })], error: null },
    balance_records: { data: [recordRow({ is_main_spending: true })], error: null },
    balance_record_totals: { data: [{ balance_record_id: 'r1', current_balance: 5 }], error: null },
    transactions: {
      data: [
        { id: 't1', description: 'Allowance', occurred_on: '2026-12-10', direction: 'income', amount: 10 },
        { id: 't2', description: 'Snack', occurred_on: '2026-12-09', direction: 'expense', amount: '15.00' },
      ],
      error: null,
    },
  } satisfies Record<string, Answer>;

  it('reads the record, its balance, whether the person may edit and the latest 20 entries', async () => {
    const { db, calls } = fakeDb(base);
    const result = await loadAccount(db, 'r1');
    expect(result).toMatchObject({
      status: 'ok',
      canEdit: false,
      account: { id: 'r1', currentBalance: 5, isMainSpending: true },
      entries: [
        { id: 't1', moneyIn: true, amount: 10 },
        { id: 't2', moneyIn: false, amount: 15 },
      ],
    });
    expect(calls).toContainEqual({ table: 'transactions', op: 'eq', args: ['balance_record_id', 'r1'] });
    expect(calls).toContainEqual({ table: 'transactions', op: 'is', args: ['deleted_at', null] });
    expect(calls).toContainEqual({ table: 'transactions', op: 'order', args: ['occurred_on', { ascending: false }] });
    expect(calls).toContainEqual({ table: 'transactions', op: 'limit', args: [HISTORY_LIMIT] });
    expect(HISTORY_LIMIT).toBe(20);
  });

  it('says unavailable for no id, an unknown id, a goal or a budget the person can\'t view', async () => {
    expect(await loadAccount(fakeDb(base).db, '')).toEqual({ status: 'unavailable' });
    expect(await loadAccount(fakeDb({ ...base, balance_records: { data: [], error: null } }).db, 'r1')).toEqual({ status: 'unavailable' });
    expect(
      await loadAccount(fakeDb({ ...base, balance_records: { data: [recordRow({ kind: 'goal' })], error: null } }).db, 'r1'),
    ).toEqual({ status: 'unavailable' });
    expect(await loadAccount(fakeDb({ ...base, my_budgets: { data: [], error: null } }).db, 'r1')).toEqual({ status: 'unavailable' });
  });

  it('says error when a read fails', async () => {
    expect(await loadAccount(fakeDb({ ...base, transactions: 'throw' }).db, 'r1')).toEqual({ status: 'error' });
    expect(await loadAccount(fakeDb({ ...base, my_budgets: { data: null, error: {} } }).db, 'r1')).toEqual({ status: 'error' });
  });
});

describe('adding (D-3, AC1, B-3)', () => {
  const input = { name: '  Piggy bank ', kind: 'savings' as const, opening: '12,50' };

  it('sends the trimmed name, kind, the budget\'s currency and the opening balance, never the main flag', async () => {
    const { db, calls } = fakeDb({});
    expect(await addAccount(db, 'h1', budget({ currency: 'USD' }), input)).toEqual({ ok: true, message: ACCOUNT_MESSAGES.added });
    const insert = calls.find((c) => c.op === 'insert');
    expect(insert?.table).toBe('balance_records');
    expect(insert?.args[0]).toEqual({
      household_id: 'h1',
      budget_id: 'b-me',
      kind: 'savings',
      name: 'Piggy bank',
      currency: 'USD',
      opening_balance: 12.5,
    });
    expect(Object.keys(insert?.args[0] as object)).not.toContain('is_main_spending');
  });

  it('checks the form before calling, and refuses where the person may not edit', async () => {
    const { db, calls } = fakeDb({});
    expect(await addAccount(db, 'h1', budget(), { ...input, name: '' })).toEqual({ ok: false, message: ACCOUNT_MESSAGES.emptyName });
    expect(await addAccount(db, 'h1', budget(), { ...input, opening: '-1' })).toEqual({ ok: false, message: ACCOUNT_MESSAGES.amountFormat });
    expect(await addAccount(db, 'h1', budget({ canEdit: false }), input)).toEqual({ ok: false, message: ACCOUNT_MESSAGES.notAllowed });
    expect(await addAccount(db, null, budget(), input)).toEqual({ ok: false, message: ACCOUNT_MESSAGES.failed });
    expect(calls.some((c) => c.op === 'insert')).toBe(false);
  });

  it('words the database\'s refusal and a lost connection', async () => {
    expect(await addAccount(fakeDb({ 'balance_records:insert': { data: null, error: { code: '42501' } } }).db, 'h1', budget(), input)).toEqual({
      ok: false,
      message: ACCOUNT_MESSAGES.notAllowed,
    });
    expect(await addAccount(fakeDb({ 'balance_records:insert': 'throw' }).db, 'h1', budget(), input)).toEqual({
      ok: false,
      message: ACCOUNT_MESSAGES.failed,
    });
  });
});

describe('archive and restore (D-4, AC2)', () => {
  const now = new Date('2026-12-13T15:00:00Z');

  it('archives by setting archived_at only, and restores by clearing it', async () => {
    const { db, calls } = fakeDb({ 'balance_records:update': { data: [{ id: 'r1' }], error: null } });
    expect(await setArchived(db, 'r1', true, now)).toEqual({ ok: true, message: ACCOUNT_MESSAGES.archived });
    expect(await setArchived(db, 'r1', false, now)).toEqual({ ok: true, message: ACCOUNT_MESSAGES.restored });
    expect(calls.filter((c) => c.op === 'update').map((c) => c.args)).toEqual([
      [{ archived_at: '2026-12-13T15:00:00.000Z' }, 'id', 'r1', 'id'],
      [{ archived_at: null }, 'id', 'r1', 'id'],
    ]);
  });

  it('reads no row back as not allowed, and words errors', async () => {
    expect(await setArchived(fakeDb({ 'balance_records:update': { data: [], error: null } }).db, 'r1', true)).toEqual({
      ok: false,
      message: ACCOUNT_MESSAGES.notAllowed,
    });
    expect(await setArchived(fakeDb({ 'balance_records:update': { data: null, error: { code: '42501' } } }).db, 'r1', true)).toEqual({
      ok: false,
      message: ACCOUNT_MESSAGES.notAllowed,
    });
    expect(await setArchived(fakeDb({ 'balance_records:update': 'throw' }).db, 'r1', true)).toEqual({
      ok: false,
      message: ACCOUNT_MESSAGES.failed,
    });
  });
});

describe('changeAccount (STEW-159)', () => {
  const edit = { name: '  Chequing ', opening: '120.5' };
  it('checks the form and who may change it before saving', async () => {
    const { db, calls } = fakeDb({});
    expect(await changeAccount(db, { id: 'r1' }, true, { name: ' ', opening: '5' })).toEqual({
      ok: false,
      message: ACCOUNT_MESSAGES.emptyName,
    });
    expect(await changeAccount(db, { id: 'r1' }, true, { name: 'Jar', opening: '-1' })).toMatchObject({ ok: false });
    expect(await changeAccount(db, { id: 'r1' }, true, { name: 'Jar', opening: '2000000' })).toEqual({
      ok: false,
      message: ACCOUNT_MESSAGES.amountRange,
    });
    expect(await changeAccount(db, { id: 'r1' }, false, edit)).toEqual({ ok: false, message: ACCOUNT_MESSAGES.notAllowed });
    expect(calls.filter((c) => c.op === 'update')).toEqual([]);
  });
  it('saves only the trimmed name and the opening balance, on that account only', async () => {
    const { db, calls } = fakeDb({ 'balance_records:update': { data: [{ id: 'r1' }], error: null } });
    expect(await changeAccount(db, { id: 'r1' }, true, edit)).toEqual({ ok: true, message: ACCOUNT_MESSAGES.changed });
    expect(calls.filter((c) => c.op === 'update').map((c) => c.args)).toEqual([
      [{ name: 'Chequing', opening_balance: 120.5 }, 'id', 'r1', 'kind', ['account', 'savings'], 'id'],
    ]);
  });
  it('lets an empty opening balance mean 0', async () => {
    const { db, calls } = fakeDb({ 'balance_records:update': { data: [{ id: 'r1' }], error: null } });
    expect((await changeAccount(db, { id: 'r1' }, true, { name: 'Jar', opening: '' })).ok).toBe(true);
    expect(calls.find((c) => c.op === 'update')?.args[0]).toEqual({ name: 'Jar', opening_balance: 0 });
  });
  it('says no when the database saves nothing or refuses', async () => {
    const none = fakeDb({ 'balance_records:update': { data: [], error: null } }).db;
    expect(await changeAccount(none, { id: 'r1' }, true, edit)).toEqual({ ok: false, message: ACCOUNT_MESSAGES.notAllowed });
    const offline = fakeDb({ 'balance_records:update': 'throw' }).db;
    expect(await changeAccount(offline, { id: 'r1' }, true, edit)).toEqual({ ok: false, message: ACCOUNT_MESSAGES.failed });
  });
  it('starts the form with the amount as typed', () => {
    expect(amountText(0)).toBe('0');
    expect(amountText(12.5)).toBe('12.50');
  });
});

describe('one budget at a time, grouped (STEW-172)', () => {
  const kid = budget({ id: 'b-kid', name: 'Kit', ownerName: 'Kit', ownerRole: 'child', isMine: false });
  it('shows the budget picked, else the first (the person’s own)', () => {
    const sections = buildSections([kid, budget()], [account(), account({ id: 'k', budgetId: 'b-kid' })]);
    expect(pickSection(sections, 'b-kid')?.budget.id).toBe('b-kid');
    expect(pickSection(sections, 'gone')?.budget.id).toBe('b-me');
    expect(pickSection(sections, null)?.budget.id).toBe('b-me');
    expect(pickSection([], null)).toBeNull();
  });
  it('splits the live accounts into Spending and Holding', () => {
    const live = [account({ id: 's1' }), account({ id: 'h1', kind: 'savings' }), account({ id: 's2' })];
    expect(groupAccounts(live)).toEqual({ account: [live[0], live[2]], savings: [live[1]] });
  });
  it('lists each budget’s goals by name under it', () => {
    const goals = [
      { id: 'g2', budgetId: 'b-me', name: 'Trip', currency: 'CAD', balance: 1, target: 10 },
      { id: 'g1', budgetId: 'b-me', name: 'Bike', currency: 'CAD', balance: 2, target: 20 },
      { id: 'g3', budgetId: 'b-kid', name: 'Game', currency: 'CAD', balance: 3, target: 30 },
    ];
    const sections = buildSections([kid, budget()], [], goals);
    expect(sections.map((s) => s.goals.map((g) => g.id))).toEqual([['g1', 'g2'], ['g3']]);
    expect(ACCOUNT_TEXT.groups).toEqual({ account: 'Spending', savings: 'Holding', goal: 'Savings goals' });
  });
});
