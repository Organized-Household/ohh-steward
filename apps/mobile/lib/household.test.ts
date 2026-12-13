import { describe, expect, it } from 'vitest';
import { loadHouseholdAlias, type HouseholdTableClient } from './household';

// DIP-UX1 D-4: the banner trusts the households answer only when it is one row with a usable name.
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

describe('loadHouseholdAlias', () => {
  it('reads the name of the caller\'s household', async () => {
    const { db, calls } = client({ data: [{ name: 'The Rivera Family' }], error: null });
    expect(await loadHouseholdAlias(db)).toEqual({ status: 'ok', alias: 'The Rivera Family' });
    expect(calls).toEqual(['households.name']);
  });

  it('accepts a name of exactly 60 characters', async () => {
    const name = 'a'.repeat(60);
    expect(await loadHouseholdAlias(client({ data: [{ name }], error: null }).db)).toEqual({ status: 'ok', alias: name });
  });

  it('falls back for any other answer', async () => {
    const answers: ({ data: unknown; error: unknown } | 'throw')[] = [
      { data: [], error: null },
      { data: [{ name: 'One' }, { name: 'Two' }], error: null },
      { data: [{ name: '   ' }], error: null },
      { data: [{ name: '' }], error: null },
      { data: [{ name: 'a'.repeat(61) }], error: null },
      { data: [{ name: 42 }], error: null },
      { data: [{}], error: null },
      { data: [null], error: null },
      { data: null, error: null },
      { data: [{ name: 'The Rivera Family' }], error: { code: '42501' } },
      'throw',
    ];
    for (const answer of answers) {
      expect(await loadHouseholdAlias(client(answer).db)).toEqual({ status: 'none' });
    }
  });
});
