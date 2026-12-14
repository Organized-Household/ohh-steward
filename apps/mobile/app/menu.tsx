import { space } from '@ohh/shared';
import { Banner, Button, useFontFamilies, useThemeColors } from '@ohh/shared/ui';
import { Redirect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions, type HostInstance } from 'react-native';
import { CloseButton } from '../components/CloseButton';
import { MenuRow } from '../components/MenuRow';
import { useDeviceInsets } from '../lib/device-insets';
import { loadHouseholdNames, type HouseholdPlan, type HouseholdTableClient } from '../lib/household';
import { loadMe, type MeResult } from '../lib/me';
import { MENU_BACKDROP_OPACITY, MENU_SLIDE_MS, MENU_TEXT, initialOf, menuBand, menuFor, menuPanelWidth, roleLine } from '../lib/menu';
import { useMenuBounds } from '../lib/menu-bounds';
import { useAuth } from '../lib/session';
import { openFromMenu, type ShellRouter } from '../lib/shell';

// Menu (S6.1 AC1, AC3; DIP-S6.1 D-2 to D-4; EverMenu mockup). Rows come from menuFor, which
// gives no rows unless the person's own row was read and checked (fail closed). The database
// rules still decide what each person may see and do behind every screen.
// The Menu is a panel 75% of the screen wide that slides in from the left over the screen
// behind, which stays partly visible and dimmed; tapping the dimmed part closes the Menu.
// DIP-UX4 D-2, D-3 (owner, Dec 13): vertically the panel stays between the hairline under "Powered by
// Steward" and the footer's top line (the bottom safe-area edge with no footer), so the banner and the
// footer stay visible and undimmed. Only that band is dimmed; a tap anywhere outside the panel closes
// the Menu. The panel slides in once the Menu screen has measured where it sits in the window.
export default function Menu() {
  const { config, client, state } = useAuth();
  const colors = useThemeColors();
  const fonts = useFontFamilies();
  const router = useRouter();
  // The Menu screen can cover the whole window, footer included, so the band uses the phone's real insets.
  const insets = useDeviceInsets();
  const { lineY, footerTop } = useMenuBounds();
  const rootRef = useRef<HostInstance>(null);
  const [root, setRoot] = useState<{ top: number; height: number } | null>(null);
  const measureRoot = useCallback(() => {
    rootRef.current?.measureInWindow((_x, y, _width, height) => setRoot({ top: y, height }));
  }, []);
  const [result, setResult] = useState<MeResult | null>(null);
  // DIP-STEW-143 D-1: the plan, read with the household row; null (not read or unknown) shows the Family menu.
  const [plan, setPlan] = useState<HouseholdPlan | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const { width } = useWindowDimensions();
  const panelWidth = menuPanelWidth(width);
  const progress = useRef(new Animated.Value(0)).current;
  const closing = useRef(false);

  const measured = root !== null;
  useEffect(() => {
    if (!measured) return;
    Animated.timing(progress, { toValue: 1, duration: MENU_SLIDE_MS, useNativeDriver: true }).start();
  }, [progress, measured]);

  useEffect(() => {
    if (!client || state.status !== 'signed-in') return;
    let active = true;
    setResult(null);
    void Promise.all([loadMe(client), loadHouseholdNames(client as unknown as HouseholdTableClient)]).then(([next, names]) => {
      if (!active) return;
      setPlan(names?.plan ?? null);
      setResult(next);
    });
    return () => {
      active = false;
    };
  }, [client, state.status, attempt]);

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  // DIP-S3.6 build note 5: nothing past sign-in opens until the two-step code is entered.
  if (state.status === 'needs-code') return <Redirect href="/two-step" />;

  const me = result?.status === 'ok' ? result.me : null;
  const groups = menuFor(me, plan);
  // DIP-UX7 D-5, DIP-UX8 D-4: a row closes the Menu and opens its page inside the shell behind it.
  const open = (href: string) => openFromMenu(router as unknown as ShellRouter, href);
  // Slides the panel out, then leaves the Menu. A second tap while it slides does nothing.
  const close = () => {
    if (closing.current) return;
    closing.current = true;
    Animated.timing(progress, { toValue: 0, duration: MENU_SLIDE_MS, useNativeDriver: true }).start(() =>
      router.canGoBack() ? router.back() : router.replace('/home'),
    );
  };
  async function signOut() {
    if (signingOut || !client) return;
    setSigningOut(true);
    await client.auth.signOut({ scope: 'local' });
  }

  const body = (weight: 400 | 500 | 600, size: number, lineHeight: number, color: string) => ({
    fontFamily: fonts.body[weight],
    fontSize: size,
    lineHeight,
    color,
  });

  const band = menuBand({
    rootTop: root?.top ?? 0,
    rootHeight: root?.height ?? 0,
    lineY,
    footerTop,
    insets,
  });

  return (
    <View ref={rootRef} collapsable={false} onLayout={measureRoot} style={{ flex: 1 }}>
      <Animated.View
        pointerEvents="none"
        style={[
          {
            position: 'absolute',
            top: band.top,
            height: band.bottom - band.top,
            left: 0,
            right: 0,
            backgroundColor: colors.ink,
            opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [0, MENU_BACKDROP_OPACITY] }),
          },
        ]}
      />
      <Pressable accessibilityRole="button" accessibilityLabel={MENU_TEXT.close} onPress={close} style={StyleSheet.absoluteFill} />
      <Animated.View
        accessibilityViewIsModal
        style={{
          position: 'absolute',
          top: band.top,
          height: band.bottom - band.top,
          left: 0,
          opacity: measured ? 1 : 0,
          width: panelWidth,
          backgroundColor: colors.dark,
          transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [-panelWidth, 0] }) }],
        }}
      >
        <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: 14,
          paddingBottom: space.xl,
          paddingHorizontal: space.page,
        }}
      >
        {/* DIP-UX5 (owner, Dec 13): no "Steward" title; the person shares the top row with the close button. */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: me ? space.l : 0 }}>
          {me ? (
            <>
              <View
                importantForAccessibility="no-hide-descendants"
                accessibilityElementsHidden
                style={{
                  width: 52,
                  height: 52,
                  borderRadius: 26,
                  backgroundColor: me.role === 'child' ? colors.tint : colors.accent,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={body(600, 19, 24, colors.dark)}>{initialOf(me.displayName)}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text
                  accessibilityRole="header"
                  style={{
                    fontFamily: fonts.display[500],
                    fontSize: 22,
                    lineHeight: 28,
                    color: colors.onDark,
                  }}
                >
                  {me.displayName}
                </Text>
                <Text style={body(400, 14, 20, colors.soft)}>{roleLine(me)}</Text>
              </View>
            </>
          ) : (
            <View style={{ flex: 1 }} />
          )}
          <CloseButton label={MENU_TEXT.close} onPress={close} />
        </View>

        {state.status === 'loading' || result === null ? (
          <ActivityIndicator accessibilityLabel="Loading" color={colors.onDark} style={{ marginTop: space.xl }} />
        ) : null}

        {result?.status === 'none' ? (
          <Text style={{ ...body(400, 16, 24, colors.soft), marginTop: space.xl }}>{MENU_TEXT.noHousehold}</Text>
        ) : null}

        {result?.status === 'error' ? (
          <View style={{ marginTop: space.xl, gap: space.m }}>
            <Banner title={MENU_TEXT.loadFailed} tone="error" />
            <Button label={MENU_TEXT.tryAgain} variant="accent" onPress={() => setAttempt((n) => n + 1)} />
          </View>
        ) : null}

        <View accessibilityRole="menu" style={{ marginTop: space.xs }}>
          {groups.map((group, index) => (
            <View key={group.title}>
              <Text
                accessibilityRole="header"
                style={{
                  ...body(600, 12, 16, colors.accent),
                  letterSpacing: 1.7,
                  marginTop: index === 0 ? space.xs : 18,
                  marginBottom: 2,
                }}
              >
                {group.title.toUpperCase()}
              </Text>
              {group.rows.map((row) => {
                const href = row.href;
                return (
                  <MenuRow
                    key={row.label}
                    label={row.label}
                    comingSoon={MENU_TEXT.comingSoon}
                    onPress={href ? () => open(href) : undefined}
                  />
                );
              })}
            </View>
          ))}
        </View>

        <View style={{ flexGrow: 1, minHeight: space.xl }} />

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.l }}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ busy: signingOut }}
            disabled={signingOut}
            onPress={() => void signOut()}
            style={{ minHeight: 44, justifyContent: 'center' }}
          >
            <Text style={body(400, 15, 22, colors.soft)}>{MENU_TEXT.signOut}</Text>
          </Pressable>
          <Text importantForAccessibility="no" accessibilityElementsHidden style={body(400, 15, 22, colors.soft)}>
            ·
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => open('/settings')}
            style={{ minHeight: 44, justifyContent: 'center' }}
          >
            <Text style={body(400, 15, 22, colors.soft)}>{MENU_TEXT.settings}</Text>
          </Pressable>
        </View>
        </ScrollView>
      </Animated.View>
    </View>
  );
}
