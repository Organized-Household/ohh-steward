// The one place the phone holds the person's colour pair (S1.6; DIP-S1.6 D-4, D-5; DIP-STEW-144
// D-4). It sits inside AuthProvider and around the footer and every navigator, so the banner, menu,
// footer and pages all repaint together. It opens in the pair this phone showed last (Evergreen the
// first time), then follows my_person() when signed in and whenever the app comes back to the
// front. A choice repaints at once, is kept on the phone and saved; a failed save goes back to the
// pair before.
import { DEFAULT_COLOR_PAIR, type ColorPairName } from '@ohh/shared';
import { ThemeProvider } from '@ohh/shared/ui';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import {
  COLOUR_MESSAGES,
  createPairChooser,
  forgetLastPair,
  keepLastPair,
  loadMyPair,
  readLastPair,
  saveMyPair,
  type SavePairResult,
} from '../lib/colour-pair';
import { useAuth } from '../lib/session';
import { colourStorage } from '../lib/supabase';

/** How long the first screen waits for the kept pair before showing Evergreen. */
const KEPT_PAIR_WAIT_MS = 800;

interface ColourPairValue {
  pair: ColorPairName;
  choose(pair: ColorPairName): Promise<SavePairResult | null>;
}

const ColourPairContext = createContext<ColourPairValue | null>(null);

export function ColourPairProvider({ children }: { children: ReactNode }) {
  const { client, state } = useAuth();
  const [storage] = useState(colourStorage);
  const [pair, setPair] = useState<ColorPairName>(DEFAULT_COLOR_PAIR);
  const [ready, setReady] = useState(false);
  const [chooser] = useState(() =>
    createPairChooser({
      apply: setPair,
      keep: (next) => void keepLastPair(storage, next),
      save: async (next) => (client ? saveMyPair(client, next) : { ok: false, message: COLOUR_MESSAGES.failed }),
    }),
  );

  // The pair kept on this phone, before anything else shows (B-2 (a)).
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => active && setReady(true), KEPT_PAIR_WAIT_MS);
    void readLastPair(storage).then((kept) => {
      if (!active) return;
      if (kept && chooser.loaded(kept)) setPair(kept);
      setReady(true);
    });
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [storage, chooser]);

  // DIP-STEW-141 D-4: signed out, so the kept look goes and the defaults show, so nobody signing in
  // next opens in the previous person's look. A person who stays signed in keeps theirs at app open.
  useEffect(() => {
    if (!ready || state.status !== 'signed-out') return;
    void forgetLastPair(storage);
    if (chooser.loaded(DEFAULT_COLOR_PAIR)) setPair(DEFAULT_COLOR_PAIR);
  }, [ready, state.status, storage, chooser]);

  // The person's own pair when signed in, and again each time the app comes back to the front.
  useEffect(() => {
    if (!client || state.status !== 'signed-in') return;
    let active = true;
    const read = async () => {
      const loaded = await loadMyPair(client);
      if (!active || !loaded || !chooser.loaded(loaded)) return;
      setPair(loaded);
      void keepLastPair(storage, loaded);
    };
    void read();
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') void read();
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, [client, state.status, chooser, storage]);

  const choose = useCallback((next: ColorPairName) => chooser.choose(next), [chooser]);
  const value = useMemo(() => ({ pair, choose }), [pair, choose]);

  if (!ready) return null;
  return (
    <ColourPairContext.Provider value={value}>
      <ThemeProvider pair={pair}>{children}</ThemeProvider>
    </ColourPairContext.Provider>
  );
}

export function useColourPair(): ColourPairValue {
  const value = useContext(ColourPairContext);
  if (!value) throw new Error('useColourPair outside ColourPairProvider');
  return value;
}
