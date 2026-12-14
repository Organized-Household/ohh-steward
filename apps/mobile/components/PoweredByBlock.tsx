// The top of Sign in and Forgot password in the FlockPulse layout (DIP-UX1 D-2, DIP-STEW-150 D-3):
// "Powered by:" in small muted text, then the OHh logo, centred, up to 280 wide like FlockPulse's,
// in the colour pair on screen (D-6: before sign-in, the last pair this phone showed).
import { Text } from '@ohh/shared/ui';
import { Image, View, useWindowDimensions } from 'react-native';
import { SIGN_IN_LOGO_LABEL, signInLogoSize } from '../lib/brand';
import { BRAND_IMAGES } from './brand-images';
import { useColourPair } from './ColourPairProvider';

export function PoweredByBlock() {
  const { width } = useWindowDimensions();
  const size = signInLogoSize(width);
  const { pair } = useColourPair();
  return (
    <View style={{ gap: 4, paddingVertical: 12 }}>
      <Text variant="small">Powered by:</Text>
      <View style={{ alignItems: 'center' }}>
        <Image
          source={BRAND_IMAGES[pair].logo}
          style={size}
          resizeMode="contain"
          accessible
          accessibilityRole="image"
          accessibilityLabel={SIGN_IN_LOGO_LABEL}
        />
      </View>
    </View>
  );
}
