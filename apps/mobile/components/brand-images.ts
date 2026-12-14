// DIP-STEW-150 D-6: the OHh logo and the Steward emblem in each of the five colour pairs, so the
// logos follow the person's own pair like the rest of the app. The file names come from
// lib/brand.ts (brandImageFile); lib/brand.test.ts checks this map against them. Images bundled
// from JS ship by EAS Update, so changing them needs no new phone build.
import type { ColorPairName } from '@ohh/shared';
import type { ImageSourcePropType } from 'react-native';
import EVERGREEN_LOGO from '../assets/brand/evergreen-logo.png';
import EVERGREEN_EMBLEM from '../assets/brand/evergreen-emblem.png';
import HARBOUR_LOGO from '../assets/brand/harbour-logo.png';
import HARBOUR_EMBLEM from '../assets/brand/harbour-emblem.png';
import PLUM_LOGO from '../assets/brand/plum-logo.png';
import PLUM_EMBLEM from '../assets/brand/plum-emblem.png';
import LAGOON_LOGO from '../assets/brand/lagoon-logo.png';
import LAGOON_EMBLEM from '../assets/brand/lagoon-emblem.png';
import MIDNIGHT_LOGO from '../assets/brand/midnight-logo.png';
import MIDNIGHT_EMBLEM from '../assets/brand/midnight-emblem.png';

export const BRAND_IMAGES: Readonly<Record<ColorPairName, { logo: ImageSourcePropType; emblem: ImageSourcePropType }>> = {
  evergreen: { logo: EVERGREEN_LOGO, emblem: EVERGREEN_EMBLEM },
  harbour: { logo: HARBOUR_LOGO, emblem: HARBOUR_EMBLEM },
  plum: { logo: PLUM_LOGO, emblem: PLUM_EMBLEM },
  lagoon: { logo: LAGOON_LOGO, emblem: LAGOON_EMBLEM },
  midnight: { logo: MIDNIGHT_LOGO, emblem: MIDNIGHT_EMBLEM },
};
