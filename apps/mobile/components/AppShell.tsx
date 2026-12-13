// Every signed-in page sits in this shell (DIP-UX7 D-1): the status-bar space, the family banner
// (row 1), the slim row with the menu button, Back on every page but My budget, and the page title at
// the right (row 2, DIP-UX6), then the page itself with row 2's height as top space. Loading, error and
// empty states show inside it too, so the banner never goes away. The environment footer is drawn
// once for the whole app in _layout.tsx.
import { Screen, useThemeColors, type ScreenState } from '@ohh/shared/ui';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, type ReactNode } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { bannerContent } from '../lib/banner';
import { goBack, type ShellRouter } from '../lib/shell';
import { FamilyBanner } from './FamilyBanner';
import { useShell } from './ShellProvider';

export function AppShell({
  title,
  back,
  state,
  message,
  after,
  children,
}: {
  title: string;
  /** Where Back goes when there is no previous page. Left out on My budget only, which has no Back. */
  back?: string;
  state?: ScreenState;
  message?: string;
  /** Drawn over the page, outside its scrolling area (My budget's "+" button). */
  after?: ReactNode;
  children?: ReactNode;
}) {
  const colors = useThemeColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { data, refresh } = useShell();
  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );
  const shellRouter = router as unknown as ShellRouter;
  return (
    <View style={{ flex: 1, paddingTop: insets.top, backgroundColor: colors.bg }}>
      <FamilyBanner
        content={bannerContent(data.alias)}
        me={data.me}
        title={title}
        onMenu={() => router.push('/menu')}
        onBack={back === undefined ? undefined : () => goBack(shellRouter, back)}
      >
        {(topInset) => (
          <Screen state={state} message={message} contentTopInset={topInset}>
            {children}
          </Screen>
        )}
      </FamilyBanner>
      {after}
    </View>
  );
}
