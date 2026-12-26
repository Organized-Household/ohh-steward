// Home's family banner, the size of FlockPulse's (DIP-UX1 D-4). Row 1: the emblem, then the family's
// alias with "Powered by Steward" under it, then the signed-in person's initials circle at the right
// (DIP-UX4 D-4), with a hairline under the row. Row 2, below the hairline: one slim row with the menu
// button at the left and the screen's title beside it (owner, Dec 13: "option 3, below, with a title";
// DIP-UX4 D-1). The emblem is the Steward icon in the person's colour pair (DIP-STEW-150 D-6) until households have an emblem (DIP-UX3 D-4). A long
// name wraps rather than being cut off, since no text in the app is cut (S1.4 AC4).
// The bottom of the hairline is measured in window coordinates for the Menu panel, which opens just
// below it (DIP-UX4 D-2); it is measured again whenever row 1 changes height.
// DIP-UX6 (owner, Dec 13): row 2 is slim (29 tall at least, 65% of the old 44), floats over the page
// with a page-coloured fill at 80% opacity so the page shows through, keeps the menu button at the left
// and puts the title at the right. The page is passed in as a function of row 2's height, which it gets
// as extra top space, so nothing starts hidden under the row.
// DIP-UX7 (owner, Dec 13): every signed-in page shows this banner. Pages other than My budget pass
// onBack, and row 2 shows a Back arrow right after the menu button, the same size and touch area as the
// compact menu button.
// DIP-UX8 (owner, Dec 13: "I just want to see the page move"): the shell's layout draws it once, with the
// pages' navigator as its child, so it never slides or measures again on a page change. When the page
// changes, row 2's title and Back fade out and the new ones fade in (150 ms in all, B-1 a); the menu
// button stays.
// DIP-STEW-145 D-1, D-2 (owner, Dec 14): tapping the initials circle opens the profile card, with
// Preferences and Sign out (both left the Menu, D-6).
// STEW-148 (owner, Dec 14: "make both smaller, the menu and back bar"): row 2 is 24 tall (from 29) with a
// 15-point title (from 17); the Back bar matches it.
// DIP-STEW-147 (owner, Dec 14): Back left row 2 for a bar at the bottom of the page (BackFooter), with a
// left arrow and the word Back. It floats over the bottom of the page the way row 2 floats over the top,
// fades with the title when the page changes, hides while the keyboard is up (B-3 a), and its height is
// passed to the page as space to leave under its content (D-3). My budget has no Back and no bar.
import { sizes } from '@ohh/shared';
import { MenuButton, TITLE_ROW_FILL_OPACITY, TITLE_ROW_MIN_HEIGHT, TITLE_ROW_TEXT, useFontFamilies, useThemeColors } from '@ohh/shared/ui';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Image, Text as RNText, View, type HostInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { estimatedFooterHeight, footerInset, showBackFooter } from '../lib/back-footer';
import type { BannerContent } from '../lib/banner';
import type { Me } from '../lib/me';
import { profileKey } from '../lib/profile-card';
import { useMenuBounds } from '../lib/menu-bounds';
import { TITLE_FADE_MS, titleChange } from '../lib/shell';
import { BackFooter, useKeyboardUp } from './BackFooter';
import { BRAND_IMAGES } from './brand-images';
import { useColourPair } from './ColourPairProvider';
import { InitialsAvatar } from './InitialsAvatar';
import { ProfileCard } from './ProfileCard';

export function FamilyBanner({
  content,
  me,
  planLine = null,
  title,
  onMenu,
  onBack,
  count,
  onPreferences,
  onSignOut,
  children,
}: {
  content: BannerContent;
  me: Me | null;
  /** STEW-197: the profile card's plan line (profilePlanLine). */
  planLine?: string | null;
  title: string;
  onMenu: () => void;
  /** Shows the Back bar at the bottom (every page but My budget; DIP-STEW-147). */
  onBack?: () => void;
  /** The badge count on the menu button (DIP-S5.6 D-3). */
  count?: number;
  /** Opens Preferences from the profile card (DIP-STEW-145 D-4). */
  onPreferences: () => void;
  /** Signs out from the profile card (DIP-STEW-145 D-5). */
  onSignOut: () => Promise<void>;
  /** The page, given row 2's height as the space to leave above its content, and the Back bar's below it. */
  children: (topInset: number, bottomInset: number) => ReactNode;
}) {
  const colors = useThemeColors();
  const { pair } = useColourPair();
  const fonts = useFontFamilies();
  const { setLineY } = useMenuBounds();
  const rowRef = useRef<HostInstance>(null);
  const measureLine = useCallback(() => {
    rowRef.current?.measureInWindow((_x, y, _width, height) => {
      const bottom = y + height;
      setLineY(Number.isFinite(bottom) ? bottom : null);
    });
  }, [setLineY]);
  // DIP-UX8 D-4: one banner for all pages, so the line is measured when row 1 lays out (and again only
  // if its height changes), and forgotten when the shell closes (sign-out).
  useEffect(() => () => setLineY(null), [setLineY]);
  const [rowHeight, setRowHeight] = useState<number>(TITLE_ROW_MIN_HEIGHT);
  const row = useTitleFade(title, onBack);
  const insets = useSafeAreaInsets();
  const keyboardUp = useKeyboardUp();
  const [footerHeight, setFooterHeight] = useState<number | null>(null);
  const bottomInset = footerInset(row.hasBack, keyboardUp, footerHeight ?? estimatedFooterHeight(insets.bottom));
  const [profileOpen, setProfileOpen] = useState(false);
  // The card never carries over to another person: it closes whenever who is signed in changes, so a
  // sign-out then a sign-in (or a switch of accounts) can't open the next person's card by itself.
  const who = profileKey(me);
  useEffect(() => {
    setProfileOpen(false);
  }, [who]);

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
          source={BRAND_IMAGES[pair].emblem}
          resizeMode="contain"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{ width: 48, height: 48, borderRadius: 10 }}
        />
        <View style={{ flex: 1, minHeight: sizes.minTouch, justifyContent: 'center' }}>
          <RNText
            accessibilityRole="header"
            style={{ fontFamily: fonts.body[600], fontSize: 19, lineHeight: 24, color: colors.ink }}
          >
            {content.title}
          </RNText>
          {content.poweredBy ? (
            <RNText style={{ fontFamily: fonts.body[400], fontSize: 12, lineHeight: 16, color: colors.muted, marginTop: 1 }}>
              Powered by Steward
            </RNText>
          ) : null}
        </View>
        <InitialsAvatar me={me} onPress={me ? () => setProfileOpen(true) : undefined} />
      </View>
      {me ? (
        <ProfileCard
          me={me}
          planLine={planLine}
          visible={profileOpen}
          onClose={() => setProfileOpen(false)}
          onPreferences={() => {
            setProfileOpen(false);
            onPreferences();
          }}
          onSignOut={async () => {
            // Closed before signing out, so it is never left open for whoever signs in next.
            setProfileOpen(false);
            await onSignOut();
          }}
        />
      ) : null}
      <View style={{ flex: 1 }}>
        {children(rowHeight, bottomInset)}
        {showBackFooter(row.hasBack, keyboardUp) ? (
          <Animated.View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, opacity: row.opacity }}>
            <BackFooter
              onPress={row.back}
              onLayout={(event) => {
                const next = Math.ceil(event.nativeEvent.layout.height);
                if (Number.isFinite(next) && next > 0) setFooterHeight(next);
              }}
            />
          </Animated.View>
        ) : null}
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
          <MenuButton compact onPress={onMenu} count={count} />
          <Animated.View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, opacity: row.opacity }}>
            <View style={{ flex: 1 }}>
              <RNText
                accessibilityRole="header"
                style={{ fontFamily: fonts.body[600], fontSize: TITLE_ROW_TEXT.size, lineHeight: TITLE_ROW_TEXT.lineHeight, color: colors.ink, textAlign: 'right' }}
              >
                {row.title}
              </RNText>
            </View>
          </Animated.View>
        </View>
      </View>
    </View>
  );
}

/**
 * Row 2's title and Back for the page that is showing (DIP-UX8 B-1 a). A change fades the old ones
 * out, swaps them, and fades the new ones in; a change that arrives mid-fade restarts from where the
 * fade is. The very first title (nothing shown yet) appears at once. Back always runs the newest
 * handler, so a press mid-fade goes where the page showing says.
 */
function useTitleFade(title: string, onBack: (() => void) | undefined) {
  const hasBack = onBack !== undefined;
  const [shown, setShown] = useState({ title, hasBack });
  const shownRef = useRef(shown);
  const target = useRef({ title, hasBack });
  const onBackRef = useRef(onBack);
  const opacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    onBackRef.current = onBack;
  }, [onBack]);

  useEffect(() => {
    target.current = { title, hasBack };
    const change = titleChange(shownRef.current, target.current);
    if (change === 'none') return;
    const swap = () => {
      shownRef.current = target.current;
      setShown(target.current);
    };
    opacity.stopAnimation();
    if (change === 'set') {
      swap();
      opacity.setValue(1);
      return;
    }
    Animated.timing(opacity, { toValue: 0, duration: TITLE_FADE_MS / 2, useNativeDriver: true }).start(({ finished }) => {
      if (!finished) return;
      swap();
      Animated.timing(opacity, { toValue: 1, duration: TITLE_FADE_MS / 2, useNativeDriver: true }).start();
    });
  }, [title, hasBack, opacity]);

  const back = useCallback(() => onBackRef.current?.(), []);
  return { title: shown.title, hasBack: shown.hasBack, back, opacity };
}
