// DIP-STEW-150: the Evergreen brand in one place, so the app config, the Sign in logo and the tests
// agree. The OHh logo is wide (1504 by 704 in the brand files), so the Sign in block keeps that shape.
import { DEFAULT_COLOR_PAIR, type ColorPairName } from '@ohh/shared';
import { isColourPair } from './colour-pair';

export const BRAND_BACKGROUND = '#173F33';
export const OHH_LOGO_ASPECT = 1504 / 704;
// FlockPulse's sign-in shows its logo up to 280 wide (DIP-UX1 D-2). The OHh logo files keep that size.
export const SIGN_IN_LOGO_WIDTH = 280;
export const SIGN_IN_LOGO_LABEL = 'OHh Steward';

// DIP-STEW-150-wordmark W-1, W-2: the Steward wordmark (icon with STEWARD under it, 792 by 951
// once cropped) sits in a square of the pair's dark colour, up to 220 wide, so the form stays in view.
export const WORDMARK_ASPECT = 792 / 951;
export const SIGN_IN_SQUARE_MAX = 220;
/** Space around the wordmark inside the square, as a share of the square's side. */
export const SIGN_IN_SQUARE_PADDING = 0.12;

export function signInSquare(screenWidth: number): {
  side: number;
  padding: number;
  image: { width: number; height: number };
} {
  const side = Math.min(SIGN_IN_SQUARE_MAX, Math.max(0, screenWidth - 48));
  const padding = Math.round(side * SIGN_IN_SQUARE_PADDING);
  const height = side - 2 * padding;
  return { side, padding, image: { width: Math.round(height * WORDMARK_ASPECT), height } };
}

/**
 * DIP-STEW-150 D-6: the in-app logos follow the person's own colour pair (owner, Dec 14: colour is
 * each person's pick, Evergreen the default). The pair comes from ColourPairProvider: the person's
 * pair when signed in, before that the last pair this phone showed, Evergreen when none. The app
 * icon and the splash are fixed in the build and stay Evergreen. The wordmark is the Sign in square's
 * artwork (DIP-STEW-150-wordmark W-1).
 */
export type BrandImage = 'logo' | 'emblem' | 'wordmark';

/** The bundled file for a pair's logo or emblem, under apps/mobile/assets/. */
export function brandImageFile(pair: ColorPairName, image: BrandImage): string {
  const known = isColourPair(pair) ? pair : DEFAULT_COLOR_PAIR;
  return `brand/${known}-${image}.png`;
}
