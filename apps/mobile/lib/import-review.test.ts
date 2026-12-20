import { describe, expect, it, vi } from 'vitest';
import type { Category, CategoryTableClient } from './categories';
import {
  addCategoryForRow,
  REVIEW_COLUMNS,
  REVIEW_TEXT,
  approveAllIds,
  approveAllLabel,
  approveRows,
  loadReview,
  offeredCategories,
  removeRows,
  reviewCountLine,
  rowAmountLabel,
  rowCategoryLabel,
  setRowCategory,
  toReviewRow,
  type ReviewClient,
  type ReviewRow,
} from './import-review';
import { formatMoney } from './money';
import { ENTRY_MESSAGES } from './transactions';

// DIP-STEW-140 D-3: the Import page's review list.
const row = (over: Partial<ReviewRow> = {}): ReviewRow => ({
  id: 'r1',
  budgetId: 'b1',
  accountId: 'a1',
  occurredOn: '2026-12-01',
  description: 'Groceries',
  amount: 54.2,
  direction: 'expense',
  categoryId: null,
  looksLikeCopy: false,
  ...over,
});

const CATEGORIES: Category[] = [
  { id: 'c-wage', name: 'Wages', kind: 'income' },
  { id: 'c-food', name: 'Groceries' },
  { id: 'c-allow', name: 'Allowance', kind: 'income' },
  { id: 'c-bus', name: 'Bus' },
];

describe('the list’s words', () => {
  it('counts rows and copies', () => {
    expect(reviewCountLine([])).toBe('0 rows to review');
    expect(reviewCountLine([row()])).toBe('1 row to review');
    expect(reviewCountLine([row(), row({ id: 'r2', looksLikeCopy: true })])).toBe('2 rows to review, 1 looks like a copy');
    expect(reviewCountLine([row({ looksLikeCopy: true }), row({ id: 'r2', looksLikeCopy: true })])).toBe(
      '2 rows to review, 2 look like copies',
    );
  });

  it('shows the category picked, or No category', () => {
    expect(rowCategoryLabel(row({ categoryId: 'c-food' }), CATEGORIES)).toBe('Groceries');
    expect(rowCategoryLabel(row(), CATEGORIES)).toBe(REVIEW_TEXT.noCategory);
    expect(rowCategoryLabel(row({ categoryId: 'c-gone' }), CATEGORIES)).toBe(REVIEW_TEXT.noCategory);
  });

  it('shows amounts with their sign', () => {
    expect(rowAmountLabel(row(), 'CAD')).toBe(`−${formatMoney(54.2, 'CAD')}`);
    expect(rowAmountLabel(row({ direction: 'income', amount: 20 }), 'CAD')).toBe(`+${formatMoney(20, 'CAD')}`);
  });
});

describe('B-3 (a): Approve all skips rows that look like copies', () => {
  const rows = [row(), row({ id: 'r2', looksLikeCopy: true }), row({ id: 'r3' })];

  it('approves every other row', () => {
    expect(approveAllIds(rows)).toEqual(['r1', 'r3']);
    expect(approveAllLabel(rows)).toBe('Approve all (2)');
  });

  it('approves nothing when only copies are left', () => {
    expect(approveAllIds([row({ looksLikeCopy: true })])).toEqual([]);
    expect(approveAllLabel([row({ looksLikeCopy: true })])).toBe('Approve all');
  });
});

describe('the category picker', () => {
  it('offers Money out first for a spent row, by name', () => {
    expect(offeredCategories(CATEGORIES, 'expense').map((c) => c.name)).toEqual(['Bus', 'Groceries', 'Allowance', 'Wages']);
  });

  it('offers Money in first for an in row', () => {
    expect(offeredCategories(CATEGORIES, 'income').map((c) => c.name)).toEqual(['Allowance', 'Wages', 'Bus', 'Groceries']);
  });
});

describe('reading a row from the list', () => {
  const raw = {
    id: 'r1',
    budget_id: 'b1',
    balance_record_id: 'a1',
    occurred_on: '2026-12-01',
    description: 'Groceries',
    amount: '54.20',
    direction: 'expense',
    category_id: 'c-food',
    looks_like_copy: true,
  };

  it('reads the view’s columns, amounts given as text too', () => {
    expect(toReviewRow(raw)).toEqual(row({ categoryId: 'c-food', looksLikeCopy: true }));
    expect(toReviewRow({ ...raw, amount: 54.2, category_id: null, looks_like_copy: null })).toEqual(row());
  });

  it('drops a row it can’t read', () => {
    expect(toReviewRow({ ...raw, direction: 'transfer' })).toBeNull();
    expect(toReviewRow({ ...raw, amount: 'ten' })).toBeNull();
    expect(toReviewRow({ ...raw, id: undefined })).toBeNull();
  });

  it('selects only the columns the grant check lists', () => {
    expect(REVIEW_COLUMNS.split(',').map((c) => c.trim())).toEqual([
      'id',
      'budget_id',
      'balance_record_id',
      'occurred_on',
      'description',
      'amount',
      'direction',
      'category_id',
      'looks_like_copy',
    ]);
  });
});

function fakeClient(over: { list?: unknown; listError?: unknown; rpc?: unknown; update?: unknown; del?: unknown } = {}) {
  const order2 = vi.fn().mockResolvedValue({ data: over.list ?? [], error: over.listError ?? null });
  const order1 = vi.fn(() => ({ order: order2 }));
  const select = vi.fn(() => ({ order: order1 }));
  const eq = vi.fn().mockResolvedValue(over.update ?? { error: null });
  const update = vi.fn(() => ({ eq }));
  const inIds = vi.fn().mockResolvedValue(over.del ?? { error: null });
  const del = vi.fn(() => ({ in: inIds }));
  const from = vi.fn((table: string) => (table === 'import_review' ? { select } : { update, delete: del }));
  const rpc = vi.fn().mockResolvedValue(over.rpc ?? { data: 2, error: null });
  const client = { from, rpc } as unknown as ReviewClient;
  return { client, from, select, order1, order2, update, eq, del, inIds, rpc };
}

describe('loading the list', () => {
  it('reads the household’s list, oldest date first', async () => {
    const f = fakeClient({ list: [{ id: 'x' }] });
    await expect(loadReview(f.client)).resolves.toEqual([]);
    expect(f.from).toHaveBeenCalledWith('import_review');
    expect(f.select).toHaveBeenCalledWith(REVIEW_COLUMNS);
    expect(f.order1).toHaveBeenCalledWith('occurred_on', { ascending: true });
    expect(f.order2).toHaveBeenCalledWith('created_at', { ascending: true });
  });

  it('gives null when the list can’t be read', async () => {
    await expect(loadReview(fakeClient({ listError: { code: '42501' } }).client)).resolves.toBeNull();
  });
});

describe('changing the list', () => {
  it('saves a category pick on one row', async () => {
    const f = fakeClient();
    await expect(setRowCategory(f.client, 'r1', 'c-food')).resolves.toMatchObject({ ok: true });
    expect(f.from).toHaveBeenCalledWith('import_rows');
    expect(f.update).toHaveBeenCalledWith({ category_id: 'c-food' });
    expect(f.eq).toHaveBeenCalledWith('id', 'r1');
  });

  it('says so when a pick is refused', async () => {
    const f = fakeClient({ update: { error: { code: '23503' } } });
    await expect(setRowCategory(f.client, 'r1', 'c-gone')).resolves.toEqual({ ok: false, message: ENTRY_MESSAGES.gone });
  });

  it('removes rows, and makes no call for none', async () => {
    const f = fakeClient();
    await expect(removeRows(f.client, ['r1', 'r2'])).resolves.toEqual({ ok: true, message: 'Removed 2 rows.', count: 2 });
    expect(f.inIds).toHaveBeenCalledWith('id', ['r1', 'r2']);
    const g = fakeClient();
    await expect(removeRows(g.client, [])).resolves.toMatchObject({ ok: true, count: 0 });
    expect(g.from).not.toHaveBeenCalled();
  });

  it('approves through the one database step and reports the count', async () => {
    const f = fakeClient();
    await expect(approveRows(f.client, ['r1', 'r3'])).resolves.toEqual({ ok: true, message: 'Added 2 entries.', count: 2 });
    expect(f.rpc).toHaveBeenCalledWith('approve_import_rows', { p_row_ids: ['r1', 'r3'] });
    expect(f.from).not.toHaveBeenCalled();
  });

  it('says so when approving is refused or fails, and makes no call for none', async () => {
    await expect(approveRows(fakeClient({ rpc: { data: null, error: { code: '42501' } } }).client, ['r1'])).resolves.toEqual({
      ok: false,
      message: ENTRY_MESSAGES.notAllowed,
    });
    await expect(approveRows(fakeClient({ rpc: { data: null, error: { code: '23503' } } }).client, ['r1'])).resolves.toEqual({
      ok: false,
      message: ENTRY_MESSAGES.gone,
    });
    const f = fakeClient();
    (f.rpc as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('offline'));
    await expect(approveRows(f.client, ['r1'])).resolves.toEqual({ ok: false, message: ENTRY_MESSAGES.failed });
    const g = fakeClient();
    await expect(approveRows(g.client, [])).resolves.toMatchObject({ ok: true, count: 0 });
    expect(g.rpc).not.toHaveBeenCalled();
  });
});

describe('the screen (source checks)', () => {
  it('approves and removes only through this file, and shows the list on the Import page', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const page = readFileSync(resolve(__dirname, '../app/(app)/import.tsx'), 'utf8');
    expect(page).toMatch(/<ImportReview\b/);
    expect(page).toMatch(/loadReview\(/);
    expect(page).not.toMatch(/\.rpc\(/);
    const list = readFileSync(resolve(__dirname, '../components/ImportReview.tsx'), 'utf8');
    expect(list).toContain('approveAllIds');
    expect(list).not.toMatch(/\.from\(|\.rpc\(/);
  });
});

describe('a new category from a review row (STEW-169)', () => {
  function categoryClient(rows: { id: string; name: string; kind: string }[], insertError: unknown = null) {
    const insert = vi.fn().mockResolvedValue({ error: insertError });
    const is = vi.fn().mockResolvedValue({ data: rows, error: null });
    const select = vi.fn(() => ({ is }));
    const from = vi.fn(() => ({ insert, select }));
    return { client: { from } as unknown as CategoryTableClient, insert };
  }
  const existing: Category[] = [{ id: 'c-food', name: 'Food', kind: 'expense' }];

  it('adds a category of the row’s type and picks it on the row', async () => {
    const cats = categoryClient([...existing, { id: 'c-gift', name: 'Gifts in', kind: 'income' }]);
    const review = fakeClient();
    const result = await addCategoryForRow(cats.client, review.client, 'hh-1', '  Gifts in ', { id: 'r1', direction: 'income' }, existing);
    expect(result).toMatchObject({ ok: true, categoryId: 'c-gift' });
    expect(cats.insert).toHaveBeenCalledWith([{ household_id: 'hh-1', name: 'Gifts in', kind: 'income' }]);
    expect(review.update).toHaveBeenCalledWith({ category_id: 'c-gift' });
  });
  it('makes a Money out category for a spent row', async () => {
    const cats = categoryClient([...existing, { id: 'c-car', name: 'Car', kind: 'expense' }]);
    await addCategoryForRow(cats.client, fakeClient().client, 'hh-1', 'Car', { id: 'r1', direction: 'expense' }, existing);
    expect(cats.insert).toHaveBeenCalledWith([{ household_id: 'hh-1', name: 'Car' }]);
  });
  it('keeps the category rules: no duplicate, no empty name, nothing without a household', async () => {
    const cats = categoryClient(existing);
    expect((await addCategoryForRow(cats.client, fakeClient().client, 'hh-1', 'food', { id: 'r1', direction: 'expense' }, existing)).ok).toBe(false);
    expect((await addCategoryForRow(cats.client, fakeClient().client, 'hh-1', '  ', { id: 'r1', direction: 'expense' }, existing)).ok).toBe(false);
    expect(await addCategoryForRow(cats.client, fakeClient().client, null, 'Car', { id: 'r1', direction: 'expense' }, existing)).toEqual({
      ok: false,
      message: ENTRY_MESSAGES.failed,
    });
    expect(cats.insert).not.toHaveBeenCalled();
  });
  it('names the new category by the row’s type', () => {
    expect(REVIEW_TEXT.newCategoryLabel(true)).toBe('New Money in category');
    expect(REVIEW_TEXT.newCategoryLabel(false)).toBe('New Money out category');
  });
});
