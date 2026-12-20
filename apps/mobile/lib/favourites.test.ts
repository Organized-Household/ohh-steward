import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Budget } from './accounts';
import {
  FAVOURITE_TEXT,
  onlyFavourites,
  canFavouriteBudget,
  canFavouriteEntry,
  FAVOURITE_MESSAGES,
  FAVOURITES_MAX,
  fillFromFavourite,
  findMatch,
  isFull,
  loadFavourites,
  matchKey,
  orderFavourites,
  pillLabel,
  pillsFor,
  removeFavourite,
  saveFavourite,
  type Favourite,
  type FavouritesClient,
} from './favourites';
import type { EntryAccount } from './transactions';

// DIP-STEW-160. The database is the real gate (pgTAP stew160); these cover every decision the phone makes.

const fav = (over: Partial<Favourite> = {}): Favourite => ({
  id: 'f1',
  budgetId: 'b-me',
  accountId: 'a1',
  categoryId: 'c-transport',
  direction: 'expense',
  amount: 45,
  description: 'Bus pass',
  useCount: 1,
  lastUsedAt: '2026-12-16T10:00:00Z',
  ...over,
});

const budget = (over: Partial<Budget> = {}): Budget => ({
  id: 'b-me',
  kind: 'personal',
  name: 'Kit',
  ownerName: 'Kit',
  ownerRole: 'child',
  isMine: true,
  currency: 'CAD',
  archivedAt: null,
  canEdit: true,
  ...over,
});

const account = (over: Partial<EntryAccount> = {}): EntryAccount => ({
  id: 'a1',
  householdId: 'h1',
  budgetId: 'b-me',
  name: 'Cash',
  isMainSpending: true,
  archivedAt: null,
  deletedAt: null,
  ...over,
});

describe('matching and labels', () => {
  it('ignores case and outer spaces, like the database, and keeps the category apart', () => {
    expect(matchKey('  Bus PASS ', 'c1')).toBe(matchKey('bus pass', 'c1'));
    expect(matchKey('Bus pass', 'c1')).not.toBe(matchKey('Bus pass', 'c2'));
    expect(matchKey('Bus pass', null)).toBe('bus pass|');
  });
  it('labels a pill with the name and the amount', () => {
    expect(pillLabel(fav(), 'CAD')).toContain('Bus pass');
    expect(pillLabel(fav(), 'CAD')).toContain('45.00');
  });
  it('orders most used first, then most recently used, at most 8', () => {
    const list = [
      fav({ id: 'a', useCount: 1, lastUsedAt: '2026-12-10T00:00:00Z' }),
      fav({ id: 'b', useCount: 3 }),
      fav({ id: 'c', useCount: 1, lastUsedAt: '2026-12-15T00:00:00Z' }),
      ...Array.from({ length: 8 }, (_, i) => fav({ id: `x${i}`, useCount: 0 })),
    ];
    const ordered = orderFavourites(list);
    expect(ordered.map((f) => f.id).slice(0, 3)).toEqual(['b', 'c', 'a']);
    expect(ordered).toHaveLength(FAVOURITES_MAX);
  });
  it('finds the favourite with the same name and category', () => {
    expect(findMatch([fav()], 'bus pass ', 'c-transport')?.id).toBe('f1');
    expect(findMatch([fav()], 'Bus pass', 'c-food')).toBeNull();
  });
  it('is full only at 8 and when no favourite matches', () => {
    const eight = Array.from({ length: 8 }, (_, i) => fav({ id: `f${i}`, description: `Thing ${i}` }));
    expect(isFull(eight, 'New thing', null)).toBe(true);
    expect(isFull(eight, 'thing 3', 'c-transport')).toBe(false);
    expect(isFull(eight.slice(1), 'New thing', null)).toBe(false);
  });
});

describe('which budgets and entries get a heart (D-2, D-6, B-2 (b))', () => {
  it('own budget and the household budget, while they can be changed', () => {
    expect(canFavouriteBudget(budget())).toBe(true);
    expect(canFavouriteBudget(budget({ isMine: false, kind: 'household' }))).toBe(true);
    expect(canFavouriteBudget(budget({ isMine: false, ownerName: 'Kit' }))).toBe(false);
    expect(canFavouriteBudget(budget({ canEdit: false }))).toBe(false);
    expect(canFavouriteBudget(budget({ archivedAt: '2026-12-01T00:00:00Z' }))).toBe(false);
  });
  it('a live entry that is not a goal move and not split', () => {
    const entry = { id: 'e1', isMove: false, deletedAt: null };
    expect(canFavouriteEntry(entry, budget())).toBe(true);
    expect(canFavouriteEntry({ ...entry, isMove: true }, budget())).toBe(false);
    expect(canFavouriteEntry({ ...entry, deletedAt: '2026-12-16T00:00:00Z' }, budget())).toBe(false);
    expect(canFavouriteEntry(entry, budget(), new Map([['e1', 2]]))).toBe(false);
  });
  it('shows pills only for budgets the person can still add to', () => {
    const pills = pillsFor([fav(), fav({ id: 'f2', budgetId: 'b-kid' }), fav({ id: 'f3', budgetId: 'b-old' })], [
      budget(),
      budget({ id: 'b-kid', isMine: false }),
      budget({ id: 'b-old', archivedAt: '2026-12-01T00:00:00Z' }),
    ]);
    expect(pills.map((f) => f.id)).toEqual(['f1']);
  });
});

describe('filling the form from a pill (D-5)', () => {
  const categories = [{ id: 'c-transport', name: 'Transport' }] as never;
  it('fills everything with today\'s date', () => {
    expect(fillFromFavourite(fav(), [account()], categories, '2026-12-16')).toEqual({
      direction: 'expense',
      amountText: '45.00',
      description: 'Bus pass',
      accountId: 'a1',
      categoryId: 'c-transport',
      occurredOn: '2026-12-16',
    });
  });
  it('leaves out a category that is gone and uses the usual account when the saved one is gone', () => {
    const filled = fillFromFavourite(fav({ categoryId: 'c-gone', accountId: 'a-gone' }), [account()], categories, '2026-12-16');
    expect(filled.categoryId).toBeNull();
    expect(filled.accountId).toBe('a1');
  });
});

type Answer = { data: unknown; error: { code?: string; message?: string } | null } | 'throw';

function fakeDb(answers: Record<string, Answer>) {
  const calls: { op: string; args: unknown[] }[] = [];
  const reply = async (key: string) => {
    const answer = answers[key] ?? { data: [], error: null };
    if (answer === 'throw') throw new Error('offline');
    return answer;
  };
  const db = {
    rpc: (fn: string, args: unknown) => (calls.push({ op: 'rpc', args: [fn, args] }), reply(fn)),
    from: (table: string) => ({
      select: (columns: string) => (calls.push({ op: 'select', args: [table, columns] }), reply(`${table}:select`)),
      delete: () => {
        calls.push({ op: 'delete', args: [table] });
        return {
          eq: (c: string, v: string) => {
            calls.push({ op: 'eq', args: [c, v] });
            return { select: (cols: string) => (calls.push({ op: 'select', args: [cols] }), reply(`${table}:delete`)) };
          },
        };
      },
    }),
  } as unknown as FavouritesClient;
  return { db, calls };
}

describe('reading and saving', () => {
  it('reads the person\'s favourites and skips rows it can\'t read', async () => {
    const { db } = fakeDb({
      'favourites:select': {
        data: [
          { id: 'f1', budget_id: 'b1', balance_record_id: null, category_id: null, direction: 'expense', amount: '4.50', description: 'Milk', use_count: 2, last_used_at: 't' },
          { id: 'bad' },
        ],
        error: null,
      },
    });
    const list = await loadFavourites(db);
    expect(list).toHaveLength(1);
    expect(list?.[0]).toMatchObject({ id: 'f1', amount: 4.5, accountId: null, useCount: 2 });
  });
  it('gives null when favourites can\'t be read', async () => {
    expect(await loadFavourites(fakeDb({ 'favourites:select': 'throw' }).db)).toBeNull();
    expect(await loadFavourites(fakeDb({ 'favourites:select': { data: null, error: { code: '42501' } } }).db)).toBeNull();
  });
  it('asks the database to save, sending only the entry', async () => {
    const { db, calls } = fakeDb({ save_favourite: { data: { id: 'f1', created: true }, error: null } });
    expect(await saveFavourite(db, 'e1')).toEqual({ ok: true, created: true });
    expect(calls).toContainEqual({ op: 'rpc', args: ['save_favourite', { p_transaction_id: 'e1' }] });
  });
  it('says plainly when there are 8, when the entry can\'t be one, and when offline', async () => {
    const full = fakeDb({ save_favourite: { data: null, error: { code: 'P0001', message: 'favourites_full' } } });
    expect(await saveFavourite(full.db, 'e1')).toEqual({ ok: false, message: FAVOURITE_MESSAGES.full, full: true });
    const refused = fakeDb({ save_favourite: { data: null, error: { code: '42501', message: 'favourite_not_allowed' } } });
    expect(await saveFavourite(refused.db, 'e1')).toEqual({ ok: false, message: FAVOURITE_MESSAGES.notAllowed, full: false });
    const split = fakeDb({ save_favourite: { data: null, error: { code: 'P0001', message: 'favourite_split' } } });
    expect(await saveFavourite(split.db, 'e1')).toMatchObject({ ok: false, full: false });
    expect(await saveFavourite(fakeDb({ save_favourite: 'throw' }).db, 'e1')).toEqual({
      ok: false,
      message: FAVOURITE_MESSAGES.failed,
      full: false,
    });
  });
  it('removes one favourite by id, and a removal that reads back no row failed', async () => {
    const { db, calls } = fakeDb({ 'favourites:delete': { data: [{ id: 'f1' }], error: null } });
    expect(await removeFavourite(db, 'f1')).toBe(true);
    expect(calls).toContainEqual({ op: 'eq', args: ['id', 'f1'] });
    expect(await removeFavourite(fakeDb({}).db, 'f1')).toBe(false);
    expect(await removeFavourite(fakeDb({ 'favourites:delete': 'throw' }).db, 'f1')).toBe(false);
  });
});

describe('the screens (source checks)', () => {
  const read = (file: string) => readFileSync(join(__dirname, '..', 'app', '(app)', file), 'utf8');
  const lib = readFileSync(join(__dirname, 'favourites.ts'), 'utf8');
  it('Add spending has the pills and the heart, filled in the main colour', () => {
    const source = read('add-spending.tsx');
    expect(source).toContain('<FavouritePills');
    expect(source).toContain('onLongPress');
    expect(source).toContain('<HeartButton');
    expect(source).toContain("fill={on ? colors.dark : 'none'}");
    expect(source).toContain('saveFavourite(favClient, result.id)');
  });
  it('Transactions has a heart that adds or removes the favourite, never the entry', () => {
    const source = read('transactions.tsx');
    expect(source).toContain('canFavouriteEntry(entry, ok.budget, ok.splitCounts)');
    expect(source).toContain('removeFavourite(favClient, current.id)');
    expect(source).toContain("fill={heart.on ? colors.dark : 'none'}");
  });
  it('never sends whose favourite it is: the database decides', () => {
    expect(lib).not.toContain('person_id');
    expect(read('add-spending.tsx')).not.toContain('person_id');
    expect(read('transactions.tsx')).not.toContain('person_id');
    expect(lib).not.toMatch(/from\('favourites'\)\s*\.\s*(insert|update|upsert)/);
  });
});

describe('onlyFavourites (STEW-170)', () => {
  it('keeps the entries whose name and category match a favourite, in order', () => {
    const favs = [
      { id: 'f1', budgetId: 'b', description: 'Bus pass', categoryId: 'c-t', direction: 'expense', amount: 3, accountId: null, createdAt: '2026-12-01T00:00:00Z' },
    ] as unknown as Parameters<typeof onlyFavourites>[1];
    const entries = [
      { id: 'e1', description: 'Bus pass', categoryId: 'c-t' },
      { id: 'e2', description: 'Bus pass', categoryId: 'c-x' },
      { id: 'e3', description: 'bus pass ', categoryId: 'c-t' },
      { id: 'e4', description: 'Lunch', categoryId: null },
    ];
    expect(onlyFavourites(entries, favs).map((e) => e.id)).toEqual(entries.filter((e) => favs.some((f) => matchKey(e.description, e.categoryId) === matchKey(f.description, f.categoryId))).map((e) => e.id));
    expect(onlyFavourites(entries, favs).map((e) => e.id)).toContain('e1');
    expect(onlyFavourites(entries, favs).map((e) => e.id)).not.toContain('e2');
    expect(onlyFavourites(entries, [])).toEqual([]);
  });
  it('words the filter for screen readers and an empty month', () => {
    expect(FAVOURITE_TEXT.onlyFavouritesLabel(false)).toBe('Show favourites only');
    expect(FAVOURITE_TEXT.noneThisMonth('December')).toBe('No entries from your favourites in December.');
  });
});
