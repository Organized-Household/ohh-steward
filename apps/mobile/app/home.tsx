import { isHiddenChildEmail } from '@ohh/shared';
import { Screen, Text, useThemeColors } from '@ohh/shared/ui';
import { Redirect, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AddSpendingButton } from '../components/AddSpendingButton';
import { EnvironmentLabel } from '../components/EnvironmentLabel';
import { FamilyBanner } from '../components/FamilyBanner';
import { bannerContent } from '../lib/banner';
import { loadHouseholdAlias, type AliasResult } from '../lib/household';
import { useAuth } from '../lib/session';

// Placeholder Home (DIP-S3.1 D-7, DIP-S3.2 D-9, DIP-S3.3 D-6, DIP-S6.1 D-8): later stories fill it.
// DIP-UX1 D-4: the family banner (menu button, emblem, the household's name, "Powered by Steward")
// replaces the big app-name block. DIP-UX2 D-5: the banner shows the family nickname when set, else
// the household name, and is read again each time Home comes into view, so a nickname saved in
// Settings shows straight away. While the first read loads the line stays empty. The menu button opens the Menu; "+" opens Add spending. A child's hidden address is
// never shown.
export default function Home() {
  const { config, client, state } = useAuth();
  const colors = useThemeColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [alias, setAlias] = useState<AliasResult | null>(null);
  const signedIn = state.status === 'signed-in';

  useFocusEffect(
    useCallback(() => {
      if (!client || !signedIn) return;
      let active = true;
      void loadHouseholdAlias(client).then((result) => {
        if (active) setAlias(result);
      });
      return () => {
        active = false;
      };
    }, [client, signedIn]),
  );

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading') return <Screen state="loading" />;
  const email = state.session.user.email;
  return (
    <View style={{ flex: 1, paddingTop: insets.top, backgroundColor: colors.bg }}>
      <FamilyBanner content={bannerContent(alias)} onMenu={() => router.push('/menu')} />
      <Screen>
        <EnvironmentLabel label={config.label} />
        <Text>{email && !isHiddenChildEmail(email) ? `Signed in as ${email}` : "You're signed in."}</Text>
      </Screen>
      {/* S6.2 passes the budget being looked at. */}
      <AddSpendingButton bottom={insets.bottom} />
    </View>
  );
}
