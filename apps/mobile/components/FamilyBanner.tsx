// Home's family banner, the size of FlockPulse's (DIP-UX1 D-4). Row 1: the emblem, then the family's
// alias with "Powered by Steward" under it, then the signed-in person's initials circle at the right
// (DIP-UX4 D-4), with a hairline under the row. Row 2, below the hairline: one slim row with the menu
// button at the left and the screen's title beside it (owner, Dec 13: "option 3, below, with a title";
// DIP-UX4 D-1). The emblem is the OHh Steward logo until households have an emblem (DIP-UX3 D-4). A long
// name wraps rather than being cut off, since no text in the app is cut (S1.4 AC4).
// The bottom of the hairline is measured in window coordinates for the Menu panel, which opens just
// below it (DIP-UX4 D-2); it is measured again whenever row 1 changes height.
import { nativeFontFamilies, sizes } from '@ohh/shared';
import { MenuButton, useThemeColors } from '@ohh/shared/ui';
import { useCallback, useEffect, useRef } from 'react';
import { Image, Text as RNText, View, type HostInstance } from 'react-native';
// The slot for the owner's logo; replacing this file is all it takes (ships by EAS Update).
import STEWARD_LOGO from '../assets/steward-logo.png';
import type { BannerContent } from '../lib/banner';
import type { Me } from '../lib/me';
import { useMenuBounds } from '../lib/menu-bounds';
import { InitialsAvatar } from './InitialsAvatar';

export function FamilyBanner({
  content,
  me,
  title,
  onMenu,
}: {
  content: BannerContent;
  me: Me | null;
  title: string;
  onMenu: () => void;
}) {
  const colors = useThemeColors();
  const { setLineY } = useMenuBounds();
  const rowRef = useRef<HostInstance>(null);
  const measureLine = useCallback(() => {
    rowRef.current?.measureInWindow((_x, y, _width, height) => {
      const bottom = y + height;
      setLineY(Number.isFinite(bottom) ? bottom : null);
    });
  }, [setLineY]);
  useEffect(() => () => setLineY(null), [setLineY]);

  return (
    <View style={{ backgroundColor: colors.bg }}>
      <View
        ref={rowRef}
        collapsable={false}
        onLayout={measureLine}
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
        <InitialsAvatar me={me} />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 16 }}>
        <MenuButton onPress={onMenu} />
        <View style={{ flexShrink: 1 }}>
          <RNText
            accessibilityRole="header"
            style={{ fontFamily: nativeFontFamilies.body[600], fontSize: 17, lineHeight: 24, color: colors.ink }}
          >
            {title}
          </RNText>
        </View>
      </View>
    </View>
  );
}
