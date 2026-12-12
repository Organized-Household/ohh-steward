import { isHiddenChildEmail } from '@ohh/shared';
import { Button, HeaderBlock, Screen, Text } from '@ohh/shared/ui';
import { Link, Redirect } from 'expo-router';
import { EnvironmentLabel } from '../components/EnvironmentLabel';
import { APP_NAME } from '../lib/app-name';
import { useAuth } from '../lib/session';

// Placeholder Home (DIP-S3.1 D-7, DIP-S3.2 D-9, DIP-S3.3 D-6): later stories fill it. A child's hidden
// address is never shown.
export default function Home() {
  const { config, client, state } = useAuth();
  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading') return <Screen state="loading" />;
  const email = state.session.user.email;
  return (
    <Screen>
      <EnvironmentLabel label={config.label} />
      <HeaderBlock>
        <Text variant="hero" tone="onDark" level={1}>
          {APP_NAME}
        </Text>
      </HeaderBlock>
      <Text>{email && !isHiddenChildEmail(email) ? `Signed in as ${email}` : "You're signed in."}</Text>
      <Link href="/settings">
        <Text>Settings</Text>
      </Link>
      <Button label="Sign out" variant="secondary" onPress={() => void client.auth.signOut({ scope: 'local' })} />
    </Screen>
  );
}
