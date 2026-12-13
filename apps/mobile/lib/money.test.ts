import { describe, expect, it } from 'vitest';
import { AMOUNT_MAX, formatMoney, formatSigned, parseAmount, toAmount } from './money';

// DIP-S6.7 D-3, D-7.
describe('parseAmount', () => {
  it('reads whole numbers and up to two decimals, with a dot or a comma', () => {
    expect(parseAmount('25')).toEqual({ ok: true, value: 25 });
    expect(parseAmount('25.5')).toEqual({ ok: true, value: 25.5 });
    expect(parseAmount('25.50')).toEqual({ ok: true, value: 25.5 });
    expect(parseAmount('25,05')).toEqual({ ok: true, value: 25.05 });
    expect(parseAmount(' 0.10 ')).toEqual({ ok: true, value: 0.1 });
    expect(parseAmount('0')).toEqual({ ok: true, value: 0 });
  });

  it('counts an empty box as 0 only where the caller allows it', () => {
    expect(parseAmount('  ', true)).toEqual({ ok: true, value: 0 });
    expect(parseAmount('')).toEqual({ ok: false, kind: 'format' });
  });

  it('refuses signs, letters, three decimals, two marks and thousands separators', () => {
    for (const text of ['-5', '+5', 'abc', '5.123', '1.2.3', '1,000.50', '1 000', '.5', '5.', '$5', '1e3']) {
      expect(parseAmount(text), text).toEqual({ ok: false, kind: 'format' });
    }
  });

  it('allows 0 to 1,000,000 and nothing above', () => {
    expect(parseAmount('1000000')).toEqual({ ok: true, value: AMOUNT_MAX });
    expect(parseAmount('1000000.00')).toEqual({ ok: true, value: AMOUNT_MAX });
    expect(parseAmount('1000000.01')).toEqual({ ok: false, kind: 'range' });
    expect(parseAmount('99999999999999999999')).toEqual({ ok: false, kind: 'range' });
  });
});

describe('formatMoney', () => {
  it('shows two decimals in the currency', () => {
    expect(formatMoney(12.5, 'CAD', 'en-CA')).toBe('$12.50');
    expect(formatMoney(1234, 'USD', 'en-US')).toBe('$1,234.00');
  });

  it('still shows a number for an unknown currency code or a bad amount', () => {
    expect(formatMoney(3, 'XX', 'en-CA')).toBe('3.00 XX');
    expect(formatMoney(Number.NaN, 'CAD', 'en-CA')).toBe('$0.00');
  });

  it('signs history lines: + for money in, a minus sign for money out', () => {
    expect(formatSigned(10, 'CAD', true, 'en-CA')).toBe('+$10.00');
    expect(formatSigned(4.25, 'CAD', false, 'en-CA')).toBe('−$4.25');
  });
});

describe('toAmount', () => {
  it('reads database numerics as numbers or text', () => {
    expect(toAmount(12.5)).toBe(12.5);
    expect(toAmount('12.50')).toBe(12.5);
    expect(toAmount(null)).toBeNull();
    expect(toAmount('')).toBeNull();
    expect(toAmount('x')).toBeNull();
    expect(toAmount(Number.POSITIVE_INFINITY)).toBeNull();
  });
});
