import { describe, expect, it } from 'vitest';
import {
  addCategories,
  addDefaultCategories,
  CATEGORY_MESSAGES,
  categoryNameError,
  deleteCategory,
  loadCategories,
  loadDefaultCategories,
  loadDeletedCategories,
  loadHouseholdId,
  messageFor,
  normalizeName,
  renameCategory,
  restoreCategory,
  showSuggestion,
  sortCategories,
  type Category,
  type CategoryTableClient,
  type DefaultCategoriesClient,
  type HouseholdIdClient,
} from './categories';

// DIP-S5.4 Tests (Vitest). The database is the real gate; these cover every decision the phone makes.
type Answer = { data: unknown; error: { code?: string } | null } | 'throw';

function fakeDb(answer: Answer) {
  const calls: { op: string; args: unknown[] }[] = [];
  const reply = async () => {
    if (answer === 'throw') throw new Error('offline');
    return answer;
  };
  const db: CategoryTableClient = {
    from: (table) => ({
      select: (columns) => ({
        is: (column, value) => {
          calls.push({ op: 'select', args: [table, columns, column, value] });
          return reply();
        },
        not: (column, operator, value) => {
          calls.push({ op: 'selectDeleted', args: [table, columns, column, operator, value] });
          return reply();
        },
      }),
      insert: (rows) => {
        calls.push({ op: 'insert', args: [table, rows] });
        return reply();
      },
      update: (values) => ({
        eq: (column, value) => ({
          select: (columns) => {
            calls.push({ op: 'update', args: [table, values, column, value, columns] });
            return reply();
          },
        }),
      }),
    }),
  };
  return { db, calls };
}

const H = 'household-1';
const fun: Category = { id: 'c-fun', name: 'Fun' };
const books: Category = { id: 'c-books', name: 'Books' };

describe('starter list', () => {
  it('shows to parents only while there are no live categories', () => {
    expect(showSuggestion(true, [], false)).toBe(true);
    expect(showSuggestion(true, [fun], false)).toBe(false);
    expect(showSuggestion(false, [], false)).toBe(false);
    expect(showSuggestion(true, [], true)).toBe(false);
  });

  it('shows again after a parent deletes every category (live list empty again)', async () => {
    // Deleted rows never come back from loadCategories, so an all-deleted household reads as empty.
    const { db, calls } = fakeDb({ data: [], error: null });
    const live = await loadCategories(db);
    expect(calls[0]?.args).toEqual(['categories', 'id, name, kind', 'deleted_at', null]);
    expect(live).toEqual([]);
    expect(showSuggestion(true, live ?? [], false)).toBe(true);
  });
});

describe('names', () => {
  it('trims outer spaces only', () => {
    expect(normalizeName('  Eating  out  ')).toBe('Eating  out');
  });

  it('needs a name', () => {
    expect(categoryNameError('   ', [])).toBe(CATEGORY_MESSAGES.empty);
  });

  it('counts length in characters a person sees', () => {
    expect(categoryNameError('🍕'.repeat(60), [])).toBeNull();
    expect(categoryNameError('🍕'.repeat(61), [])).toBe('Use 60 characters or fewer.');
    expect(categoryNameError(` ${'a'.repeat(60)} `, [])).toBeNull();
  });

  it('refuses a live name, ignoring case and outer spaces', () => {
    for (const typed of ['Fun', 'fun', ' FUN ']) {
      expect(categoryNameError(typed, [books, fun])).toBe('You already have a category called “Fun”.');
    }
    expect(categoryNameError('Fun stuff', [fun])).toBeNull();
  });

  it('allows a rename to its own name in another case', () => {
    expect(categoryNameError('FUN', [fun, books], fun.id)).toBeNull();
    expect(categoryNameError('books', [fun, books], fun.id)).toBe('You already have a category called “Books”.');
  });

  it('sorts by name, case ignored', () => {
    const list = [{ id: '1', name: 'school' }, { id: '2', name: 'Bills' }, { id: '3', name: 'eating out' }, { id: '4', name: 'Fun' }];
    expect(sortCategories(list).map((c) => c.name)).toEqual(['Bills', 'eating out', 'Fun', 'school']);
  });
});

describe('messages', () => {
  it('maps database refusals to plain words', () => {
    expect(messageFor({ code: '23505' }, ' Fun ')).toBe('You already have a category called “Fun”.');
    expect(messageFor({ code: '42501' }, 'Fun')).toBe('Only parents can change categories.');
    expect(messageFor({ code: '23514' }, 'Fun')).toBe('Use 60 characters or fewer.');
    expect(messageFor({ code: '08006' }, 'Fun')).toBe("Couldn't save. Check your connection and try again.");
    expect(messageFor(null, 'Fun')).toBe("Couldn't save. Check your connection and try again.");
  });
});

describe('loading', () => {
  it('reads live rows and sorts them', async () => {
    const { db } = fakeDb({ data: [{ id: 'b', name: 'school' }, { id: 'a', name: 'Bills' }], error: null });
    expect(await loadCategories(db)).toEqual([{ id: 'a', name: 'Bills' }, { id: 'b', name: 'school' }]);
  });

  it('gives null for errors, odd answers or no connection', async () => {
    expect(await loadCategories(fakeDb({ data: null, error: { code: '42501' } }).db)).toBeNull();
    expect(await loadCategories(fakeDb({ data: [{ id: 1, name: 'x' }], error: null }).db)).toBeNull();
    expect(await loadCategories(fakeDb({ data: {}, error: null }).db)).toBeNull();
    expect(await loadCategories(fakeDb('throw').db)).toBeNull();
  });

  it('reads the household id from exactly one row', async () => {
    const make = (answer: Answer): HouseholdIdClient => ({
      from: () => ({
        select: async () => {
          if (answer === 'throw') throw new Error('offline');
          return answer;
        },
      }),
    });
    expect(await loadHouseholdId(make({ data: [{ id: H }], error: null }))).toBe(H);
    expect(await loadHouseholdId(make({ data: [], error: null }))).toBeNull();
    expect(await loadHouseholdId(make({ data: [{ id: H }, { id: 'h2' }], error: null }))).toBeNull();
    expect(await loadHouseholdId(make({ data: null, error: { code: 'x' } }))).toBeNull();
    expect(await loadHouseholdId(make('throw'))).toBeNull();
  });
});

describe('adding', () => {
  it('sends only the trimmed name with the household', async () => {
    const { db, calls } = fakeDb({ data: null, error: null });
    expect(await addCategories(db, H, ['  Garden  '], [fun])).toEqual({ ok: true, message: 'Category added.' });
    expect(calls).toEqual([{ op: 'insert', args: ['categories', [{ household_id: H, name: 'Garden' }]] }]);
  });

  it('refuses a duplicate on the phone without calling the database', async () => {
    const { db, calls } = fakeDb({ data: null, error: null });
    expect(await addCategories(db, H, ['fun '], [fun])).toEqual({
      ok: false,
      message: 'You already have a category called “Fun”.',
    });
    expect(await addCategories(db, H, ['  '], [fun])).toEqual({ ok: false, message: 'Enter a name.' });
    expect(calls).toEqual([]);
  });

  it('maps the database duplicate when the phone list was out of date', async () => {
    const { db } = fakeDb({ data: null, error: { code: '23505' } });
    expect(await addCategories(db, H, ['Fun'], [])).toEqual({
      ok: false,
      message: 'You already have a category called “Fun”.',
    });
  });

  it('refuses a child or other adult with the plain message', async () => {
    const { db } = fakeDb({ data: null, error: { code: '42501' } });
    expect(await addCategories(db, H, ['Games'], [])).toEqual({
      ok: false,
      message: 'Only parents can change categories.',
    });
  });

  it('says to check the connection when the call fails', async () => {
    expect(await addCategories(fakeDb('throw').db, H, ['Games'], [])).toEqual({
      ok: false,
      message: "Couldn't save. Check your connection and try again.",
    });
  });
});

describe('renaming and deleting', () => {
  it('renames with the trimmed name', async () => {
    const { db, calls } = fakeDb({ data: [{ id: fun.id }], error: null });
    expect(await renameCategory(db, fun, ' Treats ', [fun, books])).toEqual({ ok: true, message: 'Category renamed.' });
    expect(calls[0]?.args).toEqual(['categories', { name: 'Treats' }, 'id', fun.id, 'id']);
  });

  it('refuses a rename into another live name without calling the database', async () => {
    const { db, calls } = fakeDb({ data: [{ id: fun.id }], error: null });
    expect(await renameCategory(db, fun, 'BOOKS', [fun, books])).toEqual({
      ok: false,
      message: 'You already have a category called “Books”.',
    });
    expect(calls).toEqual([]);
  });

  it('treats a change that touched no row as refused', async () => {
    const { db } = fakeDb({ data: [], error: null });
    expect(await renameCategory(db, fun, 'Treats', [fun])).toEqual({ ok: false, message: 'Only parents can change categories.' });
    expect(await deleteCategory(db, fun)).toEqual({ ok: false, message: 'Only parents can change categories.' });
  });

  it('deletes by setting deleted_at only', async () => {
    const { db, calls } = fakeDb({ data: [{ id: fun.id }], error: null });
    const now = new Date('2026-12-13T12:00:00Z');
    expect(await deleteCategory(db, fun, now)).toEqual({ ok: true, message: 'Category deleted.' });
    expect(calls[0]?.args).toEqual(['categories', { deleted_at: '2026-12-13T12:00:00.000Z' }, 'id', fun.id, 'id']);
  });

  it('maps a database duplicate on rename', async () => {
    const { db } = fakeDb({ data: null, error: { code: '23505' } });
    expect(await renameCategory(db, fun, 'Books', [fun])).toEqual({
      ok: false,
      message: 'You already have a category called “Books”.',
    });
  });
});

// DIP-S5.5 B-1 (a): parents restore a deleted category.
describe('deleted categories (S5.5)', () => {
  it('loads the deleted ones, sorted, asking for rows whose deleted_at is set', async () => {
    const { db, calls } = fakeDb({ data: [fun, books], error: null });
    expect(await loadDeletedCategories(db)).toEqual([books, fun]);
    expect(calls).toEqual([{ op: 'selectDeleted', args: ['categories', 'id, name', 'deleted_at', 'is', null] }]);
  });

  it('gives null when the answer is unreadable or fails', async () => {
    expect(await loadDeletedCategories(fakeDb({ data: null, error: { code: 'x' } }).db)).toBeNull();
    expect(await loadDeletedCategories(fakeDb('throw').db)).toBeNull();
    expect(await loadDeletedCategories(fakeDb({ data: [{ id: 1 }], error: null }).db)).toBeNull();
  });

  it('restores by clearing deleted_at on that one row', async () => {
    const { db, calls } = fakeDb({ data: [{ id: fun.id }], error: null });
    expect(await restoreCategory(db, fun, [books])).toEqual({ ok: true, message: CATEGORY_MESSAGES.restored });
    expect(calls).toEqual([{ op: 'update', args: ['categories', { deleted_at: null }, 'id', fun.id, 'id'] }]);
  });

  it('refuses without a call when a live category has the same name (case and spaces ignored)', async () => {
    const { db, calls } = fakeDb({ data: [], error: null });
    const live: Category = { id: 'c-2', name: ' fun ' };
    expect(await restoreCategory(db, fun, [live])).toEqual({ ok: false, message: CATEGORY_MESSAGES.restoreDuplicate(' fun ') });
    expect(calls).toEqual([]);
  });

  it('maps the database refusals', async () => {
    expect(await restoreCategory(fakeDb({ data: null, error: { code: '23505' } }).db, fun, [])).toEqual({
      ok: false,
      message: CATEGORY_MESSAGES.restoreDuplicate('Fun'),
    });
    expect(await restoreCategory(fakeDb({ data: [], error: null }).db, fun, [])).toEqual({
      ok: false,
      message: CATEGORY_MESSAGES.notAllowed,
    });
    expect(await restoreCategory(fakeDb('throw').db, fun, [])).toEqual({ ok: false, message: CATEGORY_MESSAGES.failed });
  });
});

// STEW-188 (DIP-STEW-188): the default list comes from the database.
type Reply = { data: unknown; error: { code?: string } | null } | 'throw';

function defaultsDb(read: Reply, add: Reply = { data: 0, error: null }) {
  const calls: { op: string; args: unknown[] }[] = [];
  const answer = async (reply: Reply) => {
    if (reply === 'throw') throw new Error('offline');
    return reply;
  };
  const db: DefaultCategoriesClient = {
    from: (table) => ({
      select: (columns) => ({
        order: (column) => {
          calls.push({ op: 'read', args: [table, columns, column] });
          return answer(read);
        },
      }),
    }),
    rpc: (fn, args) => {
      calls.push({ op: 'rpc', args: [fn, args] });
      return answer(add);
    },
  };
  return { db, calls };
}

describe('default list (STEW-188)', () => {
  it('reads the names and kinds in the list order', async () => {
    const { db, calls } = defaultsDb({
      data: [
        { name: 'Groceries', kind: 'expense', sort_order: 10 },
        { name: ' Salary ', kind: 'income', sort_order: 20 },
        { name: 'Other', kind: null, sort_order: 30 },
      ],
      error: null,
    });
    expect(await loadDefaultCategories(db)).toEqual([
      { name: 'Groceries', kind: 'expense' },
      { name: 'Salary', kind: 'income' },
      { name: 'Other', kind: 'expense' },
    ]);
    expect(calls).toEqual([{ op: 'read', args: ['default_categories', 'name, kind, sort_order', 'sort_order'] }]);
  });

  it('gives an empty list when every row is inactive, and null when it cannot be read', async () => {
    expect(await loadDefaultCategories(defaultsDb({ data: [], error: null }).db)).toEqual([]);
    expect(await loadDefaultCategories(defaultsDb({ data: null, error: { code: '42501' } }).db)).toBeNull();
    expect(await loadDefaultCategories(defaultsDb({ data: [{ name: '' }], error: null }).db)).toBeNull();
    expect(await loadDefaultCategories(defaultsDb({ data: {}, error: null }).db)).toBeNull();
    expect(await loadDefaultCategories(defaultsDb('throw').db)).toBeNull();
  });

  it('asks the database to add the whole list, or only the picked names', async () => {
    const all = defaultsDb({ data: [], error: null }, { data: 13, error: null });
    expect(await addDefaultCategories(all.db)).toEqual({ ok: true, message: 'Categories added.' });
    expect(all.calls).toEqual([{ op: 'rpc', args: ['add_default_categories', {}] }]);
    const picked = defaultsDb({ data: [], error: null }, { data: 2, error: null });
    expect(await addDefaultCategories(picked.db, ['Groceries', 'Other'])).toEqual({ ok: true, message: 'Categories added.' });
    expect(picked.calls).toEqual([{ op: 'rpc', args: ['add_default_categories', { p_names: ['Groceries', 'Other'] }] }]);
  });

  it('sends nothing when every suggestion was removed', async () => {
    const { db, calls } = defaultsDb({ data: [], error: null });
    expect(await addDefaultCategories(db, [])).toEqual({ ok: false, message: 'Enter a name.' });
    expect(calls).toEqual([]);
  });

  it('reloads when nothing was added because someone else added them first', async () => {
    expect(await addDefaultCategories(defaultsDb({ data: [], error: null }, { data: 0, error: null }).db)).toEqual({
      ok: false,
      message: 'Someone else just added categories, so the list was reloaded.',
      reload: true,
    });
  });

  it('maps refusals and failures to the plain messages', async () => {
    const refused = defaultsDb({ data: [], error: null }, { data: null, error: { code: '42501' } });
    expect(await addDefaultCategories(refused.db)).toEqual({ ok: false, message: 'Only parents can change categories.' });
    const odd = defaultsDb({ data: [], error: null }, { data: 'x', error: null });
    expect(await addDefaultCategories(odd.db)).toEqual({ ok: false, message: "Couldn't save. Check your connection and try again." });
    expect(await addDefaultCategories(defaultsDb({ data: [], error: null }, 'throw').db)).toEqual({
      ok: false,
      message: "Couldn't save. Check your connection and try again.",
    });
  });
});
