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

  return (
    <ThemeProvider pair={DEFAULT_COLOR_PAIR}>
      <AuthProvider>
        <Stack />
      </AuthProvider>
    </ThemeProvider>
  );
}
