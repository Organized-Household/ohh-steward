// STEW-119 / S11.3 Pace colours (DIP-STEW-119). AC1 colours by pace, AC2 no new reads, AC3 label
// always with colour, contrast AA.
import { COLOR_PAIR_NAMES, contrastRatio, themeColors } from '@ohh/shared';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NEAR_HIGH, NEAR_LOW, PACE_BAR_COLOR, PACE_COLOR, PACE_TEXT, paceA11yLabel, paceOf, periodShare, type Pace } from './pace';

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
    expect(paceA11yLabel('Food', '$40.00 of $100.00', 'near')).toBe('Food: $40.00 of $100.00, Near pace');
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
    const home = readFileSync(join(__dirname, '..', 'components', 'BudgetHome.tsx'), 'utf8');
    expect(home).toContain('track="track"');
    expect(home).toContain("fill={pace ? PACE_BAR_COLOR[pace] : over ? 'warnBar' : 'accent'}");
  });
});

describe('My budget rows', () => {
  const home = readFileSync(join(__dirname, '..', 'components', 'BudgetHome.tsx'), 'utf8');
  const pace = readFileSync(join(__dirname, 'pace.ts'), 'utf8');
  it('shows the label wherever the colour shows, and none on Money in rows', () => {
    expect(home).toContain("const pace = income ? null : paceOf(row.planned, row.spent, share);");
    expect(home).toMatch(/\{pace \? \(\s*<Text variant="small" tone=\{PACE_COLOR\[pace\]\}>\s*\{PACE_TEXT\[pace\]\}/);
  });
  it('reads nothing new (AC2, D-4)', () => {
    expect(pace).not.toMatch(/\.from\(|\.rpc\(|supabase/i);
    const reads = (s: string) => (s.match(/\.from\(|\.rpc\(/g) ?? []).length;
    expect(reads(home)).toBe(0); // My budget reads through lib/home; pace adds no read of its own
  });
});
