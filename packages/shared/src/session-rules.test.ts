import { describe, expect, it } from 'vitest';
import { IDLE_MESSAGES, IDLE_TIMEOUT_MINUTES, idleExpired, isIdleMinutes, parseIdleMinutes } from './session-rules';

describe('idle timeout limits (ATD §3.6)', () => {
  it('are 0 (never) or 5 to 240 minutes, default 30', () => {
    expect(IDLE_TIMEOUT_MINUTES).toEqual({ never: 0, min: 5, max: 240, default: 30 });
  });

  it('accepts 0 or whole minutes inside the limits only (TC-3.3-4, STEW-183)', () => {
    for (const ok of [0, 5, 30, 240]) expect(isIdleMinutes(ok)).toBe(true);
    for (const bad of [1, 4, 241, -5, 30.5, Number.NaN, '30', '0', null]) expect(isIdleMinutes(bad)).toBe(false);
  });

  it('reads typed text, refusing anything else with no guess', () => {
    expect(parseIdleMinutes(' 45 ')).toBe(45);
    expect(parseIdleMinutes('5')).toBe(5);
    expect(parseIdleMinutes('240')).toBe(240);
    expect(parseIdleMinutes('0')).toBe(0);
    for (const bad of ['4', '1', '241', '', '3 0', '30.0', '1e2', '-10', '0030', 'thirty']) {
      expect(parseIdleMinutes(bad)).toBeNull();
    }
  });

  it('says the limits in its message', () => {
    expect(IDLE_MESSAGES.outOfRange).toBe('Choose 0 (never) or a whole number of minutes from 5 to 240.');
    expect(IDLE_MESSAGES.neverHelp).toContain('0 means Steward never signs you out');
  });
});

describe('idleExpired (TC-3.3-2)', () => {
  const t0 = Date.UTC(2026, 11, 12, 15, 0, 0);
  it('is false before the set minutes and true from them on', () => {
    expect(idleExpired(t0, 30, t0 + 29 * 60_000 + 59_000)).toBe(false);
    expect(idleExpired(t0, 30, t0 + 30 * 60_000)).toBe(true);
  });
  it('fails closed on a clock that went backwards or a bad time', () => {
    expect(idleExpired(t0, 30, t0 - 1)).toBe(true);
    expect(idleExpired(Number.NaN, 30, t0)).toBe(true);
  });
  it('never expires with 0 (STEW-183)', () => {
    expect(idleExpired(t0, 0, t0 + 365 * 24 * 60 * 60_000)).toBe(false);
    expect(idleExpired(t0, 0, t0 - 1)).toBe(false);
  });
});
