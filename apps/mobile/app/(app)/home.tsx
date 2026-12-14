import { Redirect, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AddSpendingButton } from '../../components/AddSpendingButton';
import { NoticeCards } from '../../components/NoticeCards';
import { RequestCard } from '../../components/RequestCard';
import { ShellPage } from '../../components/ShellPage';
import { useShell } from '../../components/ShellProvider';
import { BudgetHome } from '../../components/BudgetHome';
import { ChildHome } from '../../components/ChildHome';
import type { Budget } from '../../lib/accounts';
import { loadRequestSummary, type ApprovalsClient, type RequestSummary } from '../../lib/approvals';
import { CHILD_HOME_TEXT, firstName, homeKindFor } from '../../lib/child-home';
import { budgetLabel } from '../../lib/home';
import { itemsFrom, oneAtATime, runCheck, type NotifyItem } from '../../lib/local-notifications';
import { loadMe, type MeResult } from '../../lib/me';
import { phoneNotifier } from '../../lib/notifier';
import { badgeCount, loadNotices, markNoticeRead, withoutNotice, type LoadedNotices, type NoticesClient } from '../../lib/notices';
import { useAuth } from '../../lib/session';
import { notifyStorage } from '../../lib/supabase';
import { LoadProblem } from '../../components/LoadProblem';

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
// DIP-S7.1 D-1: which Home comes from the signed-in person's role, read here each time Home comes into
// view (homeKindFor), never from the address. A child gets Child home in the same ShellPage; until the
// role is read neither body is drawn, and if it can't be read the page offers Try again.
// DIP-S7.5 D-4: for a parent, the pending requests they can answer are read at the same moments as
// the notices; the badge counts both, and the request card sits under the notice cards. A child's
// or another adult's badge stays notices only.
// DIP-S11.1 D-3: after both reads, a parent who turned notifications on in Settings gets a local
// notification for each new request and visibility notice, and the app icon shows the badge's number.
const HOME_TITLE = 'Home';

const checkNotifications = oneAtATime((userId: string, items: NotifyItem[], badge: number) =>
  runCheck({ storage: notifyStorage(), notifier: phoneNotifier, userId, items, badge }),
);

export default function Home() {
  const { config, client, state } = useAuth();
  const insets = useSafeAreaInsets();
  const [shown, setShown] = useState<Budget | null>(null);
  const [notices, setNotices] = useState<LoadedNotices | null>(null);
  // The role read, kept with the account it was read for, so a role read for someone who signed out
  // never picks the next person's Home.
  const [read, setRead] = useState<{ userId: string; result: MeResult } | null>(null);
  const userId = state.status === 'signed-in' ? state.session.user.id : null;
  const me = read !== null && read.userId === userId ? read.result : null;
  const [childBudget, setChildBudget] = useState<string | null>(null);
  const { setBadge, refresh: refreshShell } = useShell();
  const signedIn = state.status === 'signed-in';
  const noticesClient = client as unknown as NoticesClient | null;
  const requestsClient = client as unknown as ApprovalsClient | null;
  const [requests, setRequests] = useState<{ userId: string; summary: RequestSummary | null } | null>(null);
  const isParent = me?.status === 'ok' && me.me.role === 'parent';
  const summary = isParent && requests !== null && requests.userId === userId ? requests.summary : null;

  const meClient = client as unknown as Parameters<typeof loadMe>[0] | null;
  const readMe = useCallback(async () => {
    if (!meClient || userId === null) return;
    const result = await loadMe(meClient);
    // A failed read again keeps a good role already read for the same account.
    setRead((current) =>
      result.status === 'error' && current !== null && current.userId === userId && current.result.status !== 'error'
        ? current
        : { userId, result },
    );
  }, [meClient, userId]);

  useFocusEffect(
    useCallback(() => {
      void readMe();
    }, [readMe]),
  );

  const readNotices = useCallback(async () => {
    if (!noticesClient || !signedIn) return;
    setNotices(await loadNotices(noticesClient));
  }, [noticesClient, signedIn]);

  // A failed read keeps the last summary read for the same account (D-4).
  const readRequests = useCallback(async () => {
    if (!requestsClient || userId === null || !isParent) return;
    const result = await loadRequestSummary(requestsClient);
    setRequests((current) => (result === null && current !== null && current.userId === userId ? current : { userId, summary: result }));
  }, [requestsClient, userId, isParent]);

  // A return from the background counts as opening the app (DIP-S5.6 D-2).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        void readNotices();
        void readRequests();
      }
    });
    return () => sub.remove();
  }, [readNotices, readRequests]);

  useFocusEffect(
    useCallback(() => {
      void readRequests();
    }, [readRequests]),
  );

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

  // The count on the shell's menu button (DIP-S5.6 D-3), with a parent's pending requests (DIP-S7.5 D-4).
  useEffect(() => {
    if (notices !== null) setBadge(badgeCount({ notices: notices.notices.length, requests: summary?.count ?? 0 }));
  }, [notices, summary, setBadge]);

  useEffect(() => {
    if (!isParent || userId === null || notices === null || summary === null) return;
    const badge = badgeCount({ notices: notices.notices.length, requests: summary.count });
    void checkNotifications(userId, itemsFrom(summary.items, notices.notices), badge);
  }, [isParent, userId, notices, summary]);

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

  // DIP-STEW-139 D-1, D-6: a pull reloads the role, the notices, a parent's requests, the shell's banner
  // and menu badge, and the body shown (its own reload, handed up by BudgetHome or ChildHome).
  const bodyRefresh = useRef<(() => Promise<void>) | null>(null);
  const setBodyRefresh = useCallback((refresh: (() => Promise<void>) | null) => {
    bodyRefresh.current = refresh;
  }, []);
  const pullRefresh = useCallback(async () => {
    refreshShell();
    await Promise.all([readMe(), readNotices(), readRequests(), bodyRefresh.current?.()]);
  }, [refreshShell, readMe, readNotices, readRequests]);

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading') return <ShellPage title={HOME_TITLE} state="loading" />;
  const kind = homeKindFor(me);
  if (kind === 'loading') return <ShellPage title={HOME_TITLE} state="loading" />;
  if (kind === 'error' || kind === 'refused') {
    return (
      <ShellPage title={HOME_TITLE} onRefresh={readMe}>
        <LoadProblem fallback={CHILD_HOME_TEXT.loadFailed} onTryAgain={() => readMe()} {...(kind === 'refused' ? { known: 'refused' as const } : {})} />
      </ShellPage>
    );
  }
  if (kind === 'child' && me?.status === 'ok') {
    return (
      <ShellPage
        title={CHILD_HOME_TEXT.hi(firstName(me.me.displayName))}
        after={<AddSpendingButton budgetId={childBudget} bottom={insets.bottom} />}
        onRefresh={pullRefresh}
      >
        <NoticeCards loaded={notices} onGotIt={gotIt} />
        <ChildHome supabase={client} onBudget={setChildBudget} onRefreshReady={setBodyRefresh} />
      </ShellPage>
    );
  }
  return (
    <ShellPage
      title={shown ? budgetLabel(shown) : HOME_TITLE}
      after={<AddSpendingButton budgetId={shown?.id ?? null} bottom={insets.bottom} />}
      onRefresh={pullRefresh}
    >
      <NoticeCards loaded={notices} onGotIt={gotIt} />
      <RequestCard summary={summary} />
      <BudgetHome supabase={client} onShown={setShown} onRefreshReady={setBodyRefresh} />
    </ShellPage>
  );
}
