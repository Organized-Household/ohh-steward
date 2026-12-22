import { describe, expect, it } from 'vitest';
import {
  CURRENCY_MESSAGES,
  currencyChoices,
  loadCurrencyState,
  optionFor,
  phoneSuggestion,
  setHouseholdCurrency,
  type CurrencyClient,
  type CurrencyState,
} from './currency';
import { familyCurrency } from './money';

const OPTIONS = [
  { code: 'CAD', name: 'Canadian Dollar' },
  { code: 'EUR', name: 'Euro' },
  { code: 'MXN', name: 'Mexican Peso' },
  { code: 'PHP', name: 'Philippine Peso' },
  { code: 'USD', name: 'US Dollar' },
];

type Answer = { data: unknown; error: { code?: string; message?: string } | null };

function fakeClient(answers: { mine?: Answer; list?: Answer; set?: Answer; throws?: boolean }) {
  const calls: unknown[] = [];
  const client = {
    rpc(fn: string, args?: unknown) {
      calls.push([fn, args]);
      if (answers.throws) return Promise.reject(new Error('offline'));
      return Promise.resolve(fn === 'my_household_currency' ? answers.mine : answers.set);
    },
    from(table: string) {
      return {
        select(columns: string) {
          return {
            order(column: string) {
              calls.push(['from', table, columns, column]);
              return Promise.resolve(answers.list);
            },
          };
        },
      };
    },
  } as unknown as CurrencyClient;
  return { client, calls };
}

const state = (currency: string): CurrencyState => ({ currency, canChange: true, options: OPTIONS });

describe('loadCurrencyState (DIP-STEW-189 D-6)', () => {
  it('reads the family currency and the list for an owner who can change it', async () => {
    const { client, calls } = fakeClient({
      mine: { data: [{ currency: 'CAD', can_change: true }], error: null },
      list: { data: OPTIONS, error: null },
    });
    expect(await loadCurrencyState(client)).toEqual({ currency: 'CAD', canChange: true, options: OPTIONS });
    expect(calls).toContainEqual(['from', 'currency', 'code, name', 'code']);
  });

  it('skips the list when the caller cannot change it', async () => {
    const { client, calls } = fakeClient({ mine: { data: [{ currency: 'PHP', can_change: false }], error: null } });
    expect(await loadCurrencyState(client)).toEqual({ currency: 'PHP', canChange: false, options: [] });
    expect(calls).toHaveLength(1);
  });

  it('gives null when anything is off', async () => {
    expect(await loadCurrencyState(fakeClient({ mine: { data: [], error: null } }).client)).toBeNull();
    expect(await loadCurrencyState(fakeClient({ mine: { data: null, error: { code: '42501' } } }).client)).toBeNull();
    expect(await loadCurrencyState(fakeClient({ mine: { data: [{ currency: 'peso', can_change: true }], error: null } }).client)).toBeNull();
    expect(
      await loadCurrencyState(
        fakeClient({ mine: { data: [{ currency: 'CAD', can_change: true }], error: null }, list: { data: null, error: { code: 'x' } } }).client,
      ),
    ).toBeNull();
    expect(
      await loadCurrencyState(
        fakeClient({ mine: { data: [{ currency: 'JPY', can_change: true }], error: null }, list: { data: OPTIONS, error: null } }).client,
      ),
    ).toBeNull();
    expect(await loadCurrencyState(fakeClient({ throws: true }).client)).toBeNull();
  });
});

describe('currencyChoices', () => {
  it('lists PHP, CAD and USD first', () => {
    expect(currencyChoices(OPTIONS, '').map((o) => o.code)).toEqual(['PHP', 'CAD', 'USD']);
  });

  it('adds matches by name or code, without repeating the top three', () => {
    expect(currencyChoices(OPTIONS, 'peso').map((o) => o.code)).toEqual(['PHP', 'CAD', 'USD', 'MXN']);
    expect(currencyChoices(OPTIONS, ' eur ').map((o) => o.code)).toEqual(['PHP', 'CAD', 'USD', 'EUR']);
    expect(currencyChoices(OPTIONS, 'zzz').map((o) => o.code)).toEqual(['PHP', 'CAD', 'USD']);
  });

  it('names a code the list lacks by its code', () => {
    expect(optionFor(OPTIONS, 'PHP').name).toBe('Philippine Peso');
    expect(optionFor(OPTIONS, 'XYZ')).toEqual({ code: 'XYZ', name: 'XYZ' });
  });
});

describe('phoneSuggestion (B-1 (a))', () => {
  it('offers the phone region when it differs from the family', () => {
    expect(phoneSuggestion(state('CAD'), { timeZone: 'Asia/Manila', locale: 'en-US' })?.code).toBe('PHP');
  });

  it('offers nothing when it matches, is unknown, or cannot change', () => {
    expect(phoneSuggestion(state('PHP'), { timeZone: 'Asia/Manila' })).toBeNull();
    expect(phoneSuggestion(state('PHP'), { timeZone: 'UTC', locale: 'en' })).toBeNull();
    expect(phoneSuggestion({ ...state('CAD'), canChange: false }, { timeZone: 'Asia/Manila' })).toBeNull();
    expect(phoneSuggestion(state('CAD'), { timeZone: 'Asia/Tokyo' })).toBeNull();
  });
});

describe('setHouseholdCurrency (D-4)', () => {
  it('saves and says so', async () => {
    const { client, calls } = fakeClient({ set: { data: 'PHP', error: null } });
    expect(await setHouseholdCurrency(client, 'PHP')).toEqual({ ok: true, message: 'Currency set to PHP.' });
    expect(calls).toEqual([['set_household_currency', { p_currency: 'PHP' }]]);
  });

  it('says why it was refused', async () => {
    const set = async (error: { code?: string; message?: string }) =>
      setHouseholdCurrency(fakeClient({ set: { data: null, error } }).client, 'PHP');
    expect(await set({ code: 'P0001', message: 'money_entered' })).toEqual({ ok: false, message: CURRENCY_MESSAGES.moneyEntered, reload: true });
    expect(await set({ code: '42501' })).toEqual({ ok: false, message: CURRENCY_MESSAGES.notAllowed, reload: true });
    expect(await set({ code: '22023' })).toEqual({ ok: false, message: CURRENCY_MESSAGES.unknown });
    expect(await set({ code: '57014' })).toEqual({ ok: false, message: CURRENCY_MESSAGES.failed });
    expect(await setHouseholdCurrency(fakeClient({ set: { data: 42, error: null } }).client, 'PHP')).toEqual({
      ok: false,
      message: CURRENCY_MESSAGES.failed,
    });
    expect(await setHouseholdCurrency(fakeClient({ throws: true }).client, 'PHP')).toEqual({ ok: false, message: CURRENCY_MESSAGES.failed });
  });
});

describe('familyCurrency (D-7)', () => {
  it('uses any known budget currency, else CAD', () => {
    expect(familyCurrency(['PHP', 'PHP'])).toBe('PHP');
    expect(familyCurrency(new Map([['b1', 'PHP']]).values())).toBe('PHP');
    expect(familyCurrency([])).toBe('CAD');
  });
});
