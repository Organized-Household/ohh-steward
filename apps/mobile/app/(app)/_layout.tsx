import { useThemeColors } from '@ohh/shared/ui';
import { Stack, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FamilyBanner } from '../../components/FamilyBanner';
import { ShellInsetContext } from '../../components/ShellPage';
import { ShellProvider, useShell } from '../../components/ShellProvider';
import { ShellTitleProvider, useShellTitle } from '../../components/ShellTitle';
import { bannerContent } from '../../lib/banner';
import { goBack, titleListeners, type ShellRouter } from '../../lib/shell';

// The app shell, drawn once for every signed-in page (DIP-UX8 D-1; owner, Dec 13: "I just want to see
// the page move"). Top to bottom: the status-bar space, the family banner (row 1) and its hairline,
// then the pages' own navigator with row 2 (menu button, Back, the page's title) floating over its top.
// Only the navigator's area slides when a page opens or closes; the banner and row 2 stay mounted and
// still, and row 2's title and Back fade to the new page's (B-1 a). The environment footer is drawn
// once below everything by the root layout. The folder's brackets keep it out of every address.
// DIP-S5.6 D-3: the menu button shows the unread count that My budget last read, on every page.
export default function ShellLayout() {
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
        title={shown?.title ?? ''}
        onMenu={() => router.push('/menu')}
        onBack={back === undefined ? undefined : () => goBack(router as unknown as ShellRouter, back)}
        count={badge}
      >
        {(topInset) => (
          <ShellInsetContext.Provider value={topInset}>
            <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} screenListeners={listeners} />
          </ShellInsetContext.Provider>
        )}
      </FamilyBanner>
    </View>
  );
}
