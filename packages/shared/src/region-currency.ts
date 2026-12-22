// STEW-189: a family's currency from where the device is (DIP-STEW-189 D-5, B-2 (a)).
// Time zone first, then the region in the locale, then CAD. Reads no location and keeps nothing.
import { COUNTRY_CURRENCY, ZONE_COUNTRY } from './region-currency-data';

export const DEFAULT_CURRENCY = 'CAD';

/** The currencies listed first in the picker, in this order (STEW-189 scope). */
export const TOP_CURRENCIES = ['PHP', 'CAD', 'USD'] as const;

const CODE = /^[A-Z]{3}$/;

/** A three-letter capital code, or CAD. The database checks it against its own list. */
export function cleanCurrency(value: unknown): string {
  const code = typeof value === 'string' ? value.trim() : '';
  return CODE.test(code) ? code : DEFAULT_CURRENCY;
}

/** The country in a locale such as "en-PH", "fil_PH" or "zh-Hant-TW", or null. */
export function localeCountry(locale: unknown): string | null {
  if (typeof locale !== 'string') return null;
  for (const part of locale.split(/[-_]/).slice(1)) {
    if (/^[A-Za-z]{2}$/.test(part)) return part.toUpperCase();
  }
  return null;
}

/** The country for a time zone name such as "Asia/Manila", or null. */
export function zoneCountry(timeZone: unknown): string | null {
  if (typeof timeZone !== 'string') return null;
  return Object.prototype.hasOwnProperty.call(ZONE_COUNTRY, timeZone) ? ZONE_COUNTRY[timeZone] ?? null : null;
}

/** The currency of a country code, or null. */
export function countryCurrency(country: string | null): string | null {
  if (!country || !Object.prototype.hasOwnProperty.call(COUNTRY_CURRENCY, country)) return null;
  return COUNTRY_CURRENCY[country] ?? null;
}

export interface RegionHint {
  timeZone?: string | null;
  locale?: string | null;
}

/** The country the hint points to: from the time zone first, then the locale. */
export function regionCountry(hint: RegionHint): string | null {
  const fromZone = zoneCountry(hint.timeZone);
  if (fromZone && countryCurrency(fromZone)) return fromZone;
  const fromLocale = localeCountry(hint.locale);
  return fromLocale && countryCurrency(fromLocale) ? fromLocale : null;
}

/** The currency for a time zone and locale (B-2 (a)), or CAD. */
export function pickCurrency(hint: RegionHint): string {
  return countryCurrency(regionCountry(hint)) ?? DEFAULT_CURRENCY;
}

/** This device's time zone and locale, from Intl. Empty when Intl can't tell. */
export function deviceRegionHint(): RegionHint {
  try {
    const options = Intl.DateTimeFormat().resolvedOptions();
    return { timeZone: options.timeZone ?? null, locale: options.locale ?? null };
  } catch {
    return {};
  }
}
