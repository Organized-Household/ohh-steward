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

  // DIP-S6.1 D-7: Home and Menu draw their own top rows (mockups); Settings and Add spending get
  // a plain title instead of the file name. Other screens keep their headers for now.
  // The Menu is a side panel over the screen behind it; menu.tsx draws its own slide and dimming.
  return (
    <ThemeProvider pair={DEFAULT_COLOR_PAIR}>
      <AuthProvider>
        <Stack>
          <Stack.Screen name="home" options={{ headerShown: false }} />
          <Stack.Screen
            name="menu"
            options={{
              headerShown: false,
              presentation: 'transparentModal',
              animation: 'none',
              contentStyle: { backgroundColor: 'transparent' },
            }}
          />
          <Stack.Screen name="settings" options={{ title: 'Settings' }} />
          <Stack.Screen name="add-spending" options={{ title: 'Add spending' }} />
        </Stack>
      </AuthProvider>
    </ThemeProvider>
  );
}
