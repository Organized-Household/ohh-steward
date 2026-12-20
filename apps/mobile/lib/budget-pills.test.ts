import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// STEW-171 (owner, Dec 18): an open budget picker lists the budgets across the screen, wrapping to the
// next row, on every screen that had them stacked (Transactions, Savings goals, Add spending, Import,
// My budget). The Household screen already wrapped.
const APP = join(__dirname, '..');
const SCREENS = ['app/(app)/transactions.tsx', 'app/(app)/goals.tsx', 'app/(app)/add-spending.tsx', 'app/(app)/import.tsx', 'components/BudgetHome.tsx'];

describe('budget pills wrap (STEW-171)', () => {
  for (const screen of SCREENS) {
    it(`${screen} wraps its budget list`, () => {
      const source = readFileSync(join(APP, screen), 'utf8');
      expect(source).toMatch(/flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignSelf: 'stretch' \}\}>\s*\{(ok\.)?budgets\.map/);
    });
  }
});
