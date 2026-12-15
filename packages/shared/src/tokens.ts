// Design tokens (S1.4). Values from DESIGN_DIRECTION.md, the owner's Evergreen choice of Dec 12, 2026.
// Every colour lives behind a token, so another colour pair swaps values and not code.

export const COLOR_PAIR_NAMES = ['evergreen', 'harbour', 'plum', 'lagoon', 'midnight'] as const;
export type ColorPairName = (typeof COLOR_PAIR_NAMES)[number];

export const DEFAULT_COLOR_PAIR: ColorPairName = 'evergreen';

export interface PairColors {
  /** Header block, primary button, money hero. */
  dark: string;
  /** Divider on dark (decorative only). */
  line: string;
  /** Progress track on dark (decorative only). */
  track: string;
  /** Secondary text on dark. */
  soft: string;
  /** Highlight, progress fill, accent button. Never text on card or bg. */
  accent: string;
  /** Soft accent background (chips, notices). */
  accentTint: string;
  /** Accent-coloured text on light backgrounds. */
  accentInk: string;
  /** Links, labels, secondary buttons. */
  mid: string;
  /** Selected rows, soft dark background. */
  tint: string;
  /** Page background. */
  bg: string;
  /** Cards and inputs. */
  card: string;
  /** Hairline borders. */
  hair: string;
  /** Main text. */
  ink: string;
  /** Secondary text. Never on dark. */
  muted: string;
}

export const colorPairs: Readonly<Record<ColorPairName, Readonly<PairColors>>> = {
  evergreen: {
    dark: '#173F33',
    line: '#3C6B5C',
    track: '#2F5D4E',
    soft: '#CFE0D8',
    accent: '#D9B65C',
    accentTint: '#F3E7C8',
    accentInk: '#7A5A12',
    mid: '#2E6B57',
    tint: '#DCE9E3',
    bg: '#F6F2E9',
    card: '#FFFDF8',
    hair: '#E4DCCB',
    ink: '#1C2621',
    muted: '#55605A',
  },
  harbour: {
    dark: '#15294D',
    line: '#3A4F78',
    track: '#2B4170',
    soft: '#D3DCEC',
    accent: '#F2937A',
    accentTint: '#FCE3DB',
    accentInk: '#A8432A',
    mid: '#2F5A9E',
    tint: '#DDE5F3',
    bg: '#F5F4F1',
    card: '#FFFFFF',
    hair: '#E2E1DC',
    ink: '#161C2A',
    muted: '#545B69',
  },
  plum: {
    dark: '#3B1D3F',
    line: '#6A4A6E',
    track: '#573A5B',
    soft: '#E8D6E6',
    accent: '#F4B793',
    accentTint: '#FCE8DB',
    accentInk: '#9A4E22',
    mid: '#7A4A7E',
    tint: '#EEDFEC',
    bg: '#F7F2F1',
    card: '#FFFDFC',
    hair: '#E8DDDC',
    ink: '#241A24',
    muted: '#625660',
  },
  lagoon: {
    dark: '#0E3C44',
    line: '#3A6870',
    track: '#275A62',
    soft: '#CFE3E5',
    accent: '#F2B544',
    accentTint: '#FCEBC8',
    accentInk: '#8A5A00',
    mid: '#23707A',
    tint: '#D8EBEC',
    bg: '#F3F5F2',
    card: '#FFFFFD',
    hair: '#DDE3DE',
    ink: '#15262A',
    muted: '#4F5E60',
  },
  midnight: {
    dark: '#1A1C26',
    line: '#454857',
    track: '#333645',
    soft: '#D6D8E0',
    accent: '#8FE3C0',
    accentTint: '#D9F5EA',
    accentInk: '#1C7353',
    mid: '#3A3E52',
    tint: '#E1E3EA',
    bg: '#F4F4F6',
    card: '#FFFFFF',
    hair: '#E1E2E7',
    ink: '#14151B',
    muted: '#555866',
  },
};

/** The same in every pair. */
export const sharedColors = {
  /** Approved, money in, success. */
  good: '#1F6B4C',
  /** Declined, over limit, errors. */
  warn: '#A8492A',
  /** Close to a limit: the warning step between good and warn (DIP-STEW-119 D-1, B-1). */
  caution: '#8A5A00',
  /** Text field and unselected switch borders. Inputs always sit on `card`. */
  inputBorder: '#8C917F',
  /**
   * The On track part of a category bar (STEW-152). A bright green that stands out at 3 to 1 or more
   * on every pair's `track`; never text.
   */
  goodBar: '#4CB884',
  /** The Near pace part of a category bar (STEW-152): a bright amber, 3 to 1 or more on every `track`; never text. */
  cautionBar: '#F2B33D',
  /** The Ahead of pace and over part of a category bar (STEW-152): a bright red, 3 to 1 or more on every `track`; never text. */
  warnBar: '#FF8070',
} as const;

export interface ThemeColors extends PairColors {
  good: string;
  warn: string;
  caution: string;
  inputBorder: string;
  goodBar: string;
  cautionBar: string;
  warnBar: string;
  /** Text and icons on `dark`: the pair's `bg`. */
  onDark: string;
}

export type ColorToken = keyof ThemeColors;

export const COLOR_TOKENS: readonly ColorToken[] = [
  'dark',
  'line',
  'track',
  'soft',
  'accent',
  'accentTint',
  'accentInk',
  'mid',
  'tint',
  'bg',
  'card',
  'hair',
  'ink',
  'muted',
  'good',
  'warn',
  'caution',
  'inputBorder',
  'goodBar',
  'cautionBar',
  'warnBar',
  'onDark',
];

export function themeColors(pair: ColorPairName = DEFAULT_COLOR_PAIR): ThemeColors {
  const colors = colorPairs[pair];
  if (!colors) throw new Error('unknown_color_pair');
  return { ...colors, ...sharedColors, onDark: colors.bg };
}

/** The web reads colours from CSS variables, so the pair can change without re-rendering components. */
export function cssVariableName(token: ColorToken): string {
  return `--ohh-${token.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
}

export function cssVariables(pair: ColorPairName = DEFAULT_COLOR_PAIR): Record<string, string> {
  const colors = themeColors(pair);
  return Object.fromEntries(COLOR_TOKENS.map((token) => [cssVariableName(token), colors[token]]));
}

export const cssColors: Readonly<ThemeColors> = Object.fromEntries(
  COLOR_TOKENS.map((token) => [token, `var(${cssVariableName(token)})`]),
) as unknown as ThemeColors;

// Type. Display: Fraunces 500 and 600, optical size on. Body and controls: Inter 400, 500 and 600.
export const fonts = {
  display: { family: 'Fraunces', webStack: "'Fraunces Variable', Fraunces, Georgia, serif", weights: [500, 600] },
  body: { family: 'Inter', webStack: "'Inter Variable', Inter, system-ui, sans-serif", weights: [400, 500, 600] },
} as const;

export type FontRole = keyof typeof fonts;
export type FontWeight = 400 | 500 | 600;

/** Font family names that Expo registers for the bundled files (one family per weight). */
export const nativeFontFamilies: Readonly<Record<FontRole, Partial<Record<FontWeight, string>>>> = {
  display: { 500: 'Fraunces_500Medium', 600: 'Fraunces_600SemiBold' },
  body: { 400: 'Inter_400Regular', 500: 'Inter_500Medium', 600: 'Inter_600SemiBold' },
};

// S1.7 (DIP-S1.7): each person picks their own body font. Headings stay in Fraunces (B-2 (a)).
// The six names are exactly the check in supabase/migrations/20261215030000_person_body_font.sql;
// a test reads that file and checks the two lists match.
export const BODY_FONT_NAMES = ['inter', 'roboto', 'open_sans', 'lato', 'nunito', 'atkinson'] as const;
export type BodyFontName = (typeof BODY_FONT_NAMES)[number];
export const DEFAULT_BODY_FONT: BodyFontName = 'inter';

export function isBodyFont(value: unknown): value is BodyFontName {
  return typeof value === 'string' && (BODY_FONT_NAMES as readonly string[]).includes(value);
}

/**
 * The Expo family name for each weight the app asks for, per body font. Lato has no 500 or
 * 600, so it uses its nearest weights: 500 -> Regular, 600 -> Bold (B-3 (a)). "atkinson" is
 * Atkinson Hyperlegible Next, which has all three weights (B-3 (a)).
 */
export const bodyFontFamilies: Readonly<Record<BodyFontName, Readonly<Record<FontWeight, string>>>> = {
  inter: { 400: 'Inter_400Regular', 500: 'Inter_500Medium', 600: 'Inter_600SemiBold' },
  roboto: { 400: 'Roboto_400Regular', 500: 'Roboto_500Medium', 600: 'Roboto_600SemiBold' },
  open_sans: { 400: 'OpenSans_400Regular', 500: 'OpenSans_500Medium', 600: 'OpenSans_600SemiBold' },
  lato: { 400: 'Lato_400Regular', 500: 'Lato_400Regular', 600: 'Lato_700Bold' },
  nunito: { 400: 'Nunito_400Regular', 500: 'Nunito_500Medium', 600: 'Nunito_600SemiBold' },
  atkinson: {
    400: 'AtkinsonHyperlegibleNext_400Regular',
    500: 'AtkinsonHyperlegibleNext_500Medium',
    600: 'AtkinsonHyperlegibleNext_600SemiBold',
  },
};

/** Family names for every role with the given body font; headings stay in Fraunces. */
export function nativeFontFamiliesFor(
  body: BodyFontName = DEFAULT_BODY_FONT,
): Readonly<Record<FontRole, Partial<Record<FontWeight, string>>>> {
  return { display: nativeFontFamilies.display, body: bodyFontFamilies[body] ?? bodyFontFamilies[DEFAULT_BODY_FONT] };
}

export interface TypeStyle {
  font: FontRole;
  size: number;
  lineHeight: number;
  weight: FontWeight;
  letterSpacing?: number;
  /** Default colour; a component may pass another tone. */
  tone: ColorToken;
}

export const typeScale = {
  hero: { font: 'display', size: 54, lineHeight: 57, weight: 500, letterSpacing: -1, tone: 'ink' },
  title: { font: 'display', size: 34, lineHeight: 37, weight: 600, tone: 'ink' },
  section: { font: 'display', size: 20, lineHeight: 25, weight: 600, tone: 'ink' },
  appBar: { font: 'display', size: 19, lineHeight: 24, weight: 600, tone: 'ink' },
  lead: { font: 'body', size: 16, lineHeight: 22, weight: 600, tone: 'mid' },
  body: { font: 'body', size: 16, lineHeight: 24, weight: 400, tone: 'ink' },
  bodySmall: { font: 'body', size: 15, lineHeight: 22, weight: 400, tone: 'muted' },
  label: { font: 'body', size: 14, lineHeight: 20, weight: 600, tone: 'mid' },
  small: { font: 'body', size: 13, lineHeight: 18, weight: 400, tone: 'muted' },
  button: { font: 'body', size: 17, lineHeight: 22, weight: 600, tone: 'onDark' },
  webHero: { font: 'display', size: 60, lineHeight: 63, weight: 600, tone: 'ink' },
  webSection: { font: 'display', size: 40, lineHeight: 46, weight: 600, tone: 'ink' },
  webLead: { font: 'body', size: 20, lineHeight: 30, weight: 400, tone: 'muted' },
} as const satisfies Record<string, TypeStyle>;

export type TypeVariant = keyof typeof typeScale;

/** 8px base step; gaps of 10, 12 and 16; 20px page padding on the phone. */
export const space = { xxs: 4, xs: 8, s: 10, m: 12, l: 16, page: 20, xl: 24, xxl: 32 } as const;

export const radii = {
  /** Bottom corners of the dark header block. */
  header: 28,
  /** Large cards and the child's hero card. */
  large: 20,
  card: 16,
  input: 16,
  chip: 18,
  /** Pill buttons: half the button height. */
  button: 26,
} as const;

export const sizes = {
  /** Every tap target. */
  minTouch: 44,
  /** Primary buttons. */
  button: 52,
  input: 50,
  chip: 36,
  /** Base px for rem on the web. */
  webBase: 16,
} as const;
