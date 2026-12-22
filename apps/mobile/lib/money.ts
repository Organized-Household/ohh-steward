// Money on screen and money typed in (S6.7; DIP-S6.7 D-7). Amounts are kept as numbers with at most
// two decimals, as the database's numeric(12,2) columns hold them. Typing accepts a comma or a dot
// as the decimal mark, because people type what their phone's keypad shows.

/** The largest amount an account may open with (same as the database's opening_balance check). */
export const AMOUNT_MAX = 1_000_000;

/** The amount in the budget's currency, 2 decimals, in the phone's own number style. */
export function formatMoney(amount: number, currency: string, locale?: string): string {
  const value = Number.isFinite(amount) ? amount : 0;
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    // An unknown currency code: still show the number and the code.
    return `${value.toFixed(2)} ${currency}`;
  }
}

/** A signed amount for a history line: + for money in, − (minus sign) for money out. */
export function formatSigned(amount: number, currency: string, moneyIn: boolean, locale?: string): string {
  return `${moneyIn ? '+' : '−'}${formatMoney(Math.abs(amount), currency, locale)}`;
}

export type ParsedAmount = { ok: true; value: number } | { ok: false; kind: 'format' | 'range' };

const AMOUNT_PATTERN = /^(\d+)(?:[.,](\d{1,2}))?$/;

/**
 * Reads a typed amount. Outer spaces are ignored; an empty box counts as 0 when `emptyIsZero`.
 * Digits only, with at most one decimal mark (comma or dot) and at most 2 decimals; no signs, no
 * thousands separators. 0 to AMOUNT_MAX.
 */
export function parseAmount(text: string, emptyIsZero = false): ParsedAmount {
  const trimmed = text.trim();
  if (trimmed === '') return emptyIsZero ? { ok: true, value: 0 } : { ok: false, kind: 'format' };
  const match = AMOUNT_PATTERN.exec(trimmed);
  if (!match) return { ok: false, kind: 'format' };
  const whole = match[1] ?? '0';
  const cents = (match[2] ?? '').padEnd(2, '0');
  const value = Number(whole) + Number(cents) / 100;
  if (!Number.isFinite(value) || value > AMOUNT_MAX) return { ok: false, kind: 'range' };
  return { ok: true, value: Math.round(value * 100) / 100 };
}

/** A database numeric, which arrives as a number or, for very large values, as text. */
export function toAmount(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * STEW-189: every budget in a family holds the family's currency (DIP-STEW-189 D-2, D-4), so any
 * known one stands in for a budget that isn't loaded. CAD only when none is known (D-7).
 */
export function familyCurrency(known: Iterable<string>): string {
  for (const code of known) if (typeof code === 'string' && code.trim() !== '') return code.trim();
  return 'CAD';
}
