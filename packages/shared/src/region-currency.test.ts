import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COUNTRY_CURRENCY, ZONE_COUNTRY } from './region-currency-data';
import { cleanCurrency, localeCountry, pickCurrency, regionCountry, TOP_CURRENCIES } from './region-currency';

describe('pickCurrency (DIP-STEW-189 D-5, B-2 (a))', () => {
  it('trusts the time zone before the locale', () => {
    expect(pickCurrency({ timeZone: 'Asia/Manila', locale: 'en-US' })).toBe('PHP');
    expect(pickCurrency({ timeZone: 'America/Toronto', locale: 'en-US' })).toBe('CAD');
    expect(pickCurrency({ timeZone: 'America/New_York', locale: 'en-CA' })).toBe('USD');
  });

  it('knows old zone names that browsers still give', () => {
    expect(pickCurrency({ timeZone: 'Asia/Calcutta' })).toBe('INR');
    expect(pickCurrency({ timeZone: 'America/Montreal' })).toBe('CAD');
  });

  it('falls back to the locale region, then CAD', () => {
    expect(pickCurrency({ timeZone: 'UTC', locale: 'fil-PH' })).toBe('PHP');
    expect(pickCurrency({ locale: 'en_PH' })).toBe('PHP');
    expect(pickCurrency({ timeZone: 'Etc/GMT+8', locale: 'en' })).toBe('CAD');
    expect(pickCurrency({})).toBe('CAD');
    expect(pickCurrency({ timeZone: 'Nowhere/Land', locale: 'xx-ZZ' })).toBe('CAD');
  });

  it('reads the region from a locale', () => {
    expect(localeCountry('zh-Hant-TW')).toBe('TW');
    expect(localeCountry('en')).toBeNull();
    expect(localeCountry(42)).toBeNull();
    expect(regionCountry({ timeZone: 'Asia/Manila' })).toBe('PH');
  });

  it('cleans a code to three capitals or CAD', () => {
    expect(cleanCurrency(' PHP ')).toBe('PHP');
    expect(cleanCurrency('php')).toBe('CAD');
    expect(cleanCurrency('PESO')).toBe('CAD');
    expect(cleanCurrency(undefined)).toBe('CAD');
  });
});

describe('region-currency data', () => {
  const seed = new Set(
    [...readFileSync(new URL('../../../supabase/migrations/20261212061500_households_and_people.sql', import.meta.url), 'utf8').matchAll(/\('([A-Z]{3})', '/g)].map((m) => m[1]),
  );

  it('only returns currencies the database knows', () => {
    for (const code of Object.values(COUNTRY_CURRENCY)) expect(seed.has(code), code).toBe(true);
    for (const code of TOP_CURRENCIES) expect(seed.has(code), code).toBe(true);
  });

  it('maps every zone to a two-letter country', () => {
    expect(Object.keys(ZONE_COUNTRY).length).toBeGreaterThan(400);
    for (const country of Object.values(ZONE_COUNTRY)) expect(country).toMatch(/^[A-Z]{2}$/);
  });
});
