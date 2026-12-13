// The environment label at the bottom of every screen, on non-production builds only (S1.3 AC3;
// owner, Dec 13; DIP-UX3 D-3). It is drawn once, by the root layout, under the screens and in the
// normal layout (never over a screen). footerLayout decides whether it shows and its spacing.
import { nativeFontFamilies } from '@ohh/shared';
import { useThemeColors } from '@ohh/shared/ui';
import { Text, View } from 'react-native';

export function EnvironmentFooter({ label, paddingTop, paddingBottom }: { label: string; paddingTop: number; paddingBottom: number }) {
  const colors = useThemeColors();
  return (
    <View
      style={{
        paddingTop,
        paddingBottom,
        paddingHorizontal: 16,
        borderTopWidth: 1,
        borderTopColor: colors.line,
        backgroundColor: colors.bg,
        alignItems: 'center',
      }}
    >
      <Text accessibilityRole="text" style={{ fontFamily: nativeFontFamilies.body[400], fontSize: 12, lineHeight: 16, color: colors.muted, textAlign: 'center' }}>
        {label}
      </Text>
    </View>
  );
}
