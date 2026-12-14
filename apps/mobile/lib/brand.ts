// DIP-STEW-150: the Evergreen brand in one place, so the app config, the Sign in logo and the tests
// agree. The OHh logo is wide (1504 by 704 in the brand files), so the Sign in block keeps that shape.
import { DEFAULT_COLOR_PAIR, type ColorPairName } from '@ohh/shared';
import { isColourPair } from './colour-pair';

export const BRAND_BACKGROUND = '#173F33';
export const OHH_LOGO_ASPECT = 1504 / 704;
// FlockPulse's sign-in shows its logo up to 280 wide (DIP-UX1 D-2); Steward's logo sits the same way.
export const SIGN_IN_LOGO_WIDTH = 280;
export const SIGN_IN_LOGO_LABEL = 'OHh Steward';

export function signInLogoSize(screenWidth: number): { width: number; height: number } {
  const width = Math.min(SIGN_IN_LOGO_WIDTH, Math.max(0, screenWidth - 48));
  return { width, height: Math.round(width / OHH_LOGO_ASPECT) };
}

/**
 * DIP-STEW-150 D-6: the in-app logos follow the person's own colour pair (owner, Dec 14: colour is
 * each person's pick, Evergreen the default). The pair comes from ColourPairProvider: the person's
 * pair when signed in, before that the last pair this phone showed, Evergreen when none. The app
 * icon and the splash are fixed in the build and stay Evergreen.
 */
export type BrandImage = 'logo' | 'emblem';

/** The bundled file for a pair's logo or emblem, under apps/mobile/assets/. */
export function brandImageFile(pair: ColorPairName, image: BrandImage): string {
  const known = isColourPair(pair) ? pair : DEFAULT_COLOR_PAIR;
  return `brand/${known}-${image}.png`;
}
