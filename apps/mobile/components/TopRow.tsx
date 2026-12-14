// Top row for screens without expo-router's header (DIP-UX1 D-5): a 44 by 44 Back button, then the
// screen's title in the display font. Back goes to the previous screen, or to `fallback` when the
// screen was opened directly and there is nothing to go back to.
// DIP-UX7: only the pages before sign-in use it now; every signed-in page has Back in the shell's row 2.
import { sizes } from '@ohh/shared';
import { Text, useThemeColors } from '@ohh/shared/ui';
import { useRouter, type Href } from 'expo-router';
import { ChevronLeft } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

export function TopRow({ title, fallback }: { title: string; fallback: Href }) {
  const colors = useThemeColors();
  const router = useRouter();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Back"
        onPress={() => (router.canGoBack() ? router.back() : router.replace(fallback))}
        style={{ width: sizes.minTouch, height: sizes.minTouch, alignItems: 'center', justifyContent: 'center', marginLeft: -10 }}
      >
        <ChevronLeft size={24} color={colors.ink} />
      </Pressable>
      <View style={{ flexShrink: 1 }}>
        <Text variant="appBar" level={1}>
          {title}
        </Text>
      </View>
    </View>
  );
}
