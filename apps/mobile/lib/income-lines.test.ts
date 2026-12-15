// STEW-149 Income lines (DIP-STEW-149 Tests). The database is the real gate (pgTAP
// stew149_category_kind); these cover every decision the phone makes.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Budget } from './accounts';
import { addCategories, CATEGORY_MESSAGES, CATEGORY_TEXT, loadCategories, setCategoryKind, type CategoryTableClient } from './categories';
import {
  categoryRows,
  HOME_TEXT,
  kindOf,
  leftToSpend,
  loadReceived,
  plannedSpending,
  spentByCategory,
  totalSpent,
  type HomeClient,
} from './home';
import { toCategories, totalsCards, type TotalRow } from './household-totals';
import { loadBudgetHome, planRows, typedTotal, type CategoryRef, type PeriodsClient } from './periods';

const ROOT = join(__dirname, '..', '..', '..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');

describe('the type of a category', () => {
  it('is Money in only when the row says income; anything else is Money out', () => {
    expect(kindOf('income')).toBe('income');
    expect(kindOf('expense')).toBe('expense');
    expect(kindOf(undefined)).toBe('expense');
    expect(kindOf(null)).toBe('expense');
    expect(kindOf('savings')).toBe('expense');
  });
});

describe('money received', () => {
  it('reads the view’s received column by category', () => {
    expect([...(spentByCategory([{ category_id: 'c1', received: '3000.00' }], 'received') ?? [])]).toEqual([['c1', 3000]]);
    expect(spentByCategory([{ category_id: 'c1', received: 'lots' }], 'received')).toBeNull();
    expect([...(spentByCategory([], 'received') ?? [])]).toEqual([]);
  });

  function client(answer: { data: unknown; error: unknown } | 'throw') {
    const calls: unknown[][] = [];
    const reply = () => (answer === 'throw' ? Promise.reject(new Error('offline')) : Promise.resolve(answer));
    const query = {
      eq: (c: string, v: string) => (calls.push(['eq', c, v]), query),
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => reply().then(ok, bad),
    };
    const db = { from: (t: string) => ({ select: (c: string) => (calls.push(['from', t, c]), query) }) } as unknown as HomeClient;
    return { db, calls };
  }

  it('reads one month from period_received', async () => {
    const { db, calls } = client({ data: [{ category_id: 'c-pay', received: 3000 }], error: null });
    expect([...((await loadReceived(db, 'dec')) ?? [])]).toEqual([['c-pay', 3000]]);
    expect(calls).toEqual([
      ['from', 'period_received', 'category_id, received'],
      ['eq', 'period_id', 'dec'],
    ]);
  });
  it('is null when the read fails', async () => {
    expect(await loadReceived(client({ data: null, error: { code: '500' } }).db, 'dec')).toBeNull();
    expect(await loadReceived(client('throw').db, 'dec')).toBeNull();
  });
});

describe('My budget', () => {
  const categories = [
    { id: 'c-food', name: 'Groceries' },
    { id: 'c-fun', name: 'Fun' },
    { id: 'c-pay', name: 'Income', kind: 'income' as const },
    { id: 'c-gift', name: 'Gifts in', kind: 'income' as const },
  ];
  const lines = new Map([
    ['c-food', 600],
    ['c-fun', 100],
    ['c-pay', 10_000],
  ]);

  it('leaves Money in lines out of Left to spend’s planned amount', () => {
    expect(plannedSpending(categories, lines)).toBe(700);
    // Before STEW-149 the 10,000 was added, so Left to spend was 10,000 too high.
    expect(leftToSpend(plannedSpending(categories, lines), 250)).toEqual({ amount: 450, over: false });
    expect(plannedSpending([], lines)).toBe(10_700);
  });

  it('counts money out in a Money in category as spending', () => {
    const spent = new Map<string | null, number>([
      ['c-food', 200],
      ['c-pay', 15],
    ]);
    expect(totalSpent(spent)).toBe(215);
  });

  it('shows Money out rows first, then money out in a Money in category, then No category, then Money in rows', () => {
    const rows = categoryRows(
      categories,
      lines,
      new Map<string | null, number>([
        ['c-food', 200],
        ['c-pay', 15],
        [null, 4],
      ]),
      new Map<string | null, number>([
        ['c-pay', 3000],
        ['c-gift', 50],
        ['c-food', 12],
      ]),
    );
    expect(rows).toEqual([
      { key: 'c-food', name: 'Groceries', spent: 200, planned: 600 },
      { key: 'c-fun', name: 'Fun', spent: 0, planned: 100 },
      { key: 'out-c-pay', name: 'Money out in Income', spent: 15, planned: 0 },
      { key: 'none', name: HOME_TEXT.noCategory, spent: 4, planned: 0 },
      { key: 'c-pay', name: 'Income', kind: 'income', spent: 3000, planned: 10_000 },
      { key: 'c-gift', name: 'Gifts in', kind: 'income', spent: 50, planned: 0 },
    ]);
  });

  it('shows a planned Money in line with nothing received yet, and no money-out row when there is none', () => {
    const rows = categoryRows(categories, lines, new Map(), new Map());
    expect(rows.at(-1)).toEqual({ key: 'c-pay', name: 'Income', kind: 'income', spent: 0, planned: 10_000 });
    expect(rows.some((r) => r.key.startsWith('out-'))).toBe(false);
  });

  it('reads a Money in row as received of planned', () => {
    expect(HOME_TEXT.receivedOf('$3,000.00', '$10,000.00')).toBe('$3,000.00 of $10,000.00 received');
    expect(HOME_TEXT.moneyIn).toBe('Money in');
  });
});

describe('the plan editor', () => {
  const refs: CategoryRef[] = [
    { id: 'c-pay', name: 'Income', deleted: false, kind: 'income' },
    { id: 'c-food', name: 'Groceries', deleted: false },
    { id: 'c-allow', name: 'Allowance', deleted: false, kind: 'income' },
    { id: 'c-bills', name: 'Bills', deleted: false },
  ];
  it('lists Money in categories after the others, each group by name', () => {
    expect(planRows(refs, new Map([['c-pay', 10_000]]))).toEqual([
      { categoryId: 'c-bills', name: 'Bills', amount: null },
      { categoryId: 'c-food', name: 'Groceries', amount: null },
      { categoryId: 'c-allow', name: 'Allowance', amount: null, kind: 'income' },
      { categoryId: 'c-pay', name: 'Income', amount: 10_000, kind: 'income' },
    ]);
  });
  it('leaves Money in rows out of the Planned total', () => {
    const rows = planRows(refs, new Map());
    expect(typedTotal(rows, { 'c-pay': '10000', 'c-food': '600', 'c-bills': '100' })).toBe(700);
  });
});

describe('loading My budget', () => {
  function fakeDb(answers: Record<string, { data: unknown; error: unknown } | 'throw'>) {
    const calls: { table: string; op: string; args: unknown[] }[] = [];
    const reply = async (key: string) => {
      const answer = answers[key] ?? { data: [], error: null };
      if (answer === 'throw') throw new Error('offline');
      return answer;
    };
    const query = (table: string) => {
      const q = {
        eq: (c: string, v: unknown) => (calls.push({ table, op: 'eq', args: [c, v] }), q),
        in: (c: string, v: unknown) => (calls.push({ table, op: 'in', args: [c, v] }), q),
        is: (c: string, v: unknown) => (calls.push({ table, op: 'is', args: [c, v] }), q),
        then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => reply(table).then(ok, bad),
      };
      return q;
    };
    const db = {
      rpc: (fn: string, args?: unknown) => (calls.push({ table: fn, op: 'rpc', args: [args] }), reply(fn)),
      from: (table: string) => ({ select: (columns: string) => (calls.push({ table, op: 'select', args: [columns] }), query(table)) }),
    } as unknown as PeriodsClient;
    return { db, calls };
  }
  const base = {
    my_budgets: {
      data: [
        {
          id: 'b-me',
          kind: 'personal',
          name: 'Avery',
          owner_display_name: 'Avery',
          owner_role: 'parent',
          is_mine: true,
          currency: 'CAD',
          archived_at: null,
          can_edit: true,
        },
      ],
      error: null,
    },
    ensure_period: { data: [{ id: 'dec', start_date: '2026-12-01', end_date: '2026-12-31' }], error: null },
    categories: {
      data: [
        { id: 'c1', name: 'Bills', deleted_at: null, kind: 'expense' },
        { id: 'c-pay', name: 'Income', deleted_at: null, kind: 'income' },
        { id: 'c-old', name: 'Old', deleted_at: null },
      ],
      error: null,
    },
    periods: { data: [{ id: 'dec', start_date: '2026-12-01', end_date: '2026-12-31' }], error: null },
    period_received: { data: [{ category_id: 'c-pay', received: '3000.00' }], error: null },
  };

  it('reads each category’s type and the month’s money received', async () => {
    const { db, calls } = fakeDb(base);
    const home = await loadBudgetHome(db);
    expect(home.status).toBe('ok');
    if (home.status !== 'ok') return;
    expect(home.categories).toEqual([
      { id: 'c1', name: 'Bills', deleted: false },
      { id: 'c-pay', name: 'Income', deleted: false, kind: 'income' },
      { id: 'c-old', name: 'Old', deleted: false },
    ]);
    expect([...home.received]).toEqual([['c-pay', 3000]]);
    expect(calls).toContainEqual({ table: 'categories', op: 'select', args: ['id, name, deleted_at, kind'] });
    expect(calls).toContainEqual({ table: 'period_received', op: 'eq', args: ['period_id', 'dec'] });
  });

  it('shows the error state when money received can’t be read', async () => {
    for (const failure of [{ period_received: { data: null, error: { code: '500' } } }, { period_received: 'throw' as const }]) {
      const { db } = fakeDb({ ...base, ...failure });
      expect((await loadBudgetHome(db)).status).toBe('error');
    }
  });
});

describe('the Categories page', () => {
  type Answer = { data: unknown; error: { code?: string } | null };
  function fakeDb(answer: Answer) {
    const calls: { op: string; args: unknown[] }[] = [];
    const reply = async () => answer;
    const db: CategoryTableClient = {
      from: (table) => ({
        select: (columns) => ({
          is: (column, value) => (calls.push({ op: 'select', args: [table, columns, column, value] }), reply()),
          not: (column, operator, value) => (calls.push({ op: 'selectDeleted', args: [table, columns, column, operator, value] }), reply()),
        }),
        insert: (rows) => (calls.push({ op: 'insert', args: [table, rows] }), reply()),
        update: (values) => ({
          eq: (column, value) => ({
            select: (columns) => (calls.push({ op: 'update', args: [table, values, column, value, columns] }), reply()),
          }),
        }),
      }),
    };
    return { db, calls };
  }
  const H = 'h-1';

  it('reads the type, Money out when it is missing', async () => {
    const { db, calls } = fakeDb({
      data: [
        { id: 'c-pay', name: 'Income', kind: 'income' },
        { id: 'c-food', name: 'Groceries', kind: 'expense' },
        { id: 'c-fun', name: 'Fun' },
      ],
      error: null,
    });
    expect(await loadCategories(db)).toEqual([
      { id: 'c-fun', name: 'Fun' },
      { id: 'c-food', name: 'Groceries' },
      { id: 'c-pay', name: 'Income', kind: 'income' },
    ]);
    expect(calls[0]?.args).toEqual(['categories', 'id, name, kind', 'deleted_at', null]);
  });

  it('sends Money in when it is picked on add, and nothing extra for Money out', async () => {
    const money = fakeDb({ data: null, error: null });
    expect(await addCategories(money.db, H, ['Salary'], [], false, 'income')).toEqual({ ok: true, message: CATEGORY_MESSAGES.added });
    expect(money.calls).toEqual([{ op: 'insert', args: ['categories', [{ household_id: H, name: 'Salary', kind: 'income' }]] }]);
    const out = fakeDb({ data: null, error: null });
    await addCategories(out.db, H, ['Garden'], [], false, 'expense');
    expect(out.calls).toEqual([{ op: 'insert', args: ['categories', [{ household_id: H, name: 'Garden' }]] }]);
  });

  it('switches the type on edit', async () => {
    const { db, calls } = fakeDb({ data: [{ id: 'c-pay' }], error: null });
    expect(await setCategoryKind(db, { id: 'c-pay', name: 'Income' }, 'income')).toEqual({ ok: true, message: 'Now Money in.' });
    expect(calls).toEqual([{ op: 'update', args: ['categories', { kind: 'income' }, 'id', 'c-pay', 'id'] }]);
  });

  it('tells a child (or anyone the database hides the row from) that only parents can change it', async () => {
    const { db } = fakeDb({ data: [], error: null });
    expect(await setCategoryKind(db, { id: 'c-pay', name: 'Income' }, 'income')).toEqual({ ok: false, message: CATEGORY_MESSAGES.notAllowed });
  });

  it('names each type', () => {
    expect(CATEGORY_TEXT.kindOf('expense')).toBe('Money out');
    expect(CATEGORY_TEXT.kindOf('income')).toBe('Money in');
  });

  it('shows the type on every row and the switch only to parents', () => {
    const page = read('apps/mobile/app/(app)/categories.tsx');
    expect(page).toContain("CATEGORY_TEXT.kindOf(category.kind ?? 'expense')");
    expect(page).toMatch(/\{isParent \? \(\s*<View style=\{ROW\}>\s*<Button\s+label=\{category\.kind === 'income' \? CATEGORY_TEXT\.makeMoneyOut/);
    expect(page).toContain('<KindSwitch value={newKind} onChange={setNewKind} />');
  });
});

describe('household totals', () => {
  const budget = (id: string, isMine = false): Budget => ({
    id,
    kind: 'personal',
    name: 'Budget',
    ownerName: id,
    ownerRole: 'parent',
    isMine,
    currency: 'CAD',
    archivedAt: null,
    canEdit: true,
  } as Budget);
  const rows: TotalRow[] = [
    { budgetId: 'b-me', categoryId: 'c-food', planned: 600, spent: 200 },
    { budgetId: 'b-me', categoryId: 'c-pay', planned: 10_000, spent: 15 },
    { budgetId: 'b-pat', categoryId: 'c-pay', planned: 5_000, spent: 0 },
  ];
  const names = new Map([
    ['c-food', 'Groceries'],
    ['c-pay', 'Income'],
  ]);

  it('leaves Money in planned amounts out; money out in one still counts', () => {
    const [card] = totalsCards(rows, [budget('b-me', true), budget('b-pat')], names, null, new Set(['c-pay']));
    expect(card?.planned).toBe(600);
    expect(card?.spent).toBe(215);
    expect(card?.rows.map((r) => [r.name, r.spent, r.planned])).toEqual([
      ['Groceries', 200, 600],
      ['Money out in Income', 15, 0],
    ]);
  });

  it('is unchanged when no category is Money in', () => {
    const [card] = totalsCards(rows, [budget('b-me', true), budget('b-pat')], names, null);
    expect(card?.planned).toBe(15_600);
  });

  it('reads the Money in categories with the names', () => {
    const read = toCategories([
      { id: 'c-pay', name: 'Income', kind: 'income' },
      { id: 'c-food', name: 'Groceries', kind: 'expense' },
      { id: 'c-fun', name: 'Fun' },
    ]);
    expect([...(read?.names.keys() ?? [])]).toEqual(['c-pay', 'c-food', 'c-fun']);
    expect([...(read?.incomeIds ?? [])]).toEqual(['c-pay']);
    expect(toCategories([{ id: '', name: 'x' }])).toBeNull();
  });

  it('asks for the type and passes the Money in set to the cards', () => {
    expect(read('apps/mobile/lib/household-totals.ts')).toContain("select('id, name, kind')");
    expect(read('apps/mobile/app/(app)/household.tsx')).toContain('shown.incomeIds');
  });
});

describe('the migration and My budget screen', () => {
  const migration = read('supabase/migrations/20261215080000_category_kind.sql');
  it('adds the type with Money out as the default, and lets signed-in callers set it (the policies decide who)', () => {
    expect(migration).toContain("create type public.category_kind as enum ('expense', 'income');");
    expect(migration).toContain("add column kind public.category_kind not null default 'expense';");
    expect(migration).toContain('grant insert (kind), update (kind) on table public.categories to authenticated;');
    expect(migration).not.toMatch(/drop|delete from|update public\./i);
  });
  it('adds period_received with the caller’s rights, for signed-in callers only, counting money in', () => {
    expect(migration).toContain('create view public.period_received with (security_invoker = true) as');
    expect(migration).toContain("and t.direction = 'income'");
    expect(migration).toContain('revoke all on table public.period_received from anon, authenticated;');
    expect(migration).toContain('grant select on table public.period_received to authenticated;');
    expect(migration).not.toContain('period_spending with');
  });
  it('works out Left to spend from planned spending, and shows received rows', () => {
    // The month's blocks live in MonthSummary, drawn by My budget and Child home.
    const screen = read('apps/mobile/components/BudgetHome.tsx');
    const blocks = read('apps/mobile/components/MonthSummary.tsx');
    expect(blocks).toContain('const planned = plannedSpending(categories, lines);');
    expect(screen).not.toContain('planTotal(');
    expect(blocks).not.toContain('planTotal(');
    expect(blocks).toContain('HOME_TEXT.receivedOf(money(row.spent), money(row.planned))');
    expect(screen).toContain('<CategoriesCard figures={figures} />');
    expect(screen).toContain('loadReceived(client, id)');
  });
});
