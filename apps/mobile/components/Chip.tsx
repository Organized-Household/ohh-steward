// A choice chip (DIP-S6.3 D-1; pattern: AddSpending's category chips): 44 tall, rounded; the chosen
// one is filled dark with light text, the others are outlined on the card colour.
import { sizes } from '@ohh/shared';
import { Text, useThemeColors } from '@ohh/shared/ui';
import { Pressable } from 'react-native';

export function Chip({
  label,
  selected,
  onPress,
  accessibilityLabel,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  accessibilityLabel?: string;
}) {
  const colors = useThemeColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={{
        minHeight: sizes.minTouch,
        justifyContent: 'center',
        paddingHorizontal: 14,
        borderRadius: sizes.minTouch / 2,
        borderWidth: 1,
        borderColor: selected ? colors.dark : colors.line,
        backgroundColor: selected ? colors.dark : colors.card,
      }}
    >
      <Text variant="label" tone={selected ? 'onDark' : 'ink'} align="center">
        {label}
      </Text>
    </Pressable>
  );
}
