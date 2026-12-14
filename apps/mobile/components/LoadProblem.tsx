// The "couldn't load" panel every signed-in page shows when its data didn't load (DIP-STEW-139 D-2).
// It checks the connection when it appears and says which of three things went wrong. Try again re-runs
// the page's own load at once, every tap, even while a check is still running (build note 3). The check
// never signs anyone out; Sign out shows only for a refused session and runs only on a tap (build note 2).
import { Banner, Button } from '@ohh/shared/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { checkConnection, type CheckKind } from '../lib/connection';
import { LOAD_PROBLEM_TEXT, loadProblemView, type ProblemKind } from '../lib/load-problem';
import { useAuth } from '../lib/session';

/**
 * The check on its own, for a page that keeps its own layout (the Menu, DIP-STEW-139 D-4). It runs
 * while `active`, and again each time `again` changes; only the newest check counts.
 */
export function useProblemKind(active: boolean, again: number): ProblemKind {
  const { client } = useAuth();
  const [kind, setKind] = useState<ProblemKind>('checking');
  useEffect(() => {
    if (!active || !client) return;
    let current = true;
    void checkConnection(client.auth).then((result) => {
      if (current) setKind(result);
    });
    return () => {
      current = false;
    };
  }, [active, again, client]);
  return kind;
}

export function LoadProblem({
  fallback,
  onTryAgain,
  known,
}: {
  /** The page's own "Couldn't load …" text, shown while the check runs and when the server answered. */
  fallback: string;
  /** The page's own reload: the same one a pull down runs. */
  onTryAgain: () => unknown;
  /** A check the page already ran (My budget, DIP-STEW-139 D-5), so the panel doesn't run another. */
  known?: CheckKind;
}) {
  const { client } = useAuth();
  const [kind, setKind] = useState<ProblemKind>(known ?? 'checking');
  const [signingOut, setSigningOut] = useState(false);
  const generation = useRef(0);

  const check = useCallback(() => {
    if (!client) return;
    const mine = ++generation.current;
    void checkConnection(client.auth).then((result) => {
      // Only the newest check counts; an older one that settles late is ignored.
      if (mine === generation.current) setKind(result);
    });
  }, [client]);

  useEffect(() => {
    if (known === undefined) check();
    else setKind(known);
    return () => {
      generation.current += 1;
    };
  }, [check, known]);

  function tryAgain() {
    void Promise.resolve()
      .then(() => onTryAgain())
      .catch(() => undefined);
    check();
  }

  async function signOut() {
    if (!client || signingOut) return;
    setSigningOut(true);
    try {
      await client.auth.signOut({ scope: 'local' });
    } finally {
      setSigningOut(false);
    }
  }

  const view = loadProblemView(kind, fallback);
  return (
    <View style={{ gap: 12 }}>
      <Banner tone="error" title={view.text} />
      <Button label={LOAD_PROBLEM_TEXT.tryAgain} variant="secondary" onPress={tryAgain} />
      {view.signOut ? <Button label={LOAD_PROBLEM_TEXT.signOut} variant="secondary" disabled={signingOut} onPress={() => void signOut()} /> : null}
    </View>
  );
}
