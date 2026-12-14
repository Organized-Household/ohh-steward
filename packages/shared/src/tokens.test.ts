import { describe, expect, it } from 'vitest';
import {
  COLOR_PAIR_NAMES,
  COLOR_TOKENS,
  DEFAULT_COLOR_PAIR,
  colorPairs,
  cssColors,
  cssVariableName,
  cssVariables,
  fonts,
  nativeFontFamilies,
  radii,
  sizes,
  space,
  themeColors,
  typeScale,
} from './tokens';

// S1.4 TC-1.4-1 (adapted to DESIGN_DIRECTION.md by the owner's Dec 12 choice): token values.
describe('colour tokens', () => {
  it('defaults to Evergreen', () => {
    expect(DEFAULT_COLOR_PAIR).toBe('evergreen');
    expect(themeColors()).toEqual(themeColors('evergreen'));
  });

  it('gives every pair the same token names, so a pair swaps values and not code', () => {
    const names = Object.keys(colorPairs.evergreen).sort();
    for (const pair of COLOR_PAIR_NAMES) expect(Object.keys(colorPairs[pair]).sort()).toEqual(names);
  });

  it('uses six-digit hex values only', () => {
    for (const pair of COLOR_PAIR_NAMES) {
      for (const value of Object.values(themeColors(pair))) expect(value).toMatch(/^#[0-9A-F]{6}$/);
    }
  });

  it('keeps status colours and the input border the same in every pair, and onDark equal to bg', () => {
    for (const pair of COLOR_PAIR_NAMES) {
      const colors = themeColors(pair);
      expect(colors.good).toBe('#1F6B4C');
      expect(colors.warn).toBe('#A8492A');
      expect(colors.caution).toBe('#8A5A00');
      expect(colors.inputBorder).toBe('#8C917F');
      expect(colors.onDark).toBe(colors.bg);
    }
  });

  it('uses the darker Evergreen accentInk from DESIGN_DIRECTION', () => {
    expect(colorPairs.evergreen.accentInk).toBe('#7A5A12');
  });

  it('lists every theme token once', () => {
    expect([...COLOR_TOKENS].sort()).toEqual(Object.keys(themeColors()).sort());
    expect(new Set(COLOR_TOKENS).size).toBe(COLOR_TOKENS.length);
  });

  it('names one CSS variable per token and points cssColors at it', () => {
    expect(cssVariableName('accentTint')).toBe('--ohh-accent-tint');
    const vars = cssVariables('plum');
    expect(Object.keys(vars)).toHaveLength(COLOR_TOKENS.length);
    for (const token of COLOR_TOKENS) {
      expect(vars[cssVariableName(token)]).toBe(themeColors('plum')[token]);
      expect(cssColors[token]).toBe(`var(${cssVariableName(token)})`);
    }
  });
});

describe('type, shape and spacing tokens', () => {
  it('uses Fraunces for display and Inter for body', () => {
    expect(fonts.display.family).toBe('Fraunces');
    expect(fonts.body.family).toBe('Inter');
  });

  it('has a bundled phone font for every weight the scale uses', () => {
    for (const style of Object.values(typeScale)) {
      expect(nativeFontFamilies[style.font][style.weight]).toBeTruthy();
    }
  });

  it('matches the mockup scale', () => {
    expect(typeScale.hero).toMatchObject({ font: 'display', size: 54, weight: 500 });
    expect(typeScale.title).toMatchObject({ font: 'display', size: 34 });
    expect(typeScale.small).toMatchObject({ font: 'body', size: 13 });
  });

  it('keeps radii, spacing and touch sizes from DESIGN_DIRECTION', () => {
    expect(radii).toMatchObject({ header: 28, large: 20, card: 16, input: 16, chip: 18 });
    expect(radii.button).toBeGreaterThanOrEqual(22);
    expect(radii.button).toBeLessThanOrEqual(26);
    expect(space.page).toBe(20);
    expect(sizes.minTouch).toBe(44);
    expect(sizes.button).toBe(52);
  });
});
