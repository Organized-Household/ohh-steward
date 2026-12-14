// The person's own body font (S1.7; DIP-S1.7). Each person picks their own; it follows them to
// every phone through my_person() (B-1 (a)). Headings stay in Fraunces (B-2 (a)). The phone keeps
// the last font it showed, so the app opens in it before my_person answers. Every value read from
// the database or the phone is checked against the six names; anything else is ignored, so an
// unknown value never reaches the theme and the app keeps what it shows, Inter at first.
import { DEFAULT_BODY_FONT, isBodyFont, type BodyFontName } from '@ohh/shared';
import type { RpcClient } from './idle-settings';
import type { AuthStorage } from './secure-storage';

/** Where the phone keeps the last font it showed (expo-secure-store keys: letters, digits, ".", "_", "-"). */
export const FONT_STORAGE_KEY = 'ohh.body_font';

export const FONT_TEXT = {
  title: 'Font',
  previewLabel: 'Preview',
  // Fixed sample text, never the family's money (build note 3).
  previewSample: 'Left to spend this month: $642 of $2,400',
  hint: 'Your own choice. It changes the text on every phone you sign in on; headings stay the same.',
} as const;

export const FONT_MESSAGES = {
  failed: "Couldn't save your font. Check your connection and try again.",
  loadFailed: "Couldn't load that font. Try again.",
} as const;

/** The name shown for each font, and a few words under it. */
export const BODY_FONT_WORDS: Readonly<Record<BodyFontName, { name: string; description: string }>> = {
  inter: { name: 'Inter', description: "Today's font" },
  roboto: { name: 'Roboto', description: 'Clean and familiar' },
  open_sans: { name: 'Open Sans', description: 'Open and friendly' },
  lato: { name: 'Lato', description: 'Warm and steady' },
  nunito: { name: 'Nunito', description: 'Soft and rounded' },
  atkinson: { name: 'Atkinson Hyperlegible', description: 'Made for easy reading' },
};

/** The caller's own font from my_person(): one row with a known name, or null for any other answer. */
export async function loadMyBodyFont(client: RpcClient): Promise<BodyFontName | null> {
  try {
    const { data, error } = await client.rpc('my_person');
    if (error || !Array.isArray(data) || data.length !== 1) return null;
    const row: unknown = data[0];
    if (typeof row !== 'object' || row === null) return null;
    const value = (row as Record<string, unknown>).body_font;
    return isBodyFont(value) ? value : null;
  } catch {
    return null;
  }
}

/** The font this phone showed last, or null when none is kept or the kept value is unknown. */
export async function readLastFont(storage: Pick<AuthStorage, 'getItem'>): Promise<BodyFontName | null> {
  try {
    const value = await storage.getItem(FONT_STORAGE_KEY);
    return isBodyFont(value) ? value : null;
  } catch {
    return null;
  }
}

/** Keeps a known font on the phone. A failure only costs the next start its first font. */
export async function keepLastFont(storage: Pick<AuthStorage, 'setItem'>, font: BodyFontName): Promise<void> {
  if (!isBodyFont(font)) return;
  try {
    await storage.setItem(FONT_STORAGE_KEY, font);
  } catch {
    // Nothing to do: my_person still decides once it answers.
  }
}

/** DIP-STEW-141 D-4: on sign-out the kept font goes, so the next person never opens in this one's look. */
export async function forgetLastFont(storage: Pick<AuthStorage, 'removeItem'>): Promise<void> {
  try {
    await storage.removeItem(FONT_STORAGE_KEY);
  } catch {
    // Nothing to do: the next person's own font replaces it when it loads.
  }
}

export type SaveFontResult = { ok: true; font: BodyFontName } | { ok: false; message: string };

export async function saveMyBodyFont(client: RpcClient, font: BodyFontName): Promise<SaveFontResult> {
  if (!isBodyFont(font)) return { ok: false, message: FONT_MESSAGES.failed };
  try {
    const { data, error } = await client.rpc('set_my_body_font', { p_font: font });
    if (error) return { ok: false, message: FONT_MESSAGES.failed };
    return isBodyFont(data) ? { ok: true, font: data } : { ok: false, message: FONT_MESSAGES.failed };
  } catch {
    return { ok: false, message: FONT_MESSAGES.failed };
  }
}

export interface FontChooserDeps {
  /** Loads the font's files; false when they could not be loaded. */
  load(font: BodyFontName): Promise<boolean>;
  /** Redraws the app in the font. */
  apply(font: BodyFontName): void;
  /** Keeps the font on the phone. */
  keep(font: BodyFontName): void;
  save(font: BodyFontName): Promise<SaveFontResult>;
}

export interface FontChooser {
  /**
   * my_person answered with this font, already loaded: it becomes the font a failed choice goes
   * back to. Returns false while a choice is under way, so a read never redraws over a newer tap.
   */
  loaded(font: BodyFontName): boolean;
  /**
   * Loads the font, redraws at once, keeps it and saves; goes back on a failed save. A font that
   * fails to load changes nothing. An answer to an older tap is ignored.
   */
  choose(font: BodyFontName): Promise<SaveFontResult | null>;
}

export function createFontChooser(deps: FontChooserDeps, start: BodyFontName = DEFAULT_BODY_FONT): FontChooser {
  let confirmed = start;
  let latest = 0;
  let busy = 0;
  return {
    loaded(font) {
      if (!isBodyFont(font) || busy > 0) return false;
      confirmed = font;
      return true;
    },
    async choose(font) {
      if (!isBodyFont(font)) return null;
      const ticket = ++latest;
      busy++;
      try {
        const ready = await deps.load(font);
        if (ticket !== latest) return null;
        if (!ready) return { ok: false, message: FONT_MESSAGES.loadFailed };
        deps.apply(font);
        deps.keep(font);
        const result = await deps.save(font);
        // A saved older tap still tells us what is stored, without redrawing.
        if (result.ok) confirmed = result.font;
        if (ticket !== latest) return null;
        if (result.ok && result.font !== font && (await deps.load(result.font)) && ticket === latest) {
          deps.apply(result.font);
          deps.keep(result.font);
        }
        if (!result.ok) {
          deps.apply(confirmed);
          deps.keep(confirmed);
        }
        return result;
      } finally {
        busy--;
      }
    },
  };
}
