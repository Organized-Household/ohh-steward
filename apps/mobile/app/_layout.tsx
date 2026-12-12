import { Stack } from 'expo-router';
import { AuthProvider } from '../lib/session';

export default function RootLayout() {
  return (
    <AuthProvider>
      <Stack />
    </AuthProvider>
  );
}
