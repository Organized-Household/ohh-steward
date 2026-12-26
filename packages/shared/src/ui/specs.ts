// Platform-neutral component specs (S1.4). Both entry points build their styles from these,
// so the web and the phone use the same sizes, radii and colour tokens (AC2).
// Rules: tap targets use minHeight and minWidth of at least 44 (AC3); nothing that holds text
// has a fixed height, so text can grow with the system setting (AC4).
import { radii, sizes, space, typeScale, type ColorToken, type TypeVariant } from '../tokens';

export interface BoxSpec {
  background?: ColorToken;
  border?: ColorToken;
  borderWidth?: number;
  radius?: number;
  /** Only the bottom corners are rounded (header block). */
  radiusBottomOnly?: boolean;
  padding?: number;
  paddingHorizontal?: number;
  paddingVertical?: number;
  minHeight?: number;
  minWidth?: number;
  gap?: number;
}

export interface TextSpec {
  variant: TypeVariant;
  tone: ColorToken;
}

export interface PressableSpec {
  box: BoxSpec;
  text: TextSpec;
}

export function textSpec(variant: TypeVariant, tone?: ColorToken): TextSpec {
  return { variant, tone: tone ?? typeScale[variant].tone };
}

export const screenSpec: BoxSpec = { background: 'bg', padding: space.page, gap: space.l };

export const cardSpec: BoxSpec = {
  background: 'card',
  border: 'hair',
  borderWidth: 1,
  radius: radii.card,
  padding: space.l,
  gap: space.m,
};

export const headerSpec: BoxSpec = {
  background: 'dark',
  radius: radii.header,
  radiusBottomOnly: true,
  paddingHorizontal: space.page,
  paddingVertical: space.page,
  gap: space.m,
};

/** danger (STEW-199): the confirm of a delete or reset, in the warning colour (Joseph, Dec 26). */
export type ButtonVariant = 'primary' | 'accent' | 'secondary' | 'danger';

const buttonBox: BoxSpec = {
  minHeight: sizes.button,
  minWidth: sizes.minTouch,
  radius: radii.button,
  paddingHorizontal: space.xl,
  paddingVertical: space.s,
};

export const buttonSpecs: Readonly<Record<ButtonVariant | 'disabled', PressableSpec>> = {
  primary: { box: { ...buttonBox, background: 'dark' }, text: textSpec('button', 'onDark') },
  accent: { box: { ...buttonBox, background: 'accent' }, text: textSpec('button', 'dark') },
  secondary: {
    box: { ...buttonBox, background: 'card', border: 'inputBorder', borderWidth: 1 },
    text: textSpec('button', 'ink'),
  },
  danger: { box: { ...buttonBox, background: 'warn' }, text: textSpec('button', 'card') },
  disabled: { box: { ...buttonBox, background: 'hair' }, text: textSpec('button', 'muted') },
};

/** Inputs sit on `card`, where their border meets 3:1. */
export const inputSpec = {
  container: { gap: space.xs - 2 } satisfies BoxSpec,
  label: textSpec('label', 'mid'),
  field: {
    background: 'card',
    border: 'inputBorder',
    borderWidth: 1,
    radius: radii.input,
    minHeight: sizes.input,
    minWidth: sizes.minTouch,
    paddingHorizontal: 14,
    paddingVertical: space.s,
  } satisfies BoxSpec,
  text: textSpec('body', 'ink'),
  error: textSpec('small', 'warn'),
} as const;

/**
 * The menu button: a three-line menu icon with no circle or outline (owner, Dec 13, 2026; DIP-UX3
 * D-1). It keeps a 44 by 44 touch target. The icon is drawn in `ink` on the page colour.
 */
export const menuButtonSpec: BoxSpec = {
  minHeight: sizes.minTouch,
  minWidth: sizes.minTouch,
};

/**
 * The slim title row under the family banner (owner, Dec 13, 2026; DIP-UX6): 65% of the old 44 row,
 * so 29 tall at least (it still grows with large text). It floats over the page with a page-coloured
 * fill at this opacity, so the page shows through it.
 */
// STEW-148 (owner, Dec 14: "make both smaller, the menu and back bar"): 24 tall at least, 55% of 44,
// down from 29; the Back bar at the bottom matches it. The title is 2 points smaller (15, from 17).
export const TITLE_ROW_MIN_HEIGHT = 24;
export const TITLE_ROW_FILL_OPACITY = 0.8;
export const TITLE_ROW_TEXT = { size: 15, lineHeight: 20 } as const;

/**
 * The compact menu button for that row (DIP-UX6 D-2): drawn 44 wide and as tall as the row, with
 * hitSlop above and below so the touch area stays at least 44 by 44 (S1.4 AC3).
 */
export const menuButtonCompactSpec: BoxSpec = {
  minHeight: TITLE_ROW_MIN_HEIGHT,
  minWidth: sizes.minTouch,
};
// STEW-148: 10 above and below keeps the 24-tall row's touch area at 44.
export const MENU_COMPACT_HIT_SLOP = { top: 10, bottom: 10, left: 0, right: 0 } as const;

export const MENU_ICON_COLOR: ColorToken = 'ink';

/**
 * The count on the menu button's top-right corner (S5.6; DIP-S5.6 D-3): unread notices, and pending
 * purchase requests once S7.5 adds them. Same colours as the primary button, so the pair is already
 * in the contrast test. It shows a state and is not a tap target.
 */
export const menuCountSpec: PressableSpec = {
  box: { radius: 10, minWidth: 20, paddingHorizontal: 5, background: 'dark' },
  text: textSpec('small', 'onDark'),
};

/** The count as the menu button shows it: nothing at 0, "9+" above 9. */
export function menuCountText(count: number | undefined): string | null {
  if (count === undefined || !(count > 0) || !Number.isFinite(count)) return null;
  return count > 9 ? '9+' : String(Math.floor(count));
}

/** The menu button's spoken label with the count: "Open menu, 2 new". */
export function menuCountLabel(label: string, count: number | undefined): string {
  const text = menuCountText(count);
  return text === null ? label : `${label}, ${text === '9+' ? 'more than 9' : text} new`;
}

/** The menu icon's size and line weight (Lucide's Menu icon). */
export const MENU_ICON_SIZE = 24;
/** STEW-148: the compact menu button's icon, scaled down with the slimmer row. */
export const MENU_COMPACT_ICON_SIZE = 20;
export const MENU_ICON_STROKE = 2;

/**
 * Every password and PIN field has a show/hide eye at its right side (owner rule, Dec 13, 2026;
 * DESIGN_DIRECTION "Password and PIN fields"). The eye is drawn in `mid` on the card background.
 */
export const PASSWORD_TOGGLE_ICON_COLOR: ColorToken = 'muted';

/** The eye button's own accessible name: "Show password" / "Hide password", or "… PIN" for a PIN field. */
export function passwordToggleLabel(fieldLabel: string, shown: boolean): string {
  const what = /\bPIN\b/.test(fieldLabel) ? 'PIN' : 'password';
  return `${shown ? 'Hide' : 'Show'} ${what}`;
}

export type BadgeTone = 'neutral' | 'accent' | 'onDark';

const badgeBox: BoxSpec = { radius: radii.chip, paddingHorizontal: 14, paddingVertical: 6 };

/** Badges show a state; they are not tap targets. */
export const badgeSpecs: Readonly<Record<BadgeTone, PressableSpec>> = {
  neutral: { box: { ...badgeBox, background: 'tint' }, text: textSpec('label', 'dark') },
  accent: { box: { ...badgeBox, background: 'accentTint' }, text: textSpec('label', 'accentInk') },
  onDark: { box: { ...badgeBox, background: 'onDark' }, text: textSpec('label', 'dark') },
};

export type BannerTone = 'notice' | 'error';

export const bannerSpecs: Readonly<Record<BannerTone, { box: BoxSpec; title: TextSpec; body: TextSpec }>> = {
  notice: {
    box: { background: 'accentTint', radius: radii.card, padding: space.l, gap: space.xxs },
    title: textSpec('lead', 'ink'),
    body: textSpec('small', 'accentInk'),
  },
  error: {
    box: { background: 'card', border: 'warn', borderWidth: 1, radius: radii.card, padding: space.l, gap: space.xxs },
    title: textSpec('lead', 'warn'),
    body: textSpec('small', 'ink'),
  },
};

export type ScreenState = 'ready' | 'loading' | 'empty' | 'error';

export const screenStateText: Readonly<Record<Exclude<ScreenState, 'ready'>, TextSpec>> = {
  loading: textSpec('body', 'muted'),
  empty: textSpec('body', 'muted'),
  error: textSpec('body', 'warn'),
};

export const LOADING_TEXT = 'Loading…';

/** Every [text, background] pair the components use, for the contrast test. */
export function componentTextPairs(): [ColorToken, ColorToken][] {
  const pairs: [ColorToken, ColorToken][] = [];
  for (const spec of Object.values(buttonSpecs)) pairs.push([spec.text.tone, spec.box.background ?? 'bg']);
  for (const spec of Object.values(badgeSpecs)) pairs.push([spec.text.tone, spec.box.background ?? 'bg']);
  pairs.push([menuCountSpec.text.tone, menuCountSpec.box.background ?? 'bg']);
  for (const spec of Object.values(bannerSpecs)) {
    pairs.push([spec.title.tone, spec.box.background ?? 'bg'], [spec.body.tone, spec.box.background ?? 'bg']);
  }
  pairs.push([inputSpec.text.tone, inputSpec.field.background], [inputSpec.label.tone, 'card'], [inputSpec.error.tone, 'card']);
  pairs.push([PASSWORD_TOGGLE_ICON_COLOR, inputSpec.field.background]);
  for (const spec of Object.values(screenStateText)) pairs.push([spec.tone, screenSpec.background ?? 'bg']);
  return pairs;
}

/** Every box spec, for the size and fixed-height tests. */
export function allBoxSpecs(): Record<string, BoxSpec> {
  const boxes: Record<string, BoxSpec> = {
    screen: screenSpec,
    card: cardSpec,
    header: headerSpec,
    inputContainer: inputSpec.container,
    inputField: inputSpec.field,
    menuButton: menuButtonSpec,
    menuCount: menuCountSpec.box,
  };
  for (const [name, spec] of Object.entries(buttonSpecs)) boxes[`button.${name}`] = spec.box;
  for (const [name, spec] of Object.entries(badgeSpecs)) boxes[`badge.${name}`] = spec.box;
  for (const [name, spec] of Object.entries(bannerSpecs)) boxes[`banner.${name}`] = spec.box;
  return boxes;
}

export const PRESSABLE_BOXES = ['inputField', 'menuButton', 'button.primary', 'button.accent', 'button.secondary', 'button.disabled'];
