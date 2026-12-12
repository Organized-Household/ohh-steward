import { describe, expect, it } from 'vitest';
import { IDLE_MESSAGES, IDLE_TIMEOUT_MINUTES, idleExpired, isIdleMinutes, parseIdleMinutes } from './session-rules';

describe('idle timeout limits (ATD §3.6)', () => {
  it('are 5 to 240 minutes, default 30', () => {
    expect(IDLE_TIMEOUT_MINUTES).toEqual({ min: 5, max: 240, default: 30 });
  });

  it('accepts whole minutes inside the limits only (TC-3.3-4)', () => {
    for (const ok of [5, 30, 240]) expect(isIdleMinutes(ok)).toBe(true);
    for (const bad of [4, 241, 0, -5, 30.5, Number.NaN, '30', null]) expect(isIdleMinutes(bad)).toBe(false);
  });

  it('reads typed text, refusing anything else with no guess', () => {
    expect(parseIdleMinutes(' 45 ')).toBe(45);
    expect(parseIdleMinutes('5')).toBe(5);
    expect(parseIdleMinutes('240')).toBe(240);
    for (const bad of ['4', '241', '', '3 0', '30.0', '1e2', '-10', '0030', 'thirty']) {
      expect(parseIdleMinutes(bad)).toBeNull();
    }
  });

  it('says the limits in its message', () => {
    expect(IDLE_MESSAGES.outOfRange).toBe('Choose a whole number of minutes from 5 to 240.');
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
});
