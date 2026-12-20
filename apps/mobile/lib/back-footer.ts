// The Back footer (DIP-STEW-147; owner, Dec 14: "the < button can we put it at the footer? instead of
// just <, make it < Back or something better?"). One bar at the bottom of every page that has a way back:
// a left arrow from the app's icon set and the word Back, above the phone's home bar. The pure parts
// live here so they can be tested without a phone.
// STEW-148 (owner, Dec 14: "can we make the <- Back row the same height as the Menu/Page Name row? ...
// remove the line above ... make it a point or 2 smaller"): the row is as slim as row 2, with no
// hairline and text 2 points smaller; hitSlop above and below keeps the touch area at least 44 tall.
// The phone's home-bar space under it stays, less STEW-173's tuck (owner, Dec 18: "The <- Back button
// should be lowered too"), so the bar still sits clear of the home bar.
import { MENU_COMPACT_HIT_SLOP, TITLE_ROW_MIN_HEIGHT, TITLE_ROW_TEXT } from '@ohh/shared/ui';
import { keptBottom } from './footer';

export const BACK_TEXT = {
  /** The word on the bar, and what screen readers say. */
  label: 'Back',
} as const;

/** The row's height: the same as row 2 (STEW-148). */
export const BACK_ROW_MIN_HEIGHT = TITLE_ROW_MIN_HEIGHT;
/** Touch area above and below the row, as on row 2's menu button, so it is at least 44 tall. */
export const BACK_HIT_SLOP = MENU_COMPACT_HIT_SLOP;
/** The Back text matches row 2's title: 15 points, 2 smaller than PR 84's 17; the arrow scaled with it. */
export const BACK_TEXT_SIZE = TITLE_ROW_TEXT.size;
export const BACK_TEXT_LINE_HEIGHT = TITLE_ROW_TEXT.lineHeight;
export const BACK_ICON_SIZE = 20;

/** D-1: the bar's height before it has been measured: the row and the home-bar space (no hairline since STEW-148). */
export function estimatedFooterHeight(bottomSafeArea: number): number {
  return BACK_ROW_MIN_HEIGHT + keptBottom(bottomSafeArea);
}

/** D-2, D-5, B-3 a: the bar shows on a page with Back, never on My budget, and hides while the keyboard is up. */
export function showBackFooter(hasBack: boolean, keyboardUp: boolean): boolean {
  return hasBack && !keyboardUp;
}

/** D-3: the space a page leaves under its content so nothing ends up hidden under the bar. */
export function footerInset(hasBack: boolean, keyboardUp: boolean, height: number): number {
  if (!showBackFooter(hasBack, keyboardUp)) return 0;
  return Number.isFinite(height) && height > 0 ? Math.ceil(height) : 0;
}

/**
 * B-3 a: which keyboard events hide and show the bar. The iPhone announces the keyboard before it
 * moves, so the bar goes as it starts to rise; Android only says so once it is up.
 */
export function keyboardEvents(os: string): { show: 'keyboardWillShow' | 'keyboardDidShow'; hide: 'keyboardWillHide' | 'keyboardDidHide' } {
  return os === 'ios' ? { show: 'keyboardWillShow', hide: 'keyboardWillHide' } : { show: 'keyboardDidShow', hide: 'keyboardDidHide' };
}
