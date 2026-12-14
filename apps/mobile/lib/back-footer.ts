// The Back footer (DIP-STEW-147; owner, Dec 14: "the < button can we put it at the footer? instead of
// just <, make it < Back or something better?"). One bar at the bottom of every page that has a way back:
// a left arrow from the app's icon set and the word Back, above the phone's home bar. The pure parts
// live here so they can be tested without a phone.

export const BACK_TEXT = {
  /** The word on the bar, and what screen readers say. */
  label: 'Back',
} as const;

/** The tappable row's height, above the 44-point minimum touch target. */
export const BACK_ROW_MIN_HEIGHT = 48;
export const BACK_ICON_SIZE = 24;
export const BACK_TEXT_SIZE = 17;

/** D-1: the bar's height before it has been measured: the row, its hairline and the home-bar space. */
export function estimatedFooterHeight(bottomSafeArea: number): number {
  return BACK_ROW_MIN_HEIGHT + 1 + Math.max(0, bottomSafeArea);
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
