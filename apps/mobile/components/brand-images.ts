// DIP-STEW-150 D-6: the OHh logo and the Steward emblem in each of the five colour pairs, so the
// logos follow the person's own pair like the rest of the app. The Steward wordmark for the Sign in
// square came later (DIP-STEW-150-wordmark W-1). The file names come from
// lib/brand.ts (brandImageFile); lib/brand.test.ts checks this map against them. Images bundled
// from JS ship by EAS Update, so changing them needs no new phone build.
import type { ColorPairName } from '@ohh/shared';
import type { ImageSourcePropType } from 'react-native';
import EVERGREEN_LOGO from '../assets/brand/evergreen-logo.png';
import EVERGREEN_EMBLEM from '../assets/brand/evergreen-emblem.png';
import EVERGREEN_WORDMARK from '../assets/brand/evergreen-wordmark.png';
import HARBOUR_LOGO from '../assets/brand/harbour-logo.png';
import HARBOUR_EMBLEM from '../assets/brand/harbour-emblem.png';
import HARBOUR_WORDMARK from '../assets/brand/harbour-wordmark.png';
import PLUM_LOGO from '../assets/brand/plum-logo.png';
import PLUM_EMBLEM from '../assets/brand/plum-emblem.png';
import PLUM_WORDMARK from '../assets/brand/plum-wordmark.png';
import LAGOON_LOGO from '../assets/brand/lagoon-logo.png';
import LAGOON_EMBLEM from '../assets/brand/lagoon-emblem.png';
import LAGOON_WORDMARK from '../assets/brand/lagoon-wordmark.png';
import MIDNIGHT_LOGO from '../assets/brand/midnight-logo.png';
import MIDNIGHT_EMBLEM from '../assets/brand/midnight-emblem.png';
import MIDNIGHT_WORDMARK from '../assets/brand/midnight-wordmark.png';

export const BRAND_IMAGES: Readonly<Record<ColorPairName, {
  logo: ImageSourcePropType;
  emblem: ImageSourcePropType;
  wordmark: ImageSourcePropType;
}>> = {
  evergreen: { logo: EVERGREEN_LOGO, emblem: EVERGREEN_EMBLEM, wordmark: EVERGREEN_WORDMARK },
  harbour: { logo: HARBOUR_LOGO, emblem: HARBOUR_EMBLEM, wordmark: HARBOUR_WORDMARK },
  plum: { logo: PLUM_LOGO, emblem: PLUM_EMBLEM, wordmark: PLUM_WORDMARK },
  lagoon: { logo: LAGOON_LOGO, emblem: LAGOON_EMBLEM, wordmark: LAGOON_WORDMARK },
  midnight: { logo: MIDNIGHT_LOGO, emblem: MIDNIGHT_EMBLEM, wordmark: MIDNIGHT_WORDMARK },
};
