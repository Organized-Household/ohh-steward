import { TITLE_ROW_MIN_HEIGHT } from '@ohh/shared/ui';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BACK_HIT_SLOP,
  BACK_ICON_SIZE,
  BACK_ROW_MIN_HEIGHT,
  BACK_TEXT,
  BACK_TEXT_SIZE,
  estimatedFooterHeight,
  footerInset,
  keyboardEvents,
  showBackFooter,
} from './back-footer';

const ROOT = join(__dirname, '..');
const read = (...parts: string[]) => readFileSync(join(ROOT, ...parts), 'utf8');

describe('DIP-STEW-147: the Back footer', () => {
  it('reads "Back" and keeps a touch area at least 44 tall (AC 2, 3, 5)', () => {
    expect(BACK_TEXT.label).toBe('Back');
    expect(BACK_ROW_MIN_HEIGHT + BACK_HIT_SLOP.top + BACK_HIT_SLOP.bottom).toBeGreaterThanOrEqual(44);
    expect(BACK_ICON_SIZE).toBeGreaterThanOrEqual(16);
  });

  it('is as slim as row 2, with text 1 to 2 points smaller than before (STEW-148)', () => {
    expect(BACK_ROW_MIN_HEIGHT).toBe(TITLE_ROW_MIN_HEIGHT);
    expect(17 - BACK_TEXT_SIZE).toBeGreaterThanOrEqual(1);
    expect(17 - BACK_TEXT_SIZE).toBeLessThanOrEqual(2);
    const footer = read('components', 'BackFooter.tsx');
    expect(footer).not.toMatch(/borderTopWidth|borderTopColor/);
    expect(footer).toMatch(/hitSlop=\{BACK_HIT_SLOP\}/);
    expect(footer).toMatch(/opacity: TITLE_ROW_FILL_OPACITY/);
  });

  it('shows only on pages with Back, and not while the keyboard is up (AC 4, B-3 a)', () => {
    expect(showBackFooter(true, false)).toBe(true);
    expect(showBackFooter(false, false)).toBe(false);
    expect(showBackFooter(true, true)).toBe(false);
    expect(showBackFooter(false, true)).toBe(false);
  });

  it('leaves its height as space under the page only while it shows (D-3)', () => {
    expect(footerInset(true, false, 80.4)).toBe(81);
    expect(footerInset(false, false, 80)).toBe(0);
    expect(footerInset(true, true, 80)).toBe(0);
    expect(footerInset(true, false, Number.NaN)).toBe(0);
    expect(footerInset(true, false, 0)).toBe(0);
  });

  it('estimates its height before measuring: the row and the home-bar space (AC 3)', () => {
    expect(estimatedFooterHeight(34)).toBe(BACK_ROW_MIN_HEIGHT + 14); // STEW-173: 20 of the 34 tucked away
    expect(estimatedFooterHeight(0)).toBe(BACK_ROW_MIN_HEIGHT);
    expect(estimatedFooterHeight(-5)).toBe(BACK_ROW_MIN_HEIGHT);
  });

  it('follows the keyboard with the events each platform sends', () => {
    expect(keyboardEvents('ios')).toEqual({ show: 'keyboardWillShow', hide: 'keyboardWillHide' });
    expect(keyboardEvents('android')).toEqual({ show: 'keyboardDidShow', hide: 'keyboardDidHide' });
  });

  it('draws a left arrow from the icon set and the word, as one button read as "Back" (AC 2, 5, B-1 a)', () => {
    const footer = read('components', 'BackFooter.tsx');
    expect(footer).toMatch(/import \{ ArrowLeft \} from 'lucide-react-native'/);
    expect(footer).toMatch(/<ArrowLeft\b/);
    expect(footer).toMatch(/accessibilityRole="button"/);
    expect(footer).toMatch(/accessibilityLabel=\{BACK_TEXT\.label\}/);
    expect(footer).toMatch(/\{BACK_TEXT\.label\}<\/RNText>/);
    expect(footer).toMatch(/paddingBottom: keptBottom\(insets\.bottom\)/); // STEW-173
    expect(footer).not.toMatch(/['"]<['"]/);
  });

  it('moves Back out of the banner row into the footer, with the same handler (AC 1, 4)', () => {
    const banner = read('components', 'FamilyBanner.tsx');
    expect(banner).not.toMatch(/ChevronLeft/);
    expect(banner.match(/accessibilityLabel="Back"/g)).toBeNull();
    expect(banner).toMatch(/<BackFooter\b[^]*?onPress=\{row\.back\}/);
    expect(banner).toMatch(/showBackFooter\(row\.hasBack, keyboardUp\)/);
    expect(banner).toMatch(/children\(rowHeight, bottomInset\)/);
  });

  it('hands the footer height to every page as bottom space (D-3)', () => {
    const layout = read('app', '(app)', '_layout.tsx');
    expect(layout).toMatch(/<ShellBottomInsetContext\.Provider value=\{bottomInset\}>/);
    expect(layout).toMatch(/goBack\(router as unknown as ShellRouter, back\)/);
    const page = read('components', 'ShellPage.tsx');
    expect(page).toMatch(/useContext\(ShellBottomInsetContext\)/);
    expect(page).toMatch(/contentBottomInset=\{bottomInset\}/);
  });

  it('gives Reset your password the same footer, back to Sign in, and no arrow at the top (D-6)', () => {
    const screen = read('app', 'forgot-password.tsx');
    expect(screen).toMatch(/<BackFooter\b/);
    expect(screen).toMatch(/router\.canGoBack\(\) \? router\.back\(\) : router\.replace\('\/sign-in'\)/);
    expect(screen).toMatch(/contentBottomInset=/);
    const top = read('components', 'TopRow.tsx');
    expect(top).not.toMatch(/ChevronLeft|Pressable|accessibilityLabel="Back"/);
  });
});
