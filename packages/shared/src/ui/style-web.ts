// Pure CSS style objects from the specs. Colours are CSS variables (the pair is set once on the page);
// text sizes are rem, so the browser's text size setting scales them.
import { cssColors, fonts, sizes, typeScale } from '../tokens';
import type { BoxSpec, TextSpec } from './specs';

export type WebStyle = Record<string, string | number>;

const px = (value: number): string => `${value}px`;
export const rem = (value: number): string => `${value / sizes.webBase}rem`;

export function webBox(spec: BoxSpec): WebStyle {
  const style: WebStyle = { boxSizing: 'border-box' };
  if (spec.background) style.backgroundColor = cssColors[spec.background];
  if (spec.border) style.border = `${px(spec.borderWidth ?? 1)} solid ${cssColors[spec.border]}`;
  if (spec.radius !== undefined) {
    style.borderRadius = spec.radiusBottomOnly ? `0 0 ${px(spec.radius)} ${px(spec.radius)}` : px(spec.radius);
  }
  if (spec.padding !== undefined) style.padding = px(spec.padding);
  if (spec.paddingHorizontal !== undefined) {
    style.paddingLeft = px(spec.paddingHorizontal);
    style.paddingRight = px(spec.paddingHorizontal);
  }
  if (spec.paddingVertical !== undefined) {
    style.paddingTop = px(spec.paddingVertical);
    style.paddingBottom = px(spec.paddingVertical);
  }
  if (spec.minHeight !== undefined) style.minHeight = rem(spec.minHeight);
  if (spec.minWidth !== undefined) style.minWidth = rem(spec.minWidth);
  if (spec.gap !== undefined) style.gap = px(spec.gap);
  return style;
}

export function webText(spec: TextSpec): WebStyle {
  const type = typeScale[spec.variant];
  const style: WebStyle = {
    margin: 0,
    fontFamily: fonts[type.font].webStack,
    fontWeight: type.weight,
    fontSize: rem(type.size),
    lineHeight: type.lineHeight / type.size,
    color: cssColors[spec.tone],
  };
  if ('letterSpacing' in type) style.letterSpacing = px(type.letterSpacing);
  return style;
}
