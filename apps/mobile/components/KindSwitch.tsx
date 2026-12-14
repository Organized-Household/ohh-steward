// Money out or Money in for a new category (DIP-STEW-149 D-5): two halves of one pill, Money out
// picked to start, the same look as the Spent / Money in switch on Add spending.
import { sizes } from '@ohh/shared';
import { Text, useThemeColors } from '@ohh/shared/ui';
import { Pressable, View } from 'react-native';
import { CATEGORY_TEXT } from '../lib/categories';
import type { CategoryKind } from '../lib/home';

export function KindSwitch({ value, onChange }: { value: CategoryKind; onChange: (value: CategoryKind) => void }) {
  const colors = useThemeColors();
  const part = (kind: CategoryKind) => {
    const selected = value === kind;
    const label = CATEGORY_TEXT.kindOf(kind);
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${CATEGORY_TEXT.kindLabel}, ${label}`}
        accessibilityState={{ selected }}
        onPress={() => onChange(kind)}
        style={{
          flex: 1,
          minHeight: sizes.minTouch,
          justifyContent: 'center',
          borderRadius: sizes.minTouch / 2,
          backgroundColor: selected ? colors.card : 'transparent',
        }}
      >
        <Text variant="label" tone={selected ? 'ink' : 'mid'} align="center">
          {label}
        </Text>
      </Pressable>
    );
  };
  return (
    <View style={{ flexDirection: 'row', padding: 4, borderRadius: sizes.minTouch / 2 + 4, backgroundColor: colors.track }}>
      {part('expense')}
      {part('income')}
    </View>
  );
}
