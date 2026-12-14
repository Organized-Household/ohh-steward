// Home's circle with the signed-in person's initials (DIP-UX4 D-4, owner Dec 13). Colours match the
// Menu's circle: gold with dark text for adults, light green with dark text for children. Screen
// readers hear "Signed in as <name>". With no person yet (loading, error, no household) the same 40x40
// space stays empty, so the family name doesn't rewrap when it appears.
// DIP-STEW-145 D-1: given onPress, the circle is a button that opens the profile card, with the same
// size and a 44 point touch area; screen readers hear "Profile, signed in as <name>".
import { useFontFamilies, useThemeColors } from '@ohh/shared/ui';
import { Pressable, Text, View } from 'react-native';
import { initialsOf, type Me } from '../lib/me';
import { profileButtonLabel } from '../lib/profile-card';

export const AVATAR_SIZE = 40;

/** Extra touch area around the 40 point circle, so it reaches 44 (D-1). */
const AVATAR_HIT_SLOP = 2;

export function InitialsAvatar({ me, onPress }: { me: Me | null; onPress?: () => void }) {
  const colors = useThemeColors();
  const fonts = useFontFamilies();
  if (!me) return <View style={{ width: AVATAR_SIZE, height: AVATAR_SIZE }} />;
  const circle = (
    <View
      accessible={!onPress}
      accessibilityRole={onPress ? undefined : 'text'}
      accessibilityLabel={onPress ? undefined : `Signed in as ${me.displayName}`}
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
        style={{ fontFamily: fonts.body[600], fontSize: 15, lineHeight: 20, color: colors.dark }}
      >
        {initialsOf(me.displayName)}
      </Text>
    </View>
  );
  if (!onPress) return circle;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={profileButtonLabel(me.displayName)}
      onPress={onPress}
      hitSlop={AVATAR_HIT_SLOP}
    >
      {circle}
    </Pressable>
  );
}
