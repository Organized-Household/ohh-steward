// The top of Sign in, Forgot password, Two-step and the lock screen in the FlockPulse layout
// (DIP-UX1 D-2, DIP-STEW-150 D-3): "Powered by:" in small muted text, then the Steward wordmark on
// a rounded square in the pair's dark colour (DIP-STEW-150-wordmark W-2, W-3), in the colour pair
// on screen (D-6: before sign-in, the last pair this phone showed).
import { radii } from '@ohh/shared';
import { Text, useThemeColors } from '@ohh/shared/ui';
import { Image, View, useWindowDimensions } from 'react-native';
import { SIGN_IN_LOGO_LABEL, signInSquare } from '../lib/brand';
import { BRAND_IMAGES } from './brand-images';
import { useColourPair } from './ColourPairProvider';

export function PoweredByBlock() {
  const { width } = useWindowDimensions();
  const square = signInSquare(width);
  const { pair } = useColourPair();
  const colors = useThemeColors();
  return (
    <View style={{ gap: 4, paddingVertical: 12 }}>
      <Text variant="small">Powered by:</Text>
      <View style={{ alignItems: 'center' }}>
        <View
          style={{
            width: square.side,
            height: square.side,
            borderRadius: radii.large,
            backgroundColor: colors.dark,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Image
            source={BRAND_IMAGES[pair].wordmark}
            style={square.image}
            resizeMode="contain"
            accessible
            accessibilityRole="image"
            accessibilityLabel={SIGN_IN_LOGO_LABEL}
          />
        </View>
      </View>
    </View>
  );
}
