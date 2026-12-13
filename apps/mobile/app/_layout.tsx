import { Fraunces_500Medium, Fraunces_600SemiBold } from '@expo-google-fonts/fraunces';
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold } from '@expo-google-fonts/inter';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { DEFAULT_COLOR_PAIR } from '@ohh/shared';
import { ThemeProvider, useThemeColors } from '@ohh/shared/ui';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { EnvironmentFooter } from '../components/EnvironmentFooter';
import { DeviceInsetsContext } from '../lib/device-insets';
import { footerLayout } from '../lib/footer';
import { AuthProvider, useAuth } from '../lib/session';

// DIP-UX3 D-3: the screens fill the space above the environment footer, and the footer sits under
// them in the normal layout, so no screen content can be behind it. While the footer shows it takes
// the home-bar space, so the screens get a bottom inset of 0 (footerLayout). With no label
// (production) there is no footer and nothing changes.
function WithFooter({ children }: { children: ReactNode }) {
  const { config } = useAuth();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const layout = footerLayout(config.label, insets);
  return (
    <DeviceInsetsContext.Provider value={insets}>
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <SafeAreaInsetsContext.Provider value={layout.screenInsets}>
          <View style={{ flex: 1 }}>{children}</View>
        </SafeAreaInsetsContext.Provider>
        {layout.show ? (
          <EnvironmentFooter label={layout.label} paddingTop={layout.paddingTop} paddingBottom={layout.paddingBottom} />
        ) : null}
      </View>
    </DeviceInsetsContext.Provider>
  );
}

export default function RootLayout() {
  // S1.4: both fonts are bundled with the app. Nothing shows until they load; if loading fails,
  // the phone's own font is used rather than blocking the app.
  const [fontsLoaded, fontError] = useFonts({
    Fraunces_500Medium,
    Fraunces_600SemiBold,
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
  });
  if (!fontsLoaded && !fontError) return null;

  // DIP-UX1 D-1: no screen shows expo-router's header (owner: "the sign-in at the top, that should
  // go away"). Each screen draws its own top: Home its family banner, Menu its panel, the others a
  // Back button and title (D-5). The Menu is a side panel over the screen behind it; menu.tsx draws
  // its own slide and dimming.
  return (
    <ThemeProvider pair={DEFAULT_COLOR_PAIR}>
      <AuthProvider>
        <WithFooter>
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
        </WithFooter>
      </AuthProvider>
    </ThemeProvider>
  );
}
