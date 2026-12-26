import { useThemeColors } from '@ohh/shared/ui';
import { Redirect, Stack, useRouter } from 'expo-router';
import { useCallback, useEffect } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FamilyBanner } from '../../components/FamilyBanner';
import { ShellBottomInsetContext, ShellInsetContext } from '../../components/ShellPage';
import { ShellProvider, useShell } from '../../components/ShellProvider';
import { ShellTitleProvider, useShellTitle } from '../../components/ShellTitle';
import { bannerContent } from '../../lib/banner';
import { routeFor } from '../../lib/local-notifications';
import { listenForTaps } from '../../lib/notifier';
import { useAuth } from '../../lib/session';
import { PREFERENCES_PATH, profilePlanLine } from '../../lib/profile-card';
import { goBack, openFromMenu, titleListeners, type ShellRouter } from '../../lib/shell';

// The app shell, drawn once for every signed-in page (DIP-UX8 D-1; owner, Dec 13: "I just want to see
// the page move"). Top to bottom: the status-bar space, the family banner (row 1) and its hairline,
// then the pages' own navigator with row 2 (menu button, the page's title) floating over its top and,
// on pages with a way back, the Back bar floating over its bottom (DIP-STEW-147).
// Only the navigator's area slides when a page opens or closes; the banner and row 2 stay mounted and
// still, and row 2's title and the Back bar fade to the new page's (B-1 a). The environment footer is drawn
// once below everything by the root layout. The folder's brackets keep it out of every address.
// DIP-S5.6 D-3: the menu button shows the unread count that My budget last read, on every page.
// DIP-S11.1 D-3: a tapped notification opens its screen once this person is signed in here; a
// notification made for someone else, or tapped after sign-out and opened by another person, opens
// nothing.
// DIP-STEW-145 D-4, D-5: the banner's profile card opens Preferences the way a Menu row opens a page,
// and signs out on this phone only.
// DIP-S3.6 build note 5: while a sign-in still owes its two-step code, every page in this group,
// however it was opened (a link included), goes to the code screen instead.
export default function ShellLayout() {
  const { state } = useAuth();
  if (state.status === 'needs-code') return <Redirect href="/two-step" />;
  return (
    <ShellProvider>
      <ShellTitleProvider>
        <ShellFrame />
      </ShellTitleProvider>
    </ShellProvider>
  );
}

function ShellFrame() {
  const colors = useThemeColors();
  const router = useRouter();
  const { state, signOut } = useAuth();
  const userId = state.status === 'signed-in' ? state.session.user.id : null;
  useEffect(() => {
    if (userId === null) return;
    return listenForTaps((data) => {
      const route = routeFor(data, userId);
      if (route) router.push(route);
    });
  }, [userId, router]);
  const insets = useSafeAreaInsets();
  const { data, badge } = useShell();
  const { shown, show } = useShellTitle();
  const back = shown?.back;
  const listeners = useCallback(({ route }: { route: { key: string } }) => titleListeners(route.key, show), [show]);
  return (
    <View style={{ flex: 1, paddingTop: insets.top, backgroundColor: colors.bg }}>
      <FamilyBanner
        content={bannerContent(data.alias)}
        me={data.me}
        planLine={profilePlanLine(data.me, data.plan, data.period)}
        title={shown?.title ?? ''}
        onMenu={() => router.push('/menu')}
        onBack={back === undefined ? undefined : () => goBack(router as unknown as ShellRouter, back)}
        count={badge}
        onPreferences={() => openFromMenu(router as unknown as ShellRouter, PREFERENCES_PATH)}
        onSignOut={async () => {
          // DIP-STEW-145 D-5, DIP-STEW-184 D-1: a full sign-out, or with Face ID on, a kept locked one.
          await signOut();
        }}
      >
        {(topInset, bottomInset) => (
          <ShellInsetContext.Provider value={topInset}>
            <ShellBottomInsetContext.Provider value={bottomInset}>
              <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} screenListeners={listeners} />
            </ShellBottomInsetContext.Provider>
          </ShellInsetContext.Provider>
        )}
      </FamilyBanner>
    </View>
  );
}
