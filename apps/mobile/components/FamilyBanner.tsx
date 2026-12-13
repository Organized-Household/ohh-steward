// Home's family banner, the size of FlockPulse's (DIP-UX1 D-4). Row 1: the emblem, then the family's
// alias with "Powered by Steward" under it, then the signed-in person's initials circle at the right
// (DIP-UX4 D-4), with a hairline under the row. Row 2, below the hairline: one slim row with the menu
// button at the left and the screen's title beside it (owner, Dec 13: "option 3, below, with a title";
// DIP-UX4 D-1). The emblem is the OHh Steward logo until households have an emblem (DIP-UX3 D-4). A long
// name wraps rather than being cut off, since no text in the app is cut (S1.4 AC4).
// The bottom of the hairline is measured in window coordinates for the Menu panel, which opens just
// below it (DIP-UX4 D-2); it is measured again whenever row 1 changes height.
// DIP-UX6 (owner, Dec 13): row 2 is slim (29 tall at least, 65% of the old 44), floats over the page
// with a page-coloured fill at 80% opacity so the page shows through, keeps the menu button at the left
// and puts the title at the right. The page is passed in as a function of row 2's height, which it gets
// as extra top space, so nothing starts hidden under the row.
// DIP-UX7 (owner, Dec 13): every signed-in page uses this banner through AppShell. Pages other than My
// budget pass onBack, and row 2 shows a Back arrow right after the menu button, the same size and touch
// area as the compact menu button.
import { nativeFontFamilies, sizes } from '@ohh/shared';
import { MENU_COMPACT_HIT_SLOP, MenuButton, TITLE_ROW_FILL_OPACITY, TITLE_ROW_MIN_HEIGHT, useThemeColors } from '@ohh/shared/ui';
import { ChevronLeft } from 'lucide-react-native';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Image, Pressable, Text as RNText, View, type HostInstance } from 'react-native';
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
  onBack,
  children,
}: {
  content: BannerContent;
  me: Me | null;
  title: string;
  onMenu: () => void;
  /** Shows the Back arrow after the menu button (every page but My budget). */
  onBack?: () => void;
  /** The page, given row 2's height as the space to leave above its content. */
  children: (topInset: number) => ReactNode;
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
  // DIP-UX7: every page has this banner now, so the line is measured again each time a page comes
  // into view; going back from a page must not leave the Menu without the line of the page below.
  useFocusEffect(
    useCallback(() => {
      measureLine();
    }, [measureLine]),
  );
  const [rowHeight, setRowHeight] = useState<number>(TITLE_ROW_MIN_HEIGHT);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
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
      <View style={{ flex: 1 }}>
        {children(rowHeight)}
        <View
          onLayout={(event) => {
            const next = Math.ceil(event.nativeEvent.layout.height);
            if (Number.isFinite(next) && next > 0) setRowHeight(next);
          }}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            minHeight: TITLE_ROW_MIN_HEIGHT,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingHorizontal: 16,
          }}
        >
          <View
            pointerEvents="none"
            style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: colors.bg, opacity: TITLE_ROW_FILL_OPACITY }}
          />
          <MenuButton compact onPress={onMenu} />
          {onBack ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back"
              onPress={onBack}
              hitSlop={MENU_COMPACT_HIT_SLOP}
              style={{ minWidth: sizes.minTouch, minHeight: TITLE_ROW_MIN_HEIGHT, alignSelf: 'center', alignItems: 'center', justifyContent: 'center' }}
            >
              <ChevronLeft size={24} color={colors.ink} />
            </Pressable>
          ) : null}
          <View style={{ flex: 1 }}>
            <RNText
              accessibilityRole="header"
              style={{ fontFamily: nativeFontFamilies.body[600], fontSize: 17, lineHeight: 24, color: colors.ink, textAlign: 'right' }}
            >
              {title}
            </RNText>
          </View>
        </View>
      </View>
    </View>
  );
}
