// Home's family banner, the size of FlockPulse's (DIP-UX1 D-4). Row 1: the emblem, then the family's
// alias with "Powered by Steward" under it, with a hairline under the row. Row 2, below the hairline:
// the menu button at the left (owner, Dec 13: "placed below the line"; DIP-UX3 D-2). The emblem is the
// OHh Steward logo until households have an emblem (DIP-UX3 D-4). A long name wraps rather than
// being cut off, since no text in the app is cut (S1.4 AC4).
import { nativeFontFamilies, sizes } from '@ohh/shared';
import { MenuButton, useThemeColors } from '@ohh/shared/ui';
import { Image, Text as RNText, View } from 'react-native';
// The slot for the owner's logo; replacing this file is all it takes (ships by EAS Update).
import STEWARD_LOGO from '../assets/steward-logo.png';
import type { BannerContent } from '../lib/banner';

export function FamilyBanner({ content, onMenu }: { content: BannerContent; onMenu: () => void }) {
  const colors = useThemeColors();
  return (
    <View style={{ backgroundColor: colors.bg }}>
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
        }}
      >
        <Image
          source={STEWARD_LOGO}
          resizeMode="contain"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{ width: 48, height: 48, borderRadius: 10 }}
        />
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
      <View style={{ paddingHorizontal: 16, paddingVertical: 4 }}>
        <MenuButton onPress={onMenu} />
      </View>
    </View>
  );
}
