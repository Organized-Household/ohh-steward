import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearPages, isGoodRead, nextShown, pageEpoch, readPage, writePage } from './page-cache';

const source = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8');

describe('STEW-156 page store', () => {
  beforeEach(() => clearPages());

  it('gives a page back the last data stored for the same person (AC1)', () => {
    expect(writePage('u1', 'accounts', ['a'], pageEpoch())).toBe(true);
    expect(readPage('u1', 'accounts')).toEqual(['a']);
    expect(readPage('u1', 'goals:')).toBeNull();
  });

  it('never shows one person what another read (AC5)', () => {
    writePage('u1', 'accounts', ['a'], pageEpoch());
    expect(readPage('u2', 'accounts')).toBeNull();
    // The other person's store was emptied, so the first person's data is gone too.
    expect(readPage('u1', 'accounts')).toBeNull();
    writePage('u1', 'people', 1, pageEpoch());
    writePage('u2', 'people', 2, pageEpoch());
    expect(readPage('u2', 'people')).toBe(2);
    expect(readPage('u1', 'people')).toBeNull();
  });

  it('is empty after a sign-out or lock, and refuses a read that began before it (AC5)', () => {
    const started = pageEpoch();
    writePage('u1', 'accounts', ['a'], started);
    clearPages();
    expect(readPage('u1', 'accounts')).toBeNull();
    expect(writePage('u1', 'accounts', ['late'], started)).toBe(false);
    expect(readPage('u1', 'accounts')).toBeNull();
  });

  it('stores nothing for no one', () => {
    expect(writePage(null, 'accounts', ['a'], pageEpoch())).toBe(false);
    expect(readPage(null, 'accounts')).toBeNull();
  });

  it('counts a failed read as not worth keeping', () => {
    expect(isGoodRead('error')).toBe(false);
    expect(isGoodRead({ status: 'error' })).toBe(false);
    expect(isGoodRead(null)).toBe(false);
    expect(isGoodRead({ status: 'ok' })).toBe(true);
    expect(isGoodRead({ status: 'no-budget' })).toBe(true);
    expect(isGoodRead([])).toBe(true);
  });
});

describe('STEW-156 what a reload shows', () => {
  const good = { key: 'goals:', value: { status: 'ok' } as { status: string } };

  it('a failed quiet reload keeps what is shown and says nothing (AC3)', () => {
    expect(nextShown(good, 'goals:', { status: 'error' }, true)).toBe(good);
  });

  it('a visible reload (pull to refresh) shows the problem (AC3, AC4)', () => {
    expect(nextShown(good, 'goals:', { status: 'error' }, false)).toEqual({ key: 'goals:', value: { status: 'error' } });
  });

  it('a quiet reload that worked updates in place (AC1, AC2)', () => {
    expect(nextShown(good, 'goals:', { status: 'ok', n: 2 } as { status: string }, true)).toEqual({ key: 'goals:', value: { status: 'ok', n: 2 } });
  });

  it('with nothing shown yet, or another view shown, a failed quiet read shows the problem', () => {
    expect(nextShown(null, 'goals:', { status: 'error' }, true)).toEqual({ key: 'goals:', value: { status: 'error' } });
    expect(nextShown(good, 'goals:b2', { status: 'error' }, true)).toEqual({ key: 'goals:b2', value: { status: 'error' } });
  });
});

describe('STEW-156 every page that shows changing data uses the store', () => {
  const pages = [
    'app/(app)/accounts.tsx',
    'app/(app)/allowance.tsx',
    'app/(app)/goal.tsx',
    'app/(app)/goals.tsx',
    'app/(app)/transactions.tsx',
    'app/(app)/people.tsx',
    'app/(app)/household.tsx',
    'app/(app)/delete-account.tsx',
    'app/(app)/home.tsx',
    'components/BudgetHome.tsx',
    'components/ChildHome.tsx',
    'components/TwoStepSection.tsx',
  ];

  it.each(pages)('%s reads through usePageData', (path) => {
    expect(source(path)).toMatch(/usePageData</);
  });

  it('the hook reads quietly on focus and on a return from the background', () => {
    const hook = source('lib/use-page-data.ts');
    expect(hook).toMatch(/useFocusEffect\(/);
    expect(hook).toMatch(/void run\(true\);/);
    expect(hook).toMatch(/next === 'active'\) void run\(true\)/);
  });

  it('the store is emptied at sign-out and at the lock', () => {
    expect(source('lib/session.tsx')).toMatch(/state\.status === 'signed-out' \|\| state\.status === 'locked'\) clearPages\(\)/);
  });

  it('Home leaves the plan being edited alone, and the leftover card keeps what is typed', () => {
    expect(source('components/BudgetHome.tsx')).toMatch(/usePageData<Home>\(`home:\$\{picked \?\? ''\}`, .*, !editing\);/);
    expect(source('components/LeftoverCard.tsx')).toMatch(/if \(offerKey\.current === key\) return;/);
  });

  it('the menu shell keeps its last good banner data on a failed read', () => {
    expect(source('components/ShellProvider.tsx')).toMatch(/keepGoodData\(previous, next\)/);
  });
});
