import { Screen, useThemeColors } from '@ohh/shared/ui';
import { Redirect, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AddSpendingButton } from '../components/AddSpendingButton';
import { BudgetHome } from '../components/BudgetHome';
import type { Budget } from '../lib/accounts';
import { FamilyBanner } from '../components/FamilyBanner';
import { bannerContent } from '../lib/banner';
import { budgetLabel } from '../lib/home';
import { loadHouseholdAlias, type AliasResult } from '../lib/household';
import { loadMe, type Me } from '../lib/me';
import { useAuth } from '../lib/session';

// Placeholder Home (DIP-S3.1 D-7, DIP-S3.2 D-9, DIP-S3.3 D-6, DIP-S6.1 D-8): later stories fill it.
// DIP-UX1 D-4: the family banner (menu button, emblem, the household's name, "Powered by Steward")
// replaces the big app-name block. DIP-UX2 D-5: the banner shows the family nickname when set, else
// the household name, and is read again each time Home comes into view, so a nickname saved in
// Settings shows straight away. While the first read loads the line stays empty. The menu button opens the Menu; "+" opens Add spending.
// DIP-UX4: the signed-in line with the email is gone (owner, Dec 13); the banner shows the person's initials circle
// instead, read with my_person each time Home comes into view, and the slim row under the hairline
// shows the screen's title. DIP-S6.5 D-3, D-4, DIP-S6.2 D-2: the body is the picked budget (first setup,
// or left to spend and its categories); the title row shows that budget's name ("My budget" for the
// person's own) in place of "Home", and "+" opens Add spending for it.
const HOME_TITLE = 'Home';

export default function Home() {
  const { config, client, state } = useAuth();
  const colors = useThemeColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [alias, setAlias] = useState<AliasResult | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [shown, setShown] = useState<Budget | null>(null);
  const signedIn = state.status === 'signed-in';

  useFocusEffect(
    useCallback(() => {
      if (!client || !signedIn) return;
      let active = true;
      void loadHouseholdAlias(client).then((result) => {
        if (active) setAlias(result);
      });
      void loadMe(client).then((result) => {
        if (active) setMe(result.status === 'ok' ? result.me : null);
      });
      return () => {
        active = false;
      };
    }, [client, signedIn]),
  );

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading') return <Screen state="loading" />;
  return (
    <View style={{ flex: 1, paddingTop: insets.top, backgroundColor: colors.bg }}>
      <FamilyBanner content={bannerContent(alias)} me={me} title={shown ? budgetLabel(shown) : HOME_TITLE} onMenu={() => router.push('/menu')}>
        {(topInset) => (
          <Screen contentTopInset={topInset}>
            <BudgetHome supabase={client} onShown={setShown} />
          </Screen>
        )}
      </FamilyBanner>
      <AddSpendingButton budgetId={shown?.id ?? null} bottom={insets.bottom} />
    </View>
  );
}
