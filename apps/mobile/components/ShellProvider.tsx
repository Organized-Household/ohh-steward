// Holds the banner's two reads for the signed-in person, so every page in the shell shows the same
// family name and initials without each page reading them (DIP-UX7 D-2). Read again whenever a page in
// the shell comes into view, so a nickname changed in Settings shows on the next page. Signing out
// clears it, so the next person never sees the last one's family.
// DIP-UX8 D-3: it lives in the shell's layout (app/(app)/_layout.tsx), and a read in flight or a read
// that fails never blanks the banner: the last good name and initials stay (keepGoodData).
// DIP-S5.6 D-3 on the UX8 shell: it also holds the count on the menu button, which My budget sets each
// time it reads the notices; signing out clears it with the rest.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { EMPTY_SHELL, keepGoodData, loadShellData, shellDataFor, type ShellClient, type ShellData } from '../lib/shell';
import { useAuth } from '../lib/session';

interface ShellContextValue {
  data: ShellData;
  refresh: () => void;
  /** The count on the menu button (0 shows none). */
  badge: number;
  setBadge: (count: number) => void;
}

const ShellContext = createContext<ShellContextValue>({ data: EMPTY_SHELL, refresh: () => undefined, badge: 0, setBadge: () => undefined });

export function ShellProvider({ children }: { children: ReactNode }) {
  const { client, state } = useAuth();
  const signedIn = state.status === 'signed-in';
  const [data, setData] = useState<ShellData>(EMPTY_SHELL);
  const [badge, setBadge] = useState(0);
  // Each read gets a number; only the newest one may set the banner, so a slow older read never
  // overwrites a newer one, and nothing from before a sign-out lands after it.
  const latest = useRef(0);

  useEffect(() => {
    if (!signedIn) {
      latest.current += 1;
      setData(EMPTY_SHELL);
      setBadge(0);
    }
  }, [signedIn]);

  const refresh = useCallback(() => {
    if (!client || !signedIn) return;
    const mine = ++latest.current;
    void loadShellData(client as unknown as ShellClient).then((next) => {
      if (mine === latest.current) setData((previous) => keepGoodData(previous, next));
    });
  }, [client, signedIn]);

  const value = useMemo(
    () => ({ data: shellDataFor(signedIn, data), refresh, badge: signedIn ? badge : 0, setBadge }),
    [signedIn, data, refresh, badge],
  );
  return <ShellContext.Provider value={value}>{children}</ShellContext.Provider>;
}

export function useShell(): ShellContextValue {
  return useContext(ShellContext);
}
