// Round close button for the Menu (DIP-S6.1 D-4): an X drawn with two bars, 44 by 44.
import { sizes } from '@ohh/shared';
import { useThemeColors } from '@ohh/shared/ui';
import { Pressable, View } from 'react-native';

export function CloseButton({ label, onPress }: { label: string; onPress: () => void }) {
  const colors = useThemeColors();
  const bar = (angle: string) => (
    <View
      style={{
        position: 'absolute',
        width: 18,
        borderTopWidth: 2,
        borderTopColor: colors.onDark,
        transform: [{ rotate: angle }],
      }}
    />
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{
        width: sizes.minTouch,
        height: sizes.minTouch,
        borderRadius: sizes.minTouch / 2,
        borderWidth: 1,
        borderColor: colors.line,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {bar('45deg')}
      {bar('-45deg')}
    </Pressable>
  );
}
