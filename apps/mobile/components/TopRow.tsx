// Top row for screens without expo-router's header (DIP-UX1 D-5): the screen's title in the display font.
// DIP-UX7: only the pages before sign-in use it now.
// DIP-STEW-147 D-6: Back left this row for the bar at the bottom of the screen (BackFooter), as on the
// signed-in pages.
import { Text } from '@ohh/shared/ui';
import { View } from 'react-native';

export function TopRow({ title }: { title: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44 }}>
      <View style={{ flexShrink: 1 }}>
        <Text variant="appBar" level={1}>
          {title}
        </Text>
      </View>
    </View>
  );
}
