// STEW-119 / S11.3 Pace colours (DIP-STEW-119). AC1 colours by pace, AC2 no new reads, AC3 label
// always with colour, contrast AA.
import { COLOR_PAIR_NAMES, contrastRatio, themeColors } from '@ohh/shared';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  INCOME_PACE_BAR_COLOR,
  INCOME_PACE_COLOR,
  INCOME_PACE_TEXT,
  NEAR_HIGH,
  NEAR_LOW,
  PACE_BAR_COLOR,
  PACE_COLOR,
  PACE_TEXT,
  incomePaceOf,
  paceA11yLabel,
  paceOf,
  periodShare,
  rowPaceLook,
  type IncomePace,
  type Pace,
} from './pace';

const DEC = { startDate: '2026-12-01', endDate: '2026-12-31' };

describe('periodShare', () => {
  it('counts today, from the first day to the last', () => {
    expect(periodShare(DEC, '2026-12-01')).toBeCloseTo(1 / 31);
    expect(periodShare(DEC, '2026-12-15')).toBeCloseTo(15 / 31);
    expect(periodShare(DEC, '2026-12-31')).toBe(1);
  });
  it('is 0 before the period and 1 after it', () => {
    expect(periodShare(DEC, '2026-11-30')).toBe(0);
    expect(periodShare(DEC, '2027-01-02')).toBe(1);
  });
});

describe('paceOf (AC1, D-1)', () => {
  const half = 0.5; // expected = 50 of 100
  const cases: [number, number, number, Pace | null][] = [
    [100, 0, half, 'behind'],
    [100, 44, half, 'behind'],
    [100, 45, half, 'near'],
    [100, 50, half, 'near'],
    [100, 55, half, 'near'],
    [100, 56, half, 'ahead'],
    [100, 101, 1, 'ahead'],
    [100, 100, 1, 'near'],
    [0, 0, half, null],
    [0, 5, half, 'ahead'],
    [100, 0, 0, null],
    [100, 5, 0, 'ahead'],
  ];
  for (const [planned, spent, share, pace] of cases) {
    it(`planned ${planned}, spent ${spent}, ${share} gone: ${pace}`, () => expect(paceOf(planned, spent, share)).toBe(pace));
  }
  it('uses a 90% to 110% near band (B-2 a)', () => {
    expect([NEAR_LOW, NEAR_HIGH]).toEqual([0.9, 1.1]);
  });
});

describe('label with colour (AC3, D-3)', () => {
  it('names each pace in words with success, warning and danger colours', () => {
    expect(PACE_TEXT).toEqual({ behind: 'On track', near: 'Near pace', ahead: 'Ahead of pace' });
    expect(PACE_COLOR).toEqual({ behind: 'good', near: 'caution', ahead: 'warn' });
  });
  it('reads the label to a screen reader too', () => {
    expect(paceA11yLabel('Food', '$40.00 of $100.00', PACE_TEXT.near)).toBe('Food: $40.00 of $100.00, Near pace');
    expect(paceA11yLabel('Pay', '$1 of $2 received', null)).toBe('Pay: $1 of $2 received');
  });
  it('keeps each label colour at WCAG AA on every pair card', () => {
    for (const pair of COLOR_PAIR_NAMES) {
      const colors = themeColors(pair);
      for (const token of Object.values(PACE_COLOR)) expect(contrastRatio(colors[token], colors.card)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

// STEW-152 (owner, Dec 15): On track fills with a bright green that stands out on the empty part.
// The empty part stays the pair's own track colour (his words: it follows the colour pair). Amber and
// red stay as they were.
describe('pace bar colours (STEW-152)', () => {
  it('fills each pace with its bright bar colour', () => {
    expect(PACE_BAR_COLOR).toEqual({ behind: 'goodBar', near: 'cautionBar', ahead: 'warnBar' });
  });
  it('makes every bar fill stand out at 3 to 1 or more on the empty part, in every pair', () => {
    for (const pair of COLOR_PAIR_NAMES) {
      const colors = themeColors(pair);
      for (const fill of [colors.goodBar, colors.cautionBar, colors.warnBar]) {
        expect(contrastRatio(fill, colors.track)).toBeGreaterThanOrEqual(3);
      }
    }
  });
  it('is the bar My budget draws for Money out rows, on the pair track', () => {
    const home = readFileSync(join(__dirname, '..', 'components', 'MonthSummary.tsx'), 'utf8');
    expect(home).toContain('track="track"');
    expect(home).toContain("fill={look ? look.bar : over ? 'warnBar' : 'accent'}");
  });
});

describe('My budget rows', () => {
  // My budget's rows are drawn by MonthSummary's Categories card (also on Child home).
  const home = readFileSync(join(__dirname, '..', 'components', 'MonthSummary.tsx'), 'utf8');
  const pace = readFileSync(join(__dirname, 'pace.ts'), 'utf8');
  it('shows the label wherever the colour shows, on Money out and Money in rows (STEW-153)', () => {
    expect(home).toContain('const look = rowPaceLook(income, row.planned, row.spent, share);');
    expect(home).toMatch(/\{look \? \(\s*<Text variant="small" tone=\{look\.color\}>\s*\{look\.text\}/);
  });
  it('reads nothing new (AC2, D-4)', () => {
    expect(pace).not.toMatch(/\.from\(|\.rpc\(|supabase/i);
    const reads = (s: string) => (s.match(/\.from\(|\.rpc\(/g) ?? []).length;
    expect(reads(home)).toBe(0); // My budget reads through lib/home; pace adds no read of its own
  });
});

describe('income pace (STEW-153)', () => {
  const cases: [number, number, number, IncomePace | null][] = [
    [10000, 5388, 15 / 31, 'onTrack'], // the owner's screenshot: halfway through, over half in
    [10000, 3500, 15 / 31, 'behind'],
    [10000, 10000, 15 / 31, 'received'],
    [10000, 12000, 0.2, 'received'],
    [10000, 4839, 15 / 31, 'onTrack'], // just at expected-by-today
    [10000, 0, 1 / 31, 'behind'],
    [10000, 0, 0, null], // the period has not started
    [10000, 100, 0, 'onTrack'],
    [0, 0, 0.5, null],
    [0, 50, 0.5, 'received'],
    [10000, 9999, 1, 'behind'], // period over, not all in
  ];
  for (const [planned, received, share, pace] of cases) {
    it(`planned ${planned}, received ${received}, ${share.toFixed(2)} gone: ${pace}`, () =>
      expect(incomePaceOf(planned, received, share)).toBe(pace));
  }
  it('labels and colours: green On track, amber Behind, green Received', () => {
    expect(INCOME_PACE_TEXT).toEqual({ onTrack: 'On track', behind: 'Behind', received: 'Received' });
    expect(INCOME_PACE_COLOR).toEqual({ onTrack: 'good', behind: 'caution', received: 'good' });
    expect(INCOME_PACE_BAR_COLOR).toEqual({ onTrack: 'goodBar', behind: 'cautionBar', received: 'goodBar' });
  });
  it('label text passes AA and bar fills 3 to 1 in every pair', () => {
    for (const pair of COLOR_PAIR_NAMES) {
      const colors = themeColors(pair);
      for (const token of Object.values(INCOME_PACE_COLOR)) expect(contrastRatio(colors[token], colors.card)).toBeGreaterThanOrEqual(4.5);
      for (const token of Object.values(INCOME_PACE_BAR_COLOR)) expect(contrastRatio(colors[token], colors.track)).toBeGreaterThanOrEqual(3);
    }
  });
  it('rowPaceLook keeps spending unchanged and uses the income pace for Money in', () => {
    expect(rowPaceLook(false, 100, 40, 0.5)).toEqual({ text: PACE_TEXT.behind, color: PACE_COLOR.behind, bar: PACE_BAR_COLOR.behind });
    expect(rowPaceLook(false, 100, 60, 0.5)).toEqual({ text: PACE_TEXT.ahead, color: 'warn', bar: 'warnBar' });
    expect(rowPaceLook(true, 10000, 5388, 15 / 31)).toEqual({ text: 'On track', color: 'good', bar: 'goodBar' });
    expect(rowPaceLook(true, 10000, 3500, 15 / 31)).toEqual({ text: 'Behind', color: 'caution', bar: 'cautionBar' });
    expect(rowPaceLook(true, 0, 0, 0.5)).toBeNull();
  });
});
