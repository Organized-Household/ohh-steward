// The one place the phone holds the person's body font (S1.7; DIP-S1.7 D-3, D-4, D-5). It sits
// next to ColourPairProvider, inside AuthProvider and around the footer and every navigator, so the
// banner, menu, footer and pages all redraw together. It opens in the font this phone showed last
// (Inter the first time), then follows my_person() when signed in and whenever the app comes back
// to the front. A choice loads the files, redraws at once, is kept on the phone and saved; a failed
// save goes back to the font before.
import { DEFAULT_BODY_FONT, type BodyFontName } from '@ohh/shared';
import { BodyFontProvider as SharedBodyFontProvider } from '@ohh/shared/ui';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import {
  FONT_MESSAGES,
  createFontChooser,
  forgetLastFont,
  keepLastFont,
  loadMyBodyFont,
  readLastFont,
  saveMyBodyFont,
  type SaveFontResult,
} from '../lib/body-font';
import { useAuth } from '../lib/session';
import { fontStorage } from '../lib/supabase';
import { loadBodyFontFiles } from './font-files';

/** How long the first screen waits for the kept font before showing Inter. */
const KEPT_FONT_WAIT_MS = 800;

interface BodyFontValue {
  font: BodyFontName;
  choose(font: BodyFontName): Promise<SaveFontResult | null>;
  /** Loads a font's files so its row can be drawn in its own face; false on failure. */
  preload(font: BodyFontName): Promise<boolean>;
}

const BodyFontContext = createContext<BodyFontValue | null>(null);

export function BodyFontProvider({ children }: { children: ReactNode }) {
  const { client, state } = useAuth();
  const [storage] = useState(fontStorage);
  const [font, setFont] = useState<BodyFontName>(DEFAULT_BODY_FONT);
  const [ready, setReady] = useState(false);
  const [chooser] = useState(() =>
    createFontChooser({
      load: loadBodyFontFiles,
      apply: setFont,
      keep: (next) => void keepLastFont(storage, next),
      save: async (next) => (client ? saveMyBodyFont(client, next) : { ok: false, message: FONT_MESSAGES.failed }),
    }),
  );

  // The font kept on this phone, loaded before anything else shows (D-3).
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => active && setReady(true), KEPT_FONT_WAIT_MS);
    void (async () => {
      const kept = await readLastFont(storage);
      if (kept && kept !== DEFAULT_BODY_FONT && (await loadBodyFontFiles(kept)) && active && chooser.loaded(kept)) {
        setFont(kept);
      }
      if (active) setReady(true);
    })();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [storage, chooser]);

  // DIP-STEW-141 D-4: signed out, so the kept look goes and the defaults show, so nobody signing in
  // next opens in the previous person's look. A person who stays signed in keeps theirs at app open.
  useEffect(() => {
    if (!ready || state.status !== 'signed-out') return;
    void forgetLastFont(storage);
    if (chooser.loaded(DEFAULT_BODY_FONT)) setFont(DEFAULT_BODY_FONT);
  }, [ready, state.status, storage, chooser]);

  // The person's own font when signed in, and again each time the app comes back to the front.
  useEffect(() => {
    if (!client || state.status !== 'signed-in') return;
    let active = true;
    const read = async () => {
      const mine = await loadMyBodyFont(client);
      if (!active || !mine || !(await loadBodyFontFiles(mine)) || !active || !chooser.loaded(mine)) return;
      setFont(mine);
      void keepLastFont(storage, mine);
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

  const choose = useCallback((next: BodyFontName) => chooser.choose(next), [chooser]);
  const value = useMemo(() => ({ font, choose, preload: loadBodyFontFiles }), [font, choose]);

  if (!ready) return null;
  return (
    <BodyFontContext.Provider value={value}>
      <SharedBodyFontProvider font={font}>{children}</SharedBodyFontProvider>
    </BodyFontContext.Provider>
  );
}

export function useMyBodyFont(): BodyFontValue {
  const value = useContext(BodyFontContext);
  if (!value) throw new Error('useMyBodyFont outside BodyFontProvider');
  return value;
}
