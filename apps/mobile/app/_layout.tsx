import { Fraunces_500Medium } from '@expo-google-fonts/fraunces/500Medium';
import { Fraunces_600SemiBold } from '@expo-google-fonts/fraunces/600SemiBold';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { useThemeColors } from '@ohh/shared/ui';
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View, type HostInstance } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { BodyFontProvider } from '../components/BodyFontProvider';
import { ColourPairProvider } from '../components/ColourPairProvider';
import { BODY_FONT_FILES } from '../components/font-files';
import { EnvironmentFooter } from '../components/EnvironmentFooter';
import { LockScreen } from '../components/LockScreen';
import { DeviceInsetsContext } from '../lib/device-insets';
import { footerLayout } from '../lib/footer';
import { MenuBoundsContext } from '../lib/menu-bounds';
import { AuthProvider, useAuth } from '../lib/session';

// DIP-UX3 D-3: the screens fill the space above the environment footer, and the footer sits under
// them in the normal layout, so no screen content can be behind it. While the footer shows it takes
// the home-bar space, so the screens get a bottom inset of 0 (footerLayout). With no label
// (production) there is no footer and nothing changes.
// DIP-UX4 D-2: it also keeps the two lines the Menu panel stays between: Home's banner hairline (set
// by FamilyBanner) and the footer's top line (measured here; null with no footer).
function WithFooter({ children }: { children: ReactNode }) {
  const { config } = useAuth();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const layout = footerLayout(config.label, insets);
  const [lineY, setLineY] = useState<number | null>(null);
  const [measuredFooterTop, setFooterTop] = useState<number | null>(null);
  const footerRef = useRef<HostInstance>(null);
  const measureFooter = useCallback(() => {
    footerRef.current?.measureInWindow((_x, y) => setFooterTop(Number.isFinite(y) ? y : null));
  }, []);
  const footerTop = layout.show ? measuredFooterTop : null;
  const bounds = useMemo(() => ({ lineY, footerTop, setLineY }), [lineY, footerTop]);
  return (
    <DeviceInsetsContext.Provider value={insets}>
      <MenuBoundsContext.Provider value={bounds}>
        <View style={{ flex: 1, backgroundColor: colors.bg }}>
          <SafeAreaInsetsContext.Provider value={layout.screenInsets}>
            <View style={{ flex: 1 }}>{children}</View>
          </SafeAreaInsetsContext.Provider>
          {layout.show ? (
            <View ref={footerRef} collapsable={false} onLayout={measureFooter}>
              <EnvironmentFooter label={layout.label} paddingTop={layout.paddingTop} paddingBottom={layout.paddingBottom} />
            </View>
          ) : null}
        </View>
      </MenuBoundsContext.Provider>
    </DeviceInsetsContext.Provider>
  );
}

// DIP-S11.10 D-3, D-4, build notes 3 and 4: while locked, the screens stay mounted but aren't drawn
// (nor read by a screen reader), and the lock screen shows instead. Each unlock starts the screens
// again (a new key), so nothing read before the lock shows before fresh reads. With Face ID on, the
// screens are covered while the app is away from the front, for the phone's app-switcher picture.
function LockGate({ children }: { children: ReactNode }) {
  const { state, covered, generation } = useAuth();
  const colors = useThemeColors();
  const locked = state.status === 'locked';
  return (
    <View style={{ flex: 1 }}>
      <View
        key={generation}
        style={{ flex: 1, display: locked ? 'none' : 'flex' }}
        accessibilityElementsHidden={locked}
        importantForAccessibility={locked ? 'no-hide-descendants' : 'auto'}
      >
        {children}
      </View>
      {state.status === 'locked' ? <LockScreen kind={state.kind} afterSignOut={state.afterSignOut === true} /> : null}
      {covered ? <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }]} /> : null}
    </View>
  );
}

export default function RootLayout() {
  // S1.4: both fonts are bundled with the app. Nothing shows until they load; if loading fails,
  // the phone's own font is used rather than blocking the app.
  // DIP-S1.7 D-4, D-9: Inter always loads (the fallback); the person's own font loads in
  // BodyFontProvider. Each weight comes from the package's per-weight entry, so the update carries
  // only the weights the app uses, not every weight and italic.
  const [fontsLoaded, fontError] = useFonts({
    Fraunces_500Medium,
    Fraunces_600SemiBold,
    ...BODY_FONT_FILES.inter,
  });
  if (!fontsLoaded && !fontError) return null;

  // DIP-UX1 D-1: no screen shows expo-router's header (owner: "the sign-in at the top, that should
  // go away"). Each screen draws its own top: Home its family banner, Menu its panel, the others a
  // Back button and title (D-5). The Menu is a side panel over the screen behind it; menu.tsx draws
  // its own slide and dimming.
  // DIP-UX8 D-1: the signed-in pages live in app/(app)/, whose layout draws the banner once over their
  // own navigator; this root navigator holds that shell, the pages before sign-in, and the Menu, which
  // opens over the shell without moving it.
  // DIP-S1.6 D-4: the colour pair follows the household. ColourPairProvider needs the signed-in
  // client, so it sits inside AuthProvider, and it holds the theme for the footer and every screen.
  // DIP-S1.7 D-3: the body font follows the signed-in person, from the same place, so the footer,
  // banner, menu and every page redraw together.
  return (
    <AuthProvider>
      <ColourPairProvider>
        <BodyFontProvider>
        <WithFooter>
          <LockGate>
          <Stack screenOptions={{ headerShown: false }}>
            <Stack.Screen
              name="menu"
              options={{
                presentation: 'transparentModal',
                animation: 'none',
                contentStyle: { backgroundColor: 'transparent' },
              }}
            />
          </Stack>
          </LockGate>
        </WithFooter>
        </BodyFontProvider>
      </ColourPairProvider>
    </AuthProvider>
  );
}
