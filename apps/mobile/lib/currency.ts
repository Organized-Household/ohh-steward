// STEW-189: the family's currency on first setup (DIP-STEW-189 D-6, B-1 (a), B-3 (a)). The database
// decides who may change it and until when (my_household_currency, set_household_currency); the
// phone only shows the pick, offers the phone's own region once, and passes on the owner's choice.
import { deviceRegionHint, pickCurrency, regionCountry, TOP_CURRENCIES, type RegionHint } from '@ohh/shared';
import type { DbError } from './goals';

export const CURRENCY_TEXT = {
  title: 'Currency',
  help: 'Every amount in your family uses this currency. You can change it until money is added.',
  current: (option: CurrencyOption) => `${option.name} (${option.code})`,
  change: 'Change',
  close: 'Close',
  searchLabel: 'Find a currency',
  searchHint: 'Name or code, like peso or PHP',
  noMatch: 'No currency matches that.',
  suggest: (option: CurrencyOption) => `Your phone's region uses ${option.name} (${option.code}).`,
  use: (code: string) => `Use ${code}`,
  saved: (code: string) => `Currency set to ${code}.`,
} as const;

export const CURRENCY_MESSAGES = {
  moneyEntered: "The currency can't change after money is added.",
  notAllowed: 'Only the family owner can change the currency.',
  unknown: "That currency isn't available.",
  failed: "Couldn't save. Check your connection and try again.",
} as const;

export interface CurrencyOption {
  code: string;
  name: string;
}

export interface CurrencyState {
  currency: string;
  canChange: boolean;
  options: CurrencyOption[];
}

export type CurrencySave = { ok: true; message: string } | { ok: false; message: string; reload?: boolean };

type Result = PromiseLike<{ data: unknown; error: DbError | null }>;

export interface CurrencyClient {
  rpc(fn: 'my_household_currency'): Result;
  rpc(fn: 'set_household_currency', args: { p_currency: string }): Result;
  from(table: 'currency'): { select(columns: 'code, name'): { order(column: 'code'): Result } };
}

const CODE = /^[A-Z]{3}$/;

/** The caller's household currency, whether they may change it, and every code; null when it can't be read. */
export async function loadCurrencyState(client: CurrencyClient): Promise<CurrencyState | null> {
  try {
    const mine = await client.rpc('my_household_currency');
    if (mine.error || !Array.isArray(mine.data) || mine.data.length !== 1) return null;
    const row = mine.data[0] as { currency?: unknown; can_change?: unknown };
    const currency = typeof row.currency === 'string' ? row.currency.trim() : '';
    if (!CODE.test(currency) || typeof row.can_change !== 'boolean') return null;
    // Nothing more to read for someone who can't change it: the card stays hidden.
    if (!row.can_change) return { currency, canChange: false, options: [] };
    const list = await client.from('currency').select('code, name').order('code');
    if (list.error || !Array.isArray(list.data)) return null;
    const options: CurrencyOption[] = [];
    for (const item of list.data as unknown[]) {
      const code = typeof item === 'object' && item !== null ? (item as { code?: unknown }).code : null;
      const name = typeof item === 'object' && item !== null ? (item as { name?: unknown }).name : null;
      if (typeof code === 'string' && CODE.test(code.trim()) && typeof name === 'string' && name.trim() !== '') {
        options.push({ code: code.trim(), name: name.trim() });
      }
    }
    if (!options.some((o) => o.code === currency)) return null;
    return { currency, canChange: true, options };
  } catch {
    return null;
  }
}

/** The option for a code, or a bare one when the list doesn't have it. */
export function optionFor(options: readonly CurrencyOption[], code: string): CurrencyOption {
  return options.find((o) => o.code === code) ?? { code, name: code };
}

/** PHP, CAD and USD first, then every other code that matches the search (name or code, any case). */
export function currencyChoices(options: readonly CurrencyOption[], query: string, limit = 8): CurrencyOption[] {
  const top = TOP_CURRENCIES.map((code) => options.find((o) => o.code === code)).filter(
    (o): o is CurrencyOption => o !== undefined,
  );
  const words = query.trim().toLowerCase();
  if (words === '') return top;
  const matches = options.filter(
    (o) => !top.includes(o) && (o.code.toLowerCase().includes(words) || o.name.toLowerCase().includes(words)),
  );
  return [...top, ...matches.slice(0, limit)];
}

/**
 * The phone's own pick when it knows its region and that differs from the family's (B-1 (a)); null
 * otherwise. Never changes anything by itself.
 */
export function phoneSuggestion(
  state: CurrencyState,
  hint: RegionHint = deviceRegionHint(),
): CurrencyOption | null {
  if (!state.canChange || regionCountry(hint) === null) return null;
  const code = pickCurrency(hint);
  if (code === state.currency) return null;
  const option = state.options.find((o) => o.code === code);
  return option ?? null;
}

function messageFor(error: DbError): CurrencySave {
  if (error.code === '42501') return { ok: false, message: CURRENCY_MESSAGES.notAllowed, reload: true };
  if (error.code === 'P0001' && error.message === 'money_entered') {
    return { ok: false, message: CURRENCY_MESSAGES.moneyEntered, reload: true };
  }
  if (error.code === '22023') return { ok: false, message: CURRENCY_MESSAGES.unknown };
  return { ok: false, message: CURRENCY_MESSAGES.failed };
}

/** Sets the family's currency and every budget's (the database checks owner and no money). */
export async function setHouseholdCurrency(client: CurrencyClient, code: string): Promise<CurrencySave> {
  try {
    const { data, error } = await client.rpc('set_household_currency', { p_currency: code });
    if (error) return messageFor(error);
    if (typeof data !== 'string' || !CODE.test(data)) return { ok: false, message: CURRENCY_MESSAGES.failed };
    return { ok: true, message: CURRENCY_TEXT.saved(data) };
  } catch {
    return { ok: false, message: CURRENCY_MESSAGES.failed };
  }
}
