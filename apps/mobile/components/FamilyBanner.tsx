// Home's family banner, the size of FlockPulse's (DIP-UX1 D-4): the menu button, the emblem (a
// placeholder letter until households have an emblem), then the family's alias with
// "Powered by Steward" under it. One row on the page colour with a hairline under it. A long name
// wraps rather than being cut off, since no text in the app is cut (S1.4 AC4).
import { nativeFontFamilies, sizes } from '@ohh/shared';
import { MenuButton, useThemeColors } from '@ohh/shared/ui';
import { Text as RNText, View } from 'react-native';
import type { BannerContent } from '../lib/banner';

export function FamilyBanner({ content, onMenu }: { content: BannerContent; onMenu: () => void }) {
  const colors = useThemeColors();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingHorizontal: 16,
        paddingTop: 8,
        paddingBottom: 10,
        borderBottomWidth: 1,
        borderBottomColor: colors.line,
        backgroundColor: colors.bg,
      }}
    >
      <MenuButton onPress={onMenu} />
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{
          width: 48,
          height: 48,
          borderRadius: 10,
          backgroundColor: colors.dark,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <RNText style={{ fontFamily: nativeFontFamilies.display[600], fontSize: 24, color: colors.onDark }}>
          {content.emblemLetter}
        </RNText>
      </View>
      <View style={{ flex: 1, minHeight: sizes.minTouch, justifyContent: 'center' }}>
        <RNText
          accessibilityRole="header"
          style={{ fontFamily: nativeFontFamilies.body[600], fontSize: 19, lineHeight: 24, color: colors.ink }}
        >
          {content.title}
        </RNText>
        {content.poweredBy ? (
          <RNText style={{ fontFamily: nativeFontFamilies.body[400], fontSize: 12, lineHeight: 16, color: colors.muted, marginTop: 1 }}>
            Powered by Steward
          </RNText>
        ) : null}
      </View>
    </View>
  );
}
