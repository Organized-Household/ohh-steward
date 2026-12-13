// The top of Sign in and Forgot password in the FlockPulse layout (DIP-UX1 D-2): "Powered by:" in
// small muted text, then the wordmark, centred, in the display font. The owner's logo
// (assets/steward-logo.png) replaces the wordmark when it arrives.
import { Text } from '@ohh/shared/ui';
import { View } from 'react-native';
import { APP_NAME } from '../lib/app-name';

export function PoweredByBlock() {
  return (
    <View style={{ gap: 4, paddingVertical: 12 }}>
      <Text variant="small">Powered by:</Text>
      <Text variant="hero" tone="dark" level={1} align="center">
        {APP_NAME}
      </Text>
    </View>
  );
}
