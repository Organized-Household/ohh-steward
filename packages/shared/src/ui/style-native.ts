// Pure React Native style objects from the specs (no react-native import, so tests can read them).
import { DEFAULT_BODY_FONT, nativeFontFamiliesFor, typeScale, type BodyFontName, type ThemeColors } from '../tokens';
import type { BoxSpec, TextSpec } from './specs';

export interface NativeBoxStyle {
  backgroundColor?: string;
  borderColor?: string;
  borderWidth?: number;
  borderRadius?: number;
  borderBottomLeftRadius?: number;
  borderBottomRightRadius?: number;
  padding?: number;
  paddingHorizontal?: number;
  paddingVertical?: number;
  minHeight?: number;
  minWidth?: number;
  gap?: number;
}

export interface NativeTextStyle {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  letterSpacing?: number;
  color: string;
}

export function nativeBox(spec: BoxSpec, colors: ThemeColors): NativeBoxStyle {
  const style: NativeBoxStyle = {};
  if (spec.background) style.backgroundColor = colors[spec.background];
  if (spec.border) style.borderColor = colors[spec.border];
  if (spec.borderWidth !== undefined) style.borderWidth = spec.borderWidth;
  if (spec.radius !== undefined) {
    if (spec.radiusBottomOnly) {
      style.borderBottomLeftRadius = spec.radius;
      style.borderBottomRightRadius = spec.radius;
    } else {
      style.borderRadius = spec.radius;
    }
  }
  if (spec.padding !== undefined) style.padding = spec.padding;
  if (spec.paddingHorizontal !== undefined) style.paddingHorizontal = spec.paddingHorizontal;
  if (spec.paddingVertical !== undefined) style.paddingVertical = spec.paddingVertical;
  if (spec.minHeight !== undefined) style.minHeight = spec.minHeight;
  if (spec.minWidth !== undefined) style.minWidth = spec.minWidth;
  if (spec.gap !== undefined) style.gap = spec.gap;
  return style;
}

/**
 * Sizes are in points and scale with the phone's text setting (React Native's default). Body
 * text uses the person's own font (S1.7); headings stay in Fraunces.
 */
export function nativeText(spec: TextSpec, colors: ThemeColors, body: BodyFontName = DEFAULT_BODY_FONT): NativeTextStyle {
  const type = typeScale[spec.variant];
  const fontFamily = nativeFontFamiliesFor(body)[type.font][type.weight];
  if (!fontFamily) throw new Error('font_weight_not_bundled');
  const style: NativeTextStyle = {
    fontFamily,
    fontSize: type.size,
    lineHeight: type.lineHeight,
    color: colors[spec.tone],
  };
  if ('letterSpacing' in type) style.letterSpacing = type.letterSpacing;
  return style;
}
