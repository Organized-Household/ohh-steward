import { isHiddenChildEmail } from '@ohh/shared';
import { HeaderBlock, MenuButton, Screen, Text, useThemeColors } from '@ohh/shared/ui';
import { Redirect, useRouter } from 'expo-router';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AddSpendingButton } from '../components/AddSpendingButton';
import { EnvironmentLabel } from '../components/EnvironmentLabel';
import { APP_NAME } from '../lib/app-name';
import { useAuth } from '../lib/session';

// Placeholder Home (DIP-S3.1 D-7, DIP-S3.2 D-9, DIP-S3.3 D-6, DIP-S6.1 D-8): later stories fill it.
// The menu button opens the Menu, where Settings and Sign out now live; "+" opens Add spending.
// A child's hidden address is never shown.
export default function Home() {
  const { config, client, state } = useAuth();
  const colors = useThemeColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading') return <Screen state="loading" />;
  const email = state.session.user.email;
  return (
    <View style={{ flex: 1, paddingTop: insets.top, backgroundColor: colors.bg }}>
      <Screen>
        <EnvironmentLabel label={config.label} />
        <HeaderBlock>
          <MenuButton onPress={() => router.push('/menu')} />
          <Text variant="hero" tone="onDark" level={1}>
            {APP_NAME}
          </Text>
        </HeaderBlock>
        <Text>{email && !isHiddenChildEmail(email) ? `Signed in as ${email}` : "You're signed in."}</Text>
      </Screen>
      {/* S6.2 passes the budget being looked at. */}
      <AddSpendingButton bottom={insets.bottom} />
    </View>
  );
}
