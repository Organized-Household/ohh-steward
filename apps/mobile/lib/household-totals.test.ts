import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Budget } from './accounts';
import {
  HOUSEHOLD_PATH,
  HOUSEHOLD_TEXT,
  leftOutNote,
  loadHouseholdScreen,
  loadMonth,
  monthOf,
  monthsFrom,
  nothingToShow,
  stepMonth,
  toLeftOut,
  toTotals,
  totalsCards,
  type HouseholdTotalsClient,
  type LeftOut,
  type TotalRow,
} from './household-totals';

// DIP-S6.6 D-3. The database is the real gate (pgTAP s6_6); these cover every decision the phone makes.
const budget = (over: Partial<Budget> & { id: string }): Budget => ({
  kind: 'personal',
  name: 'Budget',
  ownerName: null,
  ownerRole: 'parent',
  isMine: false,
  currency: 'CAD',
  archivedAt: null,
  canEdit: true,
  ...over,
});

const mine = budget({ id: 'b-me', name: 'Mine', ownerName: 'Pat', isMine: true });
const house = budget({ id: 'b-house', kind: 'household', name: 'Household', ownerName: null, ownerRole: null });
const kit = budget({ id: 'b-kit', ownerName: 'Kit', ownerRole: 'child' });
const sam = budget({ id: 'b-sam', ownerName: 'Sam' });
const budgets = [kit, sam, house, mine];
const categories = new Map([
  ['c-food', 'Groceries'],
  ['c-fun', 'Fun'],
  ['c-home', 'Home'],
]);

const row = (budgetId: string, categoryId: string | null, planned: number, spent: number): TotalRow => ({ budgetId, categoryId, planned, spent });

const rows: TotalRow[] = [
  row('b-me', 'c-food', 300, 120),
  row('b-me', 'c-fun', 50, 10),
  row('b-me', null, 0, 5),
  row('b-sam', 'c-food', 200, 80.1),
  row('b-sam', 'c-home', 0, 30),
  row('b-house', 'c-home', 900, 400),
  row('b-kit', 'c-fun', 20, 7.2),
];

describe('toTotals', () => {
  it('reads the rows, amounts as numbers or numeric strings', () => {
    expect(toTotals([{ budget_id: 'b', category_id: null, planned: '10.50', spent: 2 }])).toEqual([row('b', null, 10.5, 2)]);
  });

  it('rejects any row with an unexpected shape', () => {
    expect(toTotals(null)).toBeNull();
    expect(toTotals([{ budget_id: '', category_id: null, planned: 1, spent: 1 }])).toBeNull();
    expect(toTotals([{ budget_id: 'b', category_id: 3, planned: 1, spent: 1 }])).toBeNull();
    expect(toTotals([{ budget_id: 'b', category_id: null, planned: 'x', spent: 1 }])).toBeNull();
    expect(toTotals(['row'])).toBeNull();
  });
});

describe('toLeftOut and leftOutNote (D-2)', () => {
  it('reads a name and a reason only', () => {
    expect(toLeftOut([{ owner_display_name: 'Sam', reason: 'privacy_between_parents', amount: 99 }])).toEqual([
      { name: 'Sam', reason: 'privacy_between_parents' },
    ]);
    expect(toLeftOut([{ owner_display_name: 'Sam', reason: 'other' }])).toBeNull();
    expect(toLeftOut([{ owner_display_name: '', reason: 'other_adult' }])).toBeNull();
    expect(toLeftOut('no')).toBeNull();
  });

  const out = (...names: string[]): LeftOut[] => names.map((name) => ({ name, reason: 'other_adult' }));

  it('says nothing when nothing is left out', () => {
    expect(leftOutNote([])).toBeNull();
  });

  it('names one budget', () => {
    expect(leftOutNote(out('Grandpa'))).toBe("Grandpa's budget is private, so it isn't in these totals.");
  });

  it('names two budgets', () => {
    expect(leftOutNote(out('Mom', 'Grandpa'))).toBe("Mom's and Grandpa's budgets are private, so they aren't in these totals.");
  });

  it('counts three or more', () => {
    expect(leftOutNote(out('A', 'B', 'C'))).toBe("3 budgets are private, so they aren't in these totals.");
  });
});

describe('totalsCards (AC1, B-2 a)', () => {
  it('adds every shown budget by category, largest spending first', () => {
    const [card] = totalsCards(rows, budgets, categories, null);
    expect(card?.currency).toBe('CAD');
    expect(card?.budgetCount).toBe(4);
    expect(card?.spent).toBe(652.3);
    expect(card?.planned).toBe(1470);
    expect(card?.rows.map((r) => [r.name, r.spent])).toEqual([
      ['Home', 430],
      ['Groceries', 200.1],
      ['Fun', 17.2],
      ['No category', 5],
    ]);
  });

  it('names the budgets each category came from, in the chips\' order', () => {
    const [card] = totalsCards(rows, budgets, categories, null);
    const from = (name: string) => card?.rows.find((r) => r.name === name)?.from;
    expect(from('Home')).toEqual(['Household', 'Sam']);
    expect(from('Groceries')).toEqual(['My budget', 'Sam']);
    expect(from('Fun')).toEqual(['My budget', 'Kit']);
  });

  it('sorts equal spending by name', () => {
    const [card] = totalsCards([row('b-me', 'c-fun', 0, 5), row('b-me', 'c-food', 0, 5)], budgets, categories, null);
    expect(card?.rows.map((r) => r.name)).toEqual(['Fun', 'Groceries']);
  });

  it('shows one budget when its chip is picked', () => {
    const [card] = totalsCards(rows, budgets, categories, 'b-sam');
    expect(card?.budgetCount).toBe(1);
    expect(card?.spent).toBe(110.1);
    expect(card?.planned).toBe(200);
    expect(card?.rows.map((r) => r.name)).toEqual(['Groceries', 'Home']);
  });

  it('never adds a row for a budget that is not shown (a left-out budget stays out)', () => {
    const [card] = totalsCards([...rows, row('b-ada', 'c-fun', 100, 60)], budgets, categories, null);
    expect(card?.spent).toBe(652.3);
    expect(card?.rows.find((r) => r.name === 'Fun')?.spent).toBe(17.2);
  });

  it('leaves out archived budgets, as the picker does', () => {
    const archived = budgets.map((b) => (b.id === 'b-kit' ? { ...b, archivedAt: '2026-12-01' } : b));
    const [card] = totalsCards(rows, archived, categories, null);
    expect(card?.budgetCount).toBe(3);
    expect(card?.spent).toBe(645.1);
  });

  it('shows a plan-only category and skips a row with nothing', () => {
    const [card] = totalsCards([row('b-me', 'c-food', 40, 0), row('b-me', 'c-fun', 0, 0)], budgets, categories, null);
    expect(card?.rows.map((r) => [r.name, r.spent, r.planned])).toEqual([['Groceries', 0, 40]]);
  });

  it('never adds different currencies together', () => {
    const usd = budget({ id: 'b-usd', ownerName: 'Lee', currency: 'USD' });
    const cards = totalsCards([...rows, row('b-usd', 'c-food', 10, 4)], [...budgets, usd], categories, null);
    expect(cards.map((c) => [c.currency, c.spent, c.budgetCount])).toEqual([
      ['CAD', 652.3, 4],
      ['USD', 4, 1],
    ]);
  });

  it('is empty when there is nothing planned or spent', () => {
    expect(nothingToShow(totalsCards([], budgets, categories, null))).toBe(true);
    expect(nothingToShow(totalsCards(rows, budgets, categories, null))).toBe(false);
  });
});

describe('months (D-3)', () => {
  it('takes the first day of the month', () => {
    expect(monthOf('2026-12-14')).toBe('2026-12-01');
  });

  it('steps through months with a period, never past this month', () => {
    const months = monthsFrom(['2026-10-01', '2026-12-01', '2027-01-01', '2026-10-01'], '2026-12-01');
    expect(months).toEqual(['2026-10-01', '2026-12-01']);
    expect(stepMonth(months, '2026-12-01', -1)).toBe('2026-10-01');
    expect(stepMonth(months, '2026-12-01', 1)).toBeNull();
    expect(stepMonth(months, '2026-10-01', -1)).toBeNull();
  });

  it('always offers this month', () => {
    expect(monthsFrom([], '2026-12-01')).toEqual(['2026-12-01']);
  });
});

type Answer = { data: unknown; error: { code?: string } | null };

function fakeClient(answers: { me: unknown; rpc?: Record<string, Answer>; tables?: Record<string, Answer> }) {
  const calls: string[] = [];
  const client = {
    rpc: async (fn: string, args?: Record<string, unknown>) => {
      calls.push(args ? `${fn}(${JSON.stringify(args)})` : fn);
      if (fn === 'my_person') return { data: [answers.me], error: null };
      return answers.rpc?.[fn] ?? { data: null, error: { code: 'x' } };
    },
    from: (table: string) => ({
      select: (columns: string) => {
        calls.push(`${table}.${columns}`);
        const answer = answers.tables?.[table] ?? { data: null, error: { code: 'x' } };
        const query = { eq: () => query, then: (ok: (a: Answer) => unknown) => Promise.resolve(answer).then(ok) };
        return query;
      },
    }),
  } as unknown as HouseholdTotalsClient;
  return { client, calls };
}

const parentMe = { display_name: 'Pat', role: 'parent', is_owner: true };
const myBudgets = [
  { id: 'b-me', kind: 'personal', name: 'Mine', owner_display_name: 'Pat', owner_role: 'parent', is_mine: true, currency: 'CAD', archived_at: null, can_edit: true },
];

describe('loadHouseholdScreen (AC3)', () => {
  it.each([
    ['child', { display_name: 'Kit', role: 'child', is_owner: false }],
    ['other adult', { display_name: 'Ada', role: 'other_adult', is_owner: false }],
  ])('refuses a %s without asking for any figures', async (_, me) => {
    const { client, calls } = fakeClient({ me });
    expect(await loadHouseholdScreen(client)).toEqual({ status: 'not-parent' });
    expect(calls).toEqual(['my_person']);
  });

  it('reads everything for a parent, this month by default', async () => {
    const { client, calls } = fakeClient({
      me: parentMe,
      rpc: {
        my_budgets: { data: myBudgets, error: null },
        household_budgets_left_out: { data: [{ owner_display_name: 'Ada', reason: 'other_adult' }], error: null },
        household_totals: { data: [{ budget_id: 'b-me', category_id: 'c-food', planned: 300, spent: 120 }], error: null },
      },
      tables: {
        households: { data: [{ time_zone: 'America/Toronto' }], error: null },
        categories: { data: [{ id: 'c-food', name: 'Groceries' }], error: null },
        periods: { data: [{ budget_id: 'b-me', start_date: '2020-01-01' }, { budget_id: 'b-other', start_date: '2019-01-01' }], error: null },
      },
    });
    const result = await loadHouseholdScreen(client);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.months[0]).toBe('2020-01-01');
    expect(result.months).not.toContain('2019-01-01');
    expect(result.leftOut).toEqual([{ name: 'Ada', reason: 'other_adult' }]);
    expect(calls).toContain(`household_totals(${JSON.stringify({ p_month: result.month })})`);
    expect(result.month.endsWith('-01')).toBe(true);

    const again = await loadHouseholdScreen(client, '2020-01-01');
    expect(again.status === 'ok' && again.month).toBe('2020-01-01');
  });

  it('is an error when any read fails', async () => {
    const { client } = fakeClient({ me: parentMe, rpc: { my_budgets: { data: myBudgets, error: null } } });
    expect(await loadHouseholdScreen(client)).toEqual({ status: 'error' });
  });

  it('reads one month', async () => {
    const { client, calls } = fakeClient({ me: parentMe, rpc: { household_totals: { data: [], error: null } } });
    expect(await loadMonth(client, '2026-11-01')).toEqual([]);
    expect(calls).toEqual(['household_totals({"p_month":"2026-11-01"})']);
  });
});

describe('the Household totals page', () => {
  const page = readFileSync(join(__dirname, '..', 'app', '(app)', 'household.tsx'), 'utf8');

  it('lives at the menu row\'s address and uses the story\'s words', () => {
    expect(HOUSEHOLD_PATH).toBe('/household');
    expect(HOUSEHOLD_TEXT.title).toBe('Household totals');
    expect(HOUSEHOLD_TEXT.subtitle).toBe('Every budget you can see, added up by category.');
    expect(HOUSEHOLD_TEXT.empty).toBe('Nothing planned or spent this month.');
    expect(HOUSEHOLD_TEXT.parentsOnly).toBe('Only parents can see household totals.');
    expect(HOUSEHOLD_TEXT.spentSoFar(1)).toBe('Spent so far, 1 budget');
    expect(HOUSEHOLD_TEXT.spentSoFar(4)).toBe('Spent so far, 4 budgets');
  });

  it('renders inside ShellPage and shows the refusal before any figures', () => {
    expect(page).toContain('<ShellPage');
    expect(page).toContain("screen.status === 'not-parent'");
    expect(page.indexOf("screen.status === 'not-parent'")).toBeLessThan(page.indexOf('totalsCards('));
  });

  it('adds up through lib only, never calling the database itself', () => {
    expect(page).not.toMatch(/\.rpc\(/);
    expect(page).not.toMatch(/\.from\(['"]/);
  });
});
