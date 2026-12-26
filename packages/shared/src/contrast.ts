// WCAG 2.2 contrast (S1.4 AC3). Every pair below is checked for every colour pair in tests.
import { COLOR_PAIR_NAMES, themeColors, type ColorPairName, type ColorToken } from './tokens';

const HEX = /^#[0-9A-Fa-f]{6}$/;

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  if (!HEX.test(hex)) throw new Error('invalid_hex_colour');
  const r = channel(parseInt(hex.slice(1, 3), 16));
  const g = channel(parseInt(hex.slice(3, 5), 16));
  const b = channel(parseInt(hex.slice(5, 7), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

export const TEXT_MINIMUM = 4.5;
export const BOUNDARY_MINIMUM = 3;

/** Text on background, as [text, background]. Components may only use these. */
export const TEXT_PAIRS: readonly (readonly [ColorToken, ColorToken])[] = [
  ['onDark', 'dark'],
  ['soft', 'dark'],
  ['dark', 'accent'],
  ['accentInk', 'card'],
  ['accentInk', 'accentTint'],
  ['ink', 'accentTint'],
  ['muted', 'card'],
  ['muted', 'bg'],
  ['ink', 'card'],
  ['ink', 'bg'],
  ['dark', 'onDark'],
  ['dark', 'tint'],
  ['dark', 'card'],
  ['mid', 'card'],
  ['mid', 'bg'],
  ['good', 'card'],
  ['warn', 'card'],
  ['warn', 'bg'],
  // STEW-199: the danger button's label.
  ['card', 'warn'],
  ['caution', 'card'],
  ['muted', 'hair'],
];

/** Non-text boundaries that identify a control, as [border, background]. */
export const BOUNDARY_PAIRS: readonly (readonly [ColorToken, ColorToken])[] = [['inputBorder', 'card']];

export interface ContrastResult {
  pair: ColorPairName;
  foreground: ColorToken;
  background: ColorToken;
  ratio: number;
  minimum: number;
}

export function contrastResults(): ContrastResult[] {
  const results: ContrastResult[] = [];
  for (const pair of COLOR_PAIR_NAMES) {
    const colors = themeColors(pair);
    for (const [foreground, background] of TEXT_PAIRS) {
      results.push({ pair, foreground, background, ratio: contrastRatio(colors[foreground], colors[background]), minimum: TEXT_MINIMUM });
    }
    for (const [foreground, background] of BOUNDARY_PAIRS) {
      results.push({ pair, foreground, background, ratio: contrastRatio(colors[foreground], colors[background]), minimum: BOUNDARY_MINIMUM });
    }
  }
  return results;
}

export function isTextPair(text: ColorToken, background: ColorToken): boolean {
  return TEXT_PAIRS.some(([t, b]) => t === text && b === background);
}
