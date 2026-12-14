// The top of Sign in and Forgot password in the FlockPulse layout (DIP-UX1 D-2, DIP-STEW-150 D-3):
// "Powered by:" in small muted text, then the OHh logo, centred, up to 280 wide like FlockPulse's.
import { Text } from '@ohh/shared/ui';
import { Image, View, useWindowDimensions } from 'react-native';
import OHH_LOGO from '../assets/ohh-logo.png';
import { SIGN_IN_LOGO_LABEL, signInLogoSize } from '../lib/brand';

export function PoweredByBlock() {
  const { width } = useWindowDimensions();
  const size = signInLogoSize(width);
  return (
    <View style={{ gap: 4, paddingVertical: 12 }}>
      <Text variant="small">Powered by:</Text>
      <View style={{ alignItems: 'center' }}>
        <Image
          source={OHH_LOGO}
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
