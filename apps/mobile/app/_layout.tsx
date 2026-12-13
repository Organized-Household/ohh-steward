import { Fraunces_500Medium, Fraunces_600SemiBold } from '@expo-google-fonts/fraunces';
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold } from '@expo-google-fonts/inter';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { DEFAULT_COLOR_PAIR } from '@ohh/shared';
import { ThemeProvider } from '@ohh/shared/ui';
import { AuthProvider } from '../lib/session';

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
      </AuthProvider>
    </ThemeProvider>
  );
}
