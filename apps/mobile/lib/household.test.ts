import { describe, expect, it } from 'vitest';
import { aliasFrom, loadHouseholdAlias, loadHouseholdNames, type HouseholdTableClient } from './household';

// DIP-UX1 D-4, DIP-UX2 D-5: the banner trusts the households answer only when it is one row, and
// shows the nickname when it is usable, otherwise a usable household name.
function client(result: { data: unknown; error: unknown } | 'throw') {
  const calls: string[] = [];
  const db: HouseholdTableClient = {
    from: (table) => ({
      select: async (columns) => {
        calls.push(`${table}.${columns}`);
        if (result === 'throw') throw new Error('offline');
        return result;
      },
    }),
  };
  return { db, calls };
}

const answer = (row: unknown) => ({ data: [row], error: null });

describe('loadHouseholdAlias', () => {
  it('reads the name and nickname of the caller\'s household', async () => {
    const { db, calls } = client(answer({ name: 'The Rivera Family', nickname: null }));
    expect(await loadHouseholdAlias(db)).toEqual({ status: 'ok', alias: 'The Rivera Family' });
    expect(calls).toEqual(['households.name, nickname, plan, billing_period']);
  });

  it('shows the nickname when one is set', async () => {
    const { db } = client(answer({ name: 'Punzalan', nickname: 'Saving Punzalans' }));
    expect(await loadHouseholdAlias(db)).toEqual({ status: 'ok', alias: 'Saving Punzalans' });
  });

  it('accepts a nickname of exactly 40 characters, emoji counted as one', async () => {
    const nickname = '🌲'.repeat(40);
    expect(await loadHouseholdAlias(client(answer({ name: 'Pines', nickname })).db)).toEqual({ status: 'ok', alias: nickname });
  });

  it('falls back to the household name for an unusable nickname', async () => {
    for (const nickname of [null, undefined, '', '   ', 'n'.repeat(41), 42, {}]) {
      expect(await loadHouseholdAlias(client(answer({ name: 'Punzalan', nickname })).db)).toEqual({
        status: 'ok',
        alias: 'Punzalan',
      });
    }
  });

  it('accepts a name of exactly 60 characters', async () => {
    const name = 'a'.repeat(60);
    expect(await loadHouseholdAlias(client(answer({ name, nickname: null })).db)).toEqual({ status: 'ok', alias: name });
  });

  it('shows a usable nickname even when the name is unusable', async () => {
    expect(await loadHouseholdAlias(client(answer({ name: '', nickname: 'Saving Monsters' })).db)).toEqual({
      status: 'ok',
      alias: 'Saving Monsters',
    });
  });

  it('falls back for any other answer', async () => {
    const answers: ({ data: unknown; error: unknown } | 'throw')[] = [
      { data: [], error: null },
      { data: [{ name: 'One', nickname: 'A' }, { name: 'Two', nickname: 'B' }], error: null },
      answer({ name: '   ', nickname: null }),
      answer({ name: '', nickname: '' }),
      answer({ name: 'a'.repeat(61), nickname: null }),
      answer({ name: 42 }),
      answer({}),
      answer(null),
      { data: null, error: null },
      { data: [{ name: 'The Rivera Family', nickname: 'Saving Riveras' }], error: { code: '42501' } },
      'throw',
    ];
    for (const result of answers) {
      expect(await loadHouseholdAlias(client(result).db)).toEqual({ status: 'none' });
    }
  });
});

describe('loadHouseholdNames', () => {
  it('returns both names, the nickname trimmed', async () => {
    expect(await loadHouseholdNames(client(answer({ name: 'Punzalan', nickname: ' Saving Punzalans ' })).db)).toEqual({
      name: 'Punzalan',
      nickname: 'Saving Punzalans',
      plan: null,
      period: null,
    });
  });

  it('reads the billing period, and only monthly or yearly counts (STEW-197 D-3)', async () => {
    const period = async (value: unknown) =>
      (await loadHouseholdNames(client(answer({ name: 'Holt', nickname: null, plan: 'family', billing_period: value })).db))?.period;
    expect(await period('monthly')).toBe('monthly');
    expect(await period('yearly')).toBe('yearly');
    for (const junk of [undefined, null, '', 'Monthly', 'weekly', 1]) expect(await period(junk)).toBeNull();
  });

  it('reads the plan, and only a known plan counts (DIP-STEW-143 D-1, D-2)', async () => {
    const names = async (plan: unknown) => (await loadHouseholdNames(client(answer({ name: 'Holt', nickname: null, plan })).db))?.plan;
    expect(await names('family')).toBe('family');
    expect(await names('individual')).toBe('individual');
    for (const junk of [undefined, null, '', 'Individual', 'enterprise', 1, {}]) expect(await names(junk)).toBeNull();
  });

  it('is null for anything but one row', async () => {
    expect(await loadHouseholdNames(client({ data: [], error: null }).db)).toBeNull();
    expect(await loadHouseholdNames(client('throw').db)).toBeNull();
  });
});

describe('aliasFrom', () => {
  it('prefers the nickname, then the name, then none', () => {
    expect(aliasFrom({ name: 'Punzalan', nickname: 'Saving Punzalans', plan: null })).toEqual({ status: 'ok', alias: 'Saving Punzalans' });
    expect(aliasFrom({ name: 'Punzalan', nickname: null, plan: null })).toEqual({ status: 'ok', alias: 'Punzalan' });
    expect(aliasFrom({ name: null, nickname: null, plan: null })).toEqual({ status: 'none' });
    expect(aliasFrom(null)).toEqual({ status: 'none' });
  });
});
