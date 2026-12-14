// The body of every signed-in page (DIP-UX8 D-2). The banner, the menu row with the title, the Back bar
// (DIP-STEW-147) and the footer are drawn once by the shell (app/(app)/_layout.tsx) and stay still; this is the part
// that slides when a page opens or closes. It gives the shell the page's title and where Back goes,
// reads the banner again when the page comes into view (DIP-UX7 D-2), and leaves the menu row's height
// as top space so nothing starts hidden under it (DIP-UX6). Loading, error and empty states show in it
// too, under the same banner.
import { Screen, type ScreenState } from '@ohh/shared/ui';
import { useFocusEffect } from 'expo-router';
import { createContext, useCallback, useContext, type ReactNode } from 'react';
import { View } from 'react-native';
import { useShell } from './ShellProvider';
import { useShellPage } from './ShellTitle';

/** Row 2's height, which the shell measures; every page leaves it as top space. */
export const ShellInsetContext = createContext(0);
/** The Back bar's height while it shows, which the shell measures; the page leaves it as bottom space (DIP-STEW-147 D-3). */
export const ShellBottomInsetContext = createContext(0);

export function ShellPage({
  title,
  back,
  state,
  message,
  after,
  onRefresh,
  children,
}: {
  title: string;
  /** Where Back goes when there is no previous page. Left out on My budget only, which has no Back. */
  back?: string;
  state?: ScreenState;
  message?: string;
  /** Drawn over the page, outside its scrolling area (My budget's "+" button). */
  after?: ReactNode;
  /** Pull down to refresh (DIP-STEW-139 D-1): the page's own reload, the same one Try again runs. */
  onRefresh?: () => Promise<unknown> | void;
  children?: ReactNode;
}) {
  useShellPage(back === undefined ? { title } : { title, back });
  const { refresh } = useShell();
  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );
  const topInset = useContext(ShellInsetContext);
  const bottomInset = useContext(ShellBottomInsetContext);
  return (
    <View style={{ flex: 1 }}>
      <Screen state={state} message={message} contentTopInset={topInset} contentBottomInset={bottomInset} onRefresh={onRefresh}>
        {children}
      </Screen>
      {after}
    </View>
  );
}
