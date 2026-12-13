import { Redirect, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AddSpendingButton } from '../../components/AddSpendingButton';
import { NoticeCards } from '../../components/NoticeCards';
import { ShellPage } from '../../components/ShellPage';
import { useShell } from '../../components/ShellProvider';
import { BudgetHome } from '../../components/BudgetHome';
import type { Budget } from '../../lib/accounts';
import { budgetLabel } from '../../lib/home';
import { badgeCount, loadNotices, markNoticeRead, withoutNotice, type LoadedNotices, type NoticesClient } from '../../lib/notices';
import { useAuth } from '../../lib/session';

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
// DIP-UX7: the banner and its two reads moved to the app shell, which every signed-in page now uses;
// My budget is the one page with no Back. DIP-UX8: the shell is drawn once by app/(app)/_layout.tsx and
// the page gives it its title through ShellPage.
// DIP-S5.6 D-1 to D-4: unread notices are read each time Home comes into view and when the app comes
// back to the front; the count goes on the menu button and the cards at the top of the page body.
// Since UX8 the menu button belongs to the shell and shows on every page, so Home hands the shell the
// count it read (setBadge); the shell keeps showing it on other pages until Home reads it again.
const HOME_TITLE = 'Home';

export default function Home() {
  const { config, client, state } = useAuth();
  const insets = useSafeAreaInsets();
  const [shown, setShown] = useState<Budget | null>(null);
  const [notices, setNotices] = useState<LoadedNotices | null>(null);
  const { setBadge } = useShell();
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

  useFocusEffect(
    useCallback(() => {
      if (!noticesClient || !signedIn) return;
      let active = true;
      void loadNotices(noticesClient).then((result) => {
        if (active) setNotices(result);
      });
      return () => {
        active = false;
      };
    }, [noticesClient, signedIn]),
  );

  // The count on the shell's menu button (DIP-S5.6 D-3).
  useEffect(() => {
    if (notices !== null) setBadge(badgeCount({ notices: notices.notices.length }));
  }, [notices, setBadge]);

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

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading') return <ShellPage title={HOME_TITLE} state="loading" />;
  return (
    <ShellPage
      title={shown ? budgetLabel(shown) : HOME_TITLE}
      after={<AddSpendingButton budgetId={shown?.id ?? null} bottom={insets.bottom} />}
    >
      <NoticeCards loaded={notices} onGotIt={gotIt} />
      <BudgetHome supabase={client} onShown={setShown} />
    </ShellPage>
  );
}
