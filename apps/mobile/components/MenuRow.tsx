// One Menu row (DIP-S6.1 D-3, D-4). A row with onPress is a button; a row without one is a
// screen from a later story, shown in the softer colour with "Coming soon" and not pressable.
// No fixed height, so the text grows with the phone's setting.
import { space } from '@ohh/shared';
import { useFontFamilies, useThemeColors } from '@ohh/shared/ui';
import { Pressable, Text, View } from 'react-native';

export function MenuRow({ label, comingSoon, onPress }: { label: string; comingSoon: string; onPress?: () => void }) {
  const colors = useThemeColors();
  const fonts = useFontFamilies();
  const box = {
    minHeight: 50,
    paddingVertical: space.s,
    justifyContent: 'center' as const,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  };
  const labelStyle = {
    fontFamily: fonts.body[500],
    fontSize: 17,
    lineHeight: 22,
    color: onPress ? colors.onDark : colors.soft,
  };
  if (!onPress) {
    return (
      <View accessible accessibilityLabel={`${label}, ${comingSoon.toLowerCase()}`} style={box}>
        <Text style={labelStyle}>{label}</Text>
        <Text style={{ fontFamily: fonts.body[400], fontSize: 13, lineHeight: 18, color: colors.soft }}>
          {comingSoon}
        </Text>
      </View>
    );
  }
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={box}>
      <Text style={labelStyle}>{label}</Text>
    </Pressable>
  );
}
