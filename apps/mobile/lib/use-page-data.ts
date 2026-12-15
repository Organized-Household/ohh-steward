// STEW-156: a page's data, seeded from the in-memory store (lib/page-cache) and kept there. The page
// reads quietly each time it comes into view and when the app comes back from the background while
// it shows; a failed quiet read keeps what is shown. Pull to refresh and Try again use `reload`, which
// shows whatever comes back, the problem card included.
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { isGoodRead, nextShown, pageEpoch, readPage, writePage } from './page-cache';
import { useAuth } from './session';

export interface PageData<T> {
  /** What the page shows: the last good read for this key, or null before the first read. */
  data: T | null;
  /** A visible reload: shows what comes back, the problem card included. */
  reload: () => Promise<void>;
  /** A quiet reload: a failure keeps what is shown. */
  reloadQuietly: () => Promise<void>;
  /** Shows a value the page worked out itself (after a save), and keeps it. */
  show: (value: T) => void;
}

/**
 * `key` names the page and what it shows (for example the budget and month), so each view has its own
 * stored data. `read` returns null when it can't run yet (no client); nothing changes then. `enabled`
 * false skips the reads on focus (not signed in yet).
 */
export function usePageData<T>(key: string, read: () => Promise<T | null>, enabled = true): PageData<T> {
  const { state } = useAuth();
  const userId = state.status === 'signed-in' ? state.session.user.id : null;
  // What is shown, with the person it was read for: another person's data is never shown.
  const [shown, setShown] = useState<{ userId: string | null; key: string; value: T } | null>(() => {
    const stored = readPage<T>(userId, key);
    return stored === null ? null : { userId, key, value: stored };
  });
  const readRef = useRef(read);
  readRef.current = read;
  const keyRef = useRef(key);
  keyRef.current = key;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Another view of the page (another budget or month): its stored data shows at once if there is some;
  // otherwise the last view stays until the read for the new one comes back, as before.
  useEffect(() => {
    const stored = readPage<T>(userId, key);
    if (stored !== null) setShown((current) => (current?.key === key && current.userId === userId ? current : { userId, key, value: stored }));
  }, [userId, key]);

  const run = useCallback(
    async (quiet: boolean) => {
      const startedIn = pageEpoch();
      const forKey = keyRef.current;
      const result = await readRef.current();
      if (result === null || startedIn !== pageEpoch() || !mounted.current) return;
      if (isGoodRead(result)) writePage(userId, forKey, result, startedIn);
      // A read for a view the page has since left is stored but not shown.
      if (forKey !== keyRef.current) return;
      setShown((current) => {
        const mine = current !== null && current.userId === userId ? current : null;
        const next = nextShown(mine, forKey, result, quiet);
        return next === mine ? current : next === null ? null : { userId, ...next };
      });
    },
    [userId],
  );

  const reload = useCallback(() => run(false), [run]);
  const reloadQuietly = useCallback(() => run(true), [run]);

  const show = useCallback(
    (value: T) => {
      const forKey = keyRef.current;
      if (isGoodRead(value)) writePage(userId, forKey, value, pageEpoch());
      setShown({ userId, key: forKey, value });
    },
    [userId],
  );

  // Each time the page comes into view, and on a return from the background while it shows.
  useFocusEffect(
    useCallback(() => {
      if (!enabled) return;
      void run(true);
      const sub = AppState.addEventListener('change', (next) => {
        if (next === 'active') void run(true);
      });
      return () => sub.remove();
    }, [enabled, run, key]),
  );

  return { data: shown !== null && shown.userId === userId ? shown.value : null, reload, reloadQuietly, show };
}
