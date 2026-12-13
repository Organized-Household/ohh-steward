// Home's circle with the signed-in person's initials (DIP-UX4 D-4, owner Dec 13). Colours match the
// Menu's circle: gold with dark text for adults, light green with dark text for children. Screen
// readers hear "Signed in as <name>"; it is not a button. With no person yet (loading, error, no
// household) the same 40x40 space stays empty, so the family name doesn't rewrap when it appears.
import { nativeFontFamilies } from '@ohh/shared';
import { useThemeColors } from '@ohh/shared/ui';
import { Text, View } from 'react-native';
import { initialsOf, type Me } from '../lib/me';

export const AVATAR_SIZE = 40;

export function InitialsAvatar({ me }: { me: Me | null }) {
  const colors = useThemeColors();
  if (!me) return <View style={{ width: AVATAR_SIZE, height: AVATAR_SIZE }} />;
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={`Signed in as ${me.displayName}`}
      style={{
        // Grows with large text (text scaling stays on, S1.4 AC4) and stays round.
        minWidth: AVATAR_SIZE,
        minHeight: AVATAR_SIZE,
        paddingHorizontal: 4,
        borderRadius: 999,
        backgroundColor: me.role === 'child' ? colors.tint : colors.accent,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text
        style={{ fontFamily: nativeFontFamilies.body[600], fontSize: 15, lineHeight: 20, color: colors.dark }}
      >
        {initialsOf(me.displayName)}
      </Text>
    </View>
  );
}
