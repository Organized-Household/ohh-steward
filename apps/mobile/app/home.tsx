import { Redirect } from 'expo-router';
import { Button, Text, View } from 'react-native';
import { EnvironmentLabel } from '../components/EnvironmentLabel';
import { APP_NAME } from '../lib/app-name';
import { useAuth } from '../lib/session';

// Placeholder Home (DIP-S3.1 D-7): later stories fill it; S1.4 styles it.
export default function Home() {
  const { config, client, state } = useAuth();
  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading') return null;
  return (
    <View>
      <EnvironmentLabel label={config.label} />
      <Text accessibilityRole="header">{APP_NAME}</Text>
      <Text>Signed in as {state.session.user.email}</Text>
      <Button title="Sign out" onPress={() => void client.auth.signOut({ scope: 'local' })} />
    </View>
  );
}
