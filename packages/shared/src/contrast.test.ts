import { describe, expect, it } from 'vitest';
import { BOUNDARY_PAIRS, TEXT_PAIRS, contrastRatio, contrastResults, isTextPair } from './contrast';
import { COLOR_PAIR_NAMES } from './tokens';
import { componentTextPairs } from './ui/specs';

// S1.4 AC2 and DESIGN_DIRECTION's rule: every pair's text pairings meet 4.5:1 and the input
// border meets 3:1, so the later Preferences picker inherits the check.
describe('contrast', () => {
  it('computes WCAG ratios', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5);
  });

  it('checks every pair', () => {
    expect(contrastResults()).toHaveLength(COLOR_PAIR_NAMES.length * (TEXT_PAIRS.length + BOUNDARY_PAIRS.length));
  });

  it.each(contrastResults().map((r) => [r.pair, r.foreground, r.background, r.ratio, r.minimum] as const))(
    '%s: %s on %s is %f (needs %f)',
    (_pair, _fg, _bg, ratio, minimum) => {
      expect(ratio).toBeGreaterThanOrEqual(minimum);
    },
  );

  it('covers every text and background pairing the components use', () => {
    for (const [text, background] of componentTextPairs()) {
      expect(isTextPair(text, background), `${text} on ${background}`).toBe(true);
    }
  });

  it('never allows accent text on light surfaces or muted text on dark', () => {
    for (const [text, background] of componentTextPairs()) {
      expect(text === 'accent' && (background === 'card' || background === 'bg')).toBe(false);
      expect(text === 'muted' && background === 'dark').toBe(false);
    }
  });
});
