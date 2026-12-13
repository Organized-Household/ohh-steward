import { Screen, useThemeColors } from '@ohh/shared/ui';
import { Redirect, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AddSpendingButton } from '../components/AddSpendingButton';
import { BudgetHome } from '../components/BudgetHome';
import type { Budget } from '../lib/accounts';
import { FamilyBanner } from '../components/FamilyBanner';
import { NoticeCards } from '../components/NoticeCards';
import { bannerContent } from '../lib/banner';
import { budgetLabel } from '../lib/home';
import { loadHouseholdAlias, type AliasResult } from '../lib/household';
import { loadMe, type Me } from '../lib/me';
import { badgeCount, loadNotices, markNoticeRead, withoutNotice, type LoadedNotices, type NoticesClient } from '../lib/notices';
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
// DIP-S5.6 D-1 to D-4: unread notices are read each time Home comes into view and when the app comes
// back to the front; the count goes on the menu button and the cards at the top of the page body.
const HOME_TITLE = 'Home';

export default function Home() {
  const { config, client, state } = useAuth();
  const colors = useThemeColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [alias, setAlias] = useState<AliasResult | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [shown, setShown] = useState<Budget | null>(null);
  const [notices, setNotices] = useState<LoadedNotices | null>(null);
  const signedIn = state.status === 'signed-in';
  const noticesClient = client as unknown as NoticesClient | null;

  const readNotices = useCallback(async () => {
    if (!noticesClient || !signedIn) return;
    setNotices(await loadNotices(noticesClient));
  }, [noticesClient, signedIn]);

  // A return from the background counts as opening the app (DIP-S5.6 D-2).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') void readNotices();
    });
    return () => sub.remove();
  }, [readNotices]);

  const gotIt = useCallback(
    async (id: string): Promise<string | null> => {
      if (!noticesClient) return null;
      const result = await markNoticeRead(noticesClient, id);
      if (!result.ok) return result.message;
      setNotices((current) => withoutNotice(current, id));
      void readNotices();
      return null;
    },
    [noticesClient, readNotices],
  );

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
      void loadNotices(client as unknown as NoticesClient).then((result) => {
        if (active) setNotices(result);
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
      <FamilyBanner content={bannerContent(alias)} me={me} title={shown ? budgetLabel(shown) : HOME_TITLE} onMenu={() => router.push('/menu')}
        count={badgeCount({ notices: notices?.notices.length ?? 0 })}
      >
        {(topInset) => (
          <Screen contentTopInset={topInset}>
            <NoticeCards loaded={notices} onGotIt={gotIt} />
            <BudgetHome supabase={client} onShown={setShown} />
          </Screen>
        )}
      </FamilyBanner>
      <AddSpendingButton budgetId={shown?.id ?? null} bottom={insets.bottom} />
    </View>
  );
}
