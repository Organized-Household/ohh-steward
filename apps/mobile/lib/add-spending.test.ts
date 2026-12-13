import { describe, expect, it } from 'vitest';
import { ADD_SPENDING_PATH, addSpendingHref, editEntryHref, readBudgetParam, readEntryParam } from './add-spending';

// DIP-S6.1 D-5 (TC-6.1-2): the "+" button's address, and reading it back for S6.3.
const ID = '3f2b8c1e-6a4d-4e5f-9b7a-0c1d2e3f4a5b';

describe('addSpendingHref', () => {
  it('opens Add spending', () => {
    expect(ADD_SPENDING_PATH).toBe('/add-spending');
    expect(addSpendingHref()).toBe('/add-spending');
    expect(addSpendingHref(null)).toBe('/add-spending');
  });

  it('carries the budget being looked at', () => {
    expect(addSpendingHref(ID)).toBe(`/add-spending?budget=${ID}`);
    expect(addSpendingHref(ID.toUpperCase())).toBe(`/add-spending?budget=${ID.toUpperCase()}`);
  });

  it('never carries anything that is not a UUID', () => {
    for (const bad of ['', ' ', 'abc', `${ID}&x=1`, `../${ID}`, `${ID} `, '/home', `${ID}x`]) {
      expect(addSpendingHref(bad)).toBe('/add-spending');
    }
  });
});

describe('readBudgetParam', () => {
  it('reads a UUID back', () => {
    expect(readBudgetParam(ID)).toBe(ID);
    expect(readBudgetParam(addSpendingHref(ID).split('=')[1])).toBe(ID);
  });

  it('gives null for anything else', () => {
    for (const bad of [undefined, '', 'abc', [ID], [ID, ID], `${ID};drop`, ` ${ID}`]) {
      expect(readBudgetParam(bad)).toBeNull();
    }
  });
});

describe('editEntryHref and readEntryParam (DIP-S6.3 B-2)', () => {
  it('opens one entry to edit and reads its id back', () => {
    expect(editEntryHref(ID)).toBe(`/add-spending?entry=${ID}`);
    expect(readEntryParam(editEntryHref(ID).split('=')[1])).toBe(ID);
  });
  it('never carries or reads anything that is not a UUID', () => {
    for (const bad of ['', 'abc', `${ID}&budget=x`, `${ID} `]) expect(editEntryHref(bad)).toBe('/add-spending');
    for (const bad of [undefined, '', 'abc', [ID], `${ID};drop`]) expect(readEntryParam(bad)).toBeNull();
  });
});
