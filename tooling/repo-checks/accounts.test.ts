import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// S6.7 (DIP-S6.7 B-3, D-3): the database decides a child's main spending account, so the phone
// never sends is_main_spending. It only reads it to show "Spending money".
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file: string) => readFileSync(path.join(repoRoot, file), 'utf8');

describe('accounts never set the main spending flag (DIP-S6.7 B-3)', () => {
  it.each(['apps/mobile/app/(app)/accounts.tsx', 'apps/mobile/app/(app)/account.tsx', 'apps/mobile/components/AccountCard.tsx'])(
    '%s does not mention is_main_spending',
    (file) => {
      expect(read(file)).not.toMatch(/is_main_spending/);
    },
  );

  it('leaves is_main_spending out of the row the phone inserts and the values it updates', () => {
    const lib = read('apps/mobile/lib/accounts.ts');
    const row = /export interface NewAccountRow \{([^}]*)\}/.exec(lib)?.[1];
    expect(row).toBeDefined();
    expect(row).toMatch(/opening_balance/);
    expect(row).not.toMatch(/is_main_spending/);
    // Archive/restore sends only archived_at; Edit account (STEW-159) sends only name and opening_balance.
    const update = /update\(values: ([^)]*)\)/.exec(lib)?.[1];
    expect(update).toBe('{ archived_at: string | null } | AccountChange');
    const change = /export interface AccountChange \{([^}]*)\}/.exec(lib)?.[1];
    expect(change?.replace(/\s+/g, ' ').trim()).toBe('name: string; opening_balance: number;');
  });

  it('opens Accounts from the Menu at /accounts', () => {
    expect(read('apps/mobile/lib/menu.ts')).toMatch(/\{ label: 'Accounts', href: ACCOUNTS_PATH, roles: EVERYONE \}/);
    expect(read('apps/mobile/lib/accounts.ts')).toMatch(/export const ACCOUNTS_PATH = '\/accounts';/);
  });
});
