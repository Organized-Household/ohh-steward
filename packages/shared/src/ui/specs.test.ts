import { describe, expect, it } from 'vitest';
import { COLOR_PAIR_NAMES, sizes, themeColors, typeScale, type TypeVariant } from '../tokens';
import { MENU_COMPACT_HIT_SLOP, MENU_ICON_COLOR, TITLE_ROW_TEXT, PRESSABLE_BOXES, TITLE_ROW_FILL_OPACITY, TITLE_ROW_MIN_HEIGHT, allBoxSpecs, menuButtonCompactSpec, menuButtonSpec, menuCountLabel, menuCountSpec, menuCountText, buttonSpecs, inputSpec, passwordToggleLabel, textSpec } from './specs';
import { nativeBox, nativeText } from './style-native';
import { webBox, webText } from './style-web';

const boxes = allBoxSpecs();

// S1.4 AC3 (44px targets) and AC4 (text grows with the phone's text size and is not cut off).
describe('component specs', () => {
  it.each(PRESSABLE_BOXES)('%s is at least 44 by 44', (name) => {
    const box = boxes[name];
    expect(box, name).toBeDefined();
    expect(box?.minHeight ?? 0).toBeGreaterThanOrEqual(sizes.minTouch);
    expect(box?.minWidth ?? 0).toBeGreaterThanOrEqual(sizes.minTouch);
  });

  // DIP-UX3 D-1 (owner, Dec 13): no circle around the menu icon, and the icon shows on the page colour.
  it('draws the menu button with no circle or outline, its icon in ink', () => {
    expect(menuButtonSpec.radius).toBeUndefined();
    expect(menuButtonSpec.border).toBeUndefined();
    expect(menuButtonSpec.borderWidth).toBeUndefined();
    expect(MENU_ICON_COLOR).toBe('ink');
  });

  // DIP-UX6 D-1, D-2 (owner, Dec 13): the title row was 65% of the old 44 row; STEW-148 (owner, Dec 14:
  // "make both smaller") brings it to 55%. The compact menu button keeps a 44 by 44 touch area through
  // hitSlop (S1.4 AC3).
  it('makes the title row 55% of 44 and keeps a 44 touch area on its menu button', () => {
    expect(TITLE_ROW_MIN_HEIGHT).toBe(Math.round(sizes.minTouch * 0.55));
    expect(TITLE_ROW_TEXT.size).toBe(15);
    expect(TITLE_ROW_TEXT.lineHeight).toBeLessThanOrEqual(TITLE_ROW_MIN_HEIGHT);
    expect(menuButtonCompactSpec.minHeight).toBe(TITLE_ROW_MIN_HEIGHT);
    expect(menuButtonCompactSpec.minWidth ?? 0).toBeGreaterThanOrEqual(sizes.minTouch);
    const tall = (menuButtonCompactSpec.minHeight ?? 0) + MENU_COMPACT_HIT_SLOP.top + MENU_COMPACT_HIT_SLOP.bottom;
    expect(tall).toBeGreaterThanOrEqual(sizes.minTouch);
    expect(TITLE_ROW_FILL_OPACITY).toBeGreaterThan(0);
    expect(TITLE_ROW_FILL_OPACITY).toBeLessThan(1);
  });

  it('keeps primary buttons 52 tall and inputs on card', () => {
    expect(buttonSpecs.primary.box.minHeight).toBe(52);
    // STEW-199: deletes and resets confirm with a red button.
    expect(buttonSpecs.danger.box.background).toBe('warn');
    expect(buttonSpecs.danger.text.tone).toBe('card');
    expect(inputSpec.field.background).toBe('card');
  });

  it('never fixes a height, so boxes grow with their text', () => {
    for (const [name, box] of Object.entries(boxes)) {
      expect(Object.keys(box), name).not.toContain('height');
      for (const pair of COLOR_PAIR_NAMES) {
        expect(Object.keys(nativeBox(box, themeColors(pair))), name).not.toContain('height');
      }
      expect(Object.keys(webBox(box)), name).not.toContain('height');
    }
  });

  it('gives every type variant a bundled phone font and no fontWeight', () => {
    for (const variant of Object.keys(typeScale) as TypeVariant[]) {
      const style = nativeText(textSpec(variant), themeColors());
      expect(style.fontFamily).toMatch(/^(Fraunces|Inter)_/);
      expect(Object.keys(style)).not.toContain('fontWeight');
    }
  });

  it('sizes web text in rem so the browser text setting scales it', () => {
    const style = webText(textSpec('body'));
    expect(style.fontSize).toBe('1rem');
    expect(style.color).toBe('var(--ohh-ink)');
    expect(webBox(buttonSpecs.primary.box).minHeight).toBe('3.25rem');
  });
});

// Owner rule, Dec 13: the show/hide eye has its own label, which names a PIN when the field is one.
describe('password toggle label', () => {
  it('says show or hide password', () => {
    expect(passwordToggleLabel('Password', false)).toBe('Show password');
    expect(passwordToggleLabel('New password', true)).toBe('Hide password');
  });

  it('says PIN for a PIN field', () => {
    expect(passwordToggleLabel('PIN', false)).toBe('Show PIN');
    expect(passwordToggleLabel('Your PIN', true)).toBe('Hide PIN');
    expect(passwordToggleLabel('Spinner', false)).toBe('Show password');
  });
});

// S5.6 (DIP-S5.6 D-3): the count on the menu button.
describe('menu button count', () => {
  it('shows nothing at 0 or below, the number up to 9, then 9+', () => {
    expect(menuCountText(undefined)).toBeNull();
    expect(menuCountText(0)).toBeNull();
    expect(menuCountText(-3)).toBeNull();
    expect(menuCountText(Number.NaN)).toBeNull();
    expect(menuCountText(1)).toBe('1');
    expect(menuCountText(9)).toBe('9');
    expect(menuCountText(10)).toBe('9+');
    expect(menuCountText(250)).toBe('9+');
  });

  it('says the count in the button\'s label', () => {
    expect(menuCountLabel('Open menu', 0)).toBe('Open menu');
    expect(menuCountLabel('Open menu', undefined)).toBe('Open menu');
    expect(menuCountLabel('Open menu', 2)).toBe('Open menu, 2 new');
    expect(menuCountLabel('Open menu', 12)).toBe('Open menu, more than 9 new');
  });

  it('uses the primary button\'s colours and fixes no height', () => {
    expect(menuCountSpec.box.background).toBe(buttonSpecs.primary.box.background);
    expect(menuCountSpec.text.tone).toBe(buttonSpecs.primary.text.tone);
    expect(menuCountSpec.box.minHeight).toBeUndefined();
  });
});
