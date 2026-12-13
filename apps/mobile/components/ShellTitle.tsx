// Which page's title and Back the shell's row 2 shows (DIP-UX8 D-2). Every signed-in page tells the
// shell its title and where Back goes (useShellPage, through ShellPage), filed under the page's own
// route key; the shell's navigator says which page is coming into view (titleListeners in lib/shell.ts),
// and row 2 shows that page's entry. Until a new page has given its title, row 2 keeps what it showed.
import { useRoute } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { nextShownKeys, shownEntry, type ShellPageEntry, type ShownKeys } from '../lib/shell';

interface ShellTitleValue {
  shown: ShellPageEntry | null;
  show: (routeKey: string) => void;
  set: (routeKey: string, entry: ShellPageEntry) => void;
  remove: (routeKey: string) => void;
}

const ShellTitleContext = createContext<ShellTitleValue>({
  shown: null,
  show: () => undefined,
  set: () => undefined,
  remove: () => undefined,
});

export function ShellTitleProvider({ children }: { children: ReactNode }) {
  const [pages, setPages] = useState<Record<string, ShellPageEntry>>({});
  const [keys, setKeys] = useState<ShownKeys>({ key: null, previous: null });

  const show = useCallback((routeKey: string) => setKeys((current) => nextShownKeys(current, routeKey)), []);
  const set = useCallback((routeKey: string, entry: ShellPageEntry) => {
    setPages((current) => {
      const old = current[routeKey];
      if (old && old.title === entry.title && old.back === entry.back) return current;
      return { ...current, [routeKey]: entry };
    });
  }, []);
  const remove = useCallback((routeKey: string) => {
    setPages((current) => {
      if (!(routeKey in current)) return current;
      const next = { ...current };
      delete next[routeKey];
      return next;
    });
  }, []);

  const shown = shownEntry(pages, keys);
  const value = useMemo(() => ({ shown, show, set, remove }), [shown, show, set, remove]);
  return <ShellTitleContext.Provider value={value}>{children}</ShellTitleContext.Provider>;
}

export function useShellTitle(): ShellTitleValue {
  return useContext(ShellTitleContext);
}

/** A page gives the shell its title and where Back goes (left out on My budget only). */
export function useShellPage({ title, back }: ShellPageEntry): void {
  const routeKey = useRoute().key;
  const { set, remove } = useShellTitle();
  useEffect(() => {
    set(routeKey, back === undefined ? { title } : { title, back });
  }, [set, routeKey, title, back]);
  useEffect(() => () => remove(routeKey), [remove, routeKey]);
}
