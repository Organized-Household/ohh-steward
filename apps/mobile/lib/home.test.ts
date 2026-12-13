import { describe, expect, it } from 'vitest';
import type { Budget } from './accounts';
import {
  budgetLabel,
  categoryRows,
  daysToGo,
  HOME_TEXT,
  leftToSpend,
  loadSpending,
  loadTimeZone,
  pickDefault,
  sortBudgetsForPicker,
  spentByCategory,
  todayIn,
  totalSpent,
  usedShare,
  type HomeClient,
} from './home';

// DIP-S6.2 D-8. The database is the real gate (pgTAP s6_2); these cover every decision the phone makes.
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
const mine = budget();
const family = budget({ id: 'b-hh', kind: 'household', name: 'Family', ownerName: null, ownerRole: null, isMine: false });
const kit = budget({ id: 'b-kit', name: 'Kit', ownerName: 'Kit', ownerRole: 'child', isMine: false });
const bo = budget({ id: 'b-bo', name: 'Bo', ownerName: 'Bo', ownerRole: 'parent', isMine: false });

describe('budgetLabel', () => {
  it('names the person’s own "My budget", the household budget by its name, others by owner', () => {
    expect(budgetLabel(mine)).toBe(HOME_TEXT.myBudget);
    expect(budgetLabel(family)).toBe('Family');
    expect(budgetLabel(kit)).toBe('Kit');
    expect(budgetLabel({ ...kit, ownerName: null })).toBe('Kit');
  });
});

describe('sortBudgetsForPicker and pickDefault', () => {
  it('lists My budget, then the household budget, then the rest by name, leaving archived ones out', () => {
    const archived = budget({ id: 'b-old', isMine: false, ownerName: 'Al', archivedAt: '2026-12-01T00:00:00Z' });
    expect(sortBudgetsForPicker([kit, archived, bo, family, mine]).map((b) => b.id)).toEqual(['b-me', 'b-hh', 'b-bo', 'b-kit']);
  });
  it('shows the pick, else the person’s own, else the first, else none', () => {
    expect(pickDefault([mine, family, kit], 'b-kit')).toBe(kit);
    expect(pickDefault([mine, family, kit], 'b-gone')).toBe(mine);
    expect(pickDefault([family, kit])).toBe(family);
    expect(pickDefault([])).toBeNull();
  });
});

describe('spentByCategory and totalSpent', () => {
  it('reads amounts given as text or numbers; null is no category', () => {
    const spent = spentByCategory([
      { category_id: 'c1', spent: '10.10' },
      { category_id: null, spent: 0.2 },
    ]);
    expect(spent && [...spent]).toEqual([['c1', 10.1], [null, 0.2]]);
    expect(spent && totalSpent(spent)).toBe(10.3);
  });
  it('is null for anything else', () => {
    expect(spentByCategory(null)).toBeNull();
    expect(spentByCategory([{ category_id: 'c1', spent: 'lots' }])).toBeNull();
    expect(spentByCategory([{ category_id: '', spent: 1 }])).toBeNull();
    expect(spentByCategory(['x'])).toBeNull();
  });
});

describe('leftToSpend and usedShare', () => {
  it('is planned minus spent, in cents', () => {
    expect(leftToSpend(2400, 1990)).toEqual({ amount: 410, over: false });
    expect(leftToSpend(0.3, 0.1)).toEqual({ amount: 0.2, over: false });
    expect(leftToSpend(100, 100)).toEqual({ amount: 0, over: false });
  });
  it('says how far over when spent is more than planned', () => {
    expect(leftToSpend(100, 140)).toEqual({ amount: 40, over: true });
  });
  it('fills the bar from 0 to 1', () => {
    expect(usedShare(600, 150)).toBe(0.25);
    expect(usedShare(100, 140)).toBe(1);
    expect(usedShare(0, 5)).toBe(1);
    expect(usedShare(0, 0)).toBe(0);
  });
});

describe('todayIn and daysToGo', () => {
  const now = new Date('2026-12-20T03:30:00Z'); // 10:30 PM on Dec 19 in Toronto
  it('uses the household’s time zone', () => {
    expect(todayIn('America/Toronto', now)).toBe('2026-12-19');
    expect(todayIn('Asia/Manila', now)).toBe('2026-12-20');
  });
  it('falls back to the phone’s date when the zone is missing or unknown', () => {
    const local = todayIn(null, now);
    expect(local).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(todayIn('Not/AZone', now)).toBe(local);
  });
  it('counts days to the period’s last day, 0 on it, null outside the period', () => {
    const dec = { startDate: '2026-12-01', endDate: '2026-12-31' };
    expect(daysToGo(dec, '2026-12-20')).toBe(11);
    expect(daysToGo(dec, '2026-12-31')).toBe(0);
    expect(daysToGo(dec, '2027-01-01')).toBeNull();
    expect(daysToGo(dec, '2026-11-30')).toBeNull();
    expect(HOME_TEXT.daysToGo(1)).toBe('1 day to go');
  });
});

describe('categoryRows', () => {
  const categories = [
    { id: 'c1', name: 'Groceries' },
    { id: 'c2', name: 'Fun' },
    { id: 'c3', name: 'Gifts' },
    { id: 'c4', name: 'Zero' },
  ];
  it('lists what is planned or spent, then spending with no category; empty rows are left out', () => {
    const rows = categoryRows(
      categories,
      new Map([
        ['c1', 600],
        ['c4', 0],
      ]),
      new Map<string | null, number>([
        ['c1', 410],
        ['c3', 25],
        [null, 3],
      ]),
    );
    expect(rows).toEqual([
      { key: 'c1', name: 'Groceries', spent: 410, planned: 600 },
      { key: 'c3', name: 'Gifts', spent: 25, planned: 0 },
      { key: 'none', name: HOME_TEXT.noCategory, spent: 3, planned: 0 },
    ]);
  });
  it('is empty with nothing planned or spent', () => {
    expect(categoryRows(categories, new Map(), new Map())).toEqual([]);
  });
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

describe('loadSpending and loadTimeZone', () => {
  it('reads one month from period_spending', async () => {
    const { db, calls } = client({ data: [{ category_id: 'c1', spent: '5.00' }], error: null });
    expect([...((await loadSpending(db, 'dec')) ?? [])]).toEqual([['c1', 5]]);
    expect(calls).toEqual([
      ['from', 'period_spending', 'category_id, spent'],
      ['eq', 'period_id', 'dec'],
    ]);
  });
  it('is null when the read fails', async () => {
    expect(await loadSpending(client({ data: null, error: { code: '500' } }).db, 'dec')).toBeNull();
    expect(await loadSpending(client('throw').db, 'dec')).toBeNull();
  });
  it('reads the household’s zone, or null', async () => {
    expect(await loadTimeZone(client({ data: [{ time_zone: 'America/Toronto' }], error: null }).db)).toBe('America/Toronto');
    expect(await loadTimeZone(client({ data: [], error: null }).db)).toBeNull();
    expect(await loadTimeZone(client({ data: null, error: { code: '500' } }).db)).toBeNull();
    expect(await loadTimeZone(client('throw').db)).toBeNull();
  });
});
