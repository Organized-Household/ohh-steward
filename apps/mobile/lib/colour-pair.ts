// The family's colour pair (S1.6; DIP-S1.6). One pair per household, changed by parents and
// seen by everyone (B-1 (a)). The phone keeps the last pair it showed, so the app opens in the
// family's colours before the household row loads (B-2 (a)). Every value read from the database
// or the phone is checked against the five S1.4 names; anything else is ignored, so an unknown
// value never reaches the theme and the app falls back to what it shows, Evergreen at first.
import { COLOR_PAIR_NAMES, DEFAULT_COLOR_PAIR, type ColorPairName } from '@ohh/shared';
import type { RpcClient } from './idle-settings';
import type { MeResult } from './me';
import type { AuthStorage } from './secure-storage';

/** Where the phone keeps the last pair it showed (expo-secure-store keys: letters, digits, ".", "_", "-"). */
export const COLOUR_STORAGE_KEY = 'ohh.colour_pair';

export const COLOUR_TEXT = {
  title: 'Colours',
  previewLabel: 'Preview',
  previewTitle: 'Left to spend',
  previewAmount: '$642',
  previewNote: 'of $2,400 this month · 11 days to go',
  previewInitial: 'D',
  parentsOnly: "Parents choose the family's colours.",
} as const;

export const COLOUR_MESSAGES = {
  notAllowed: "Only parents can change the family's colours.",
  failed: "Couldn't save the colours. Check your connection and try again.",
} as const;

/** The words beside each pair, from the mockup's Preferences page. */
export const COLOUR_PAIR_WORDS: Readonly<Record<ColorPairName, { name: string; description: string }>> = {
  evergreen: { name: 'Evergreen', description: 'Forest green and gold' },
  harbour: { name: 'Harbour', description: 'Navy and coral' },
  plum: { name: 'Plum', description: 'Plum and peach' },
  lagoon: { name: 'Lagoon', description: 'Teal and amber' },
  midnight: { name: 'Midnight', description: 'Charcoal and mint' },
};

export function isColourPair(value: unknown): value is ColorPairName {
  return typeof value === 'string' && (COLOR_PAIR_NAMES as readonly string[]).includes(value);
}

/** Only parents (the owner included) change it; the database is the real gate (DIP-S1.6 D-3). */
export function canChangePair(me: MeResult | null): boolean {
  return me?.status === 'ok' && me.me.role === 'parent';
}

export interface HouseholdPairClient {
  from(table: 'households'): {
    select(columns: 'color_pair'): PromiseLike<{ data: unknown; error: unknown }>;
  };
}

/** The household's pair: one row with a known name, or null for any other answer. */
export async function loadHouseholdPair(client: HouseholdPairClient): Promise<ColorPairName | null> {
  try {
    const { data, error } = await client.from('households').select('color_pair');
    if (error || !Array.isArray(data) || data.length !== 1) return null;
    const row: unknown = data[0];
    if (typeof row !== 'object' || row === null) return null;
    const value = (row as Record<string, unknown>).color_pair;
    return isColourPair(value) ? value : null;
  } catch {
    return null;
  }
}

/** The pair this phone showed last, or null when none is kept or the kept value is unknown. */
export async function readLastPair(storage: Pick<AuthStorage, 'getItem'>): Promise<ColorPairName | null> {
  try {
    const value = await storage.getItem(COLOUR_STORAGE_KEY);
    return isColourPair(value) ? value : null;
  } catch {
    return null;
  }
}

/** Keeps a known pair on the phone. A failure only costs the next start its first colours. */
export async function keepLastPair(storage: Pick<AuthStorage, 'setItem'>, pair: ColorPairName): Promise<void> {
  if (!isColourPair(pair)) return;
  try {
    await storage.setItem(COLOUR_STORAGE_KEY, pair);
  } catch {
    // Nothing to do: the household row still decides once it loads.
  }
}

export type SavePairResult = { ok: true; pair: ColorPairName } | { ok: false; message: string };

export async function saveHouseholdPair(client: RpcClient, pair: ColorPairName): Promise<SavePairResult> {
  if (!isColourPair(pair)) return { ok: false, message: COLOUR_MESSAGES.failed };
  try {
    const { data, error } = await client.rpc('set_household_color_pair', { p_pair: pair });
    if (error) return { ok: false, message: error.code === '42501' ? COLOUR_MESSAGES.notAllowed : COLOUR_MESSAGES.failed };
    return isColourPair(data) ? { ok: true, pair: data } : { ok: false, message: COLOUR_MESSAGES.failed };
  } catch {
    return { ok: false, message: COLOUR_MESSAGES.failed };
  }
}

export interface PairChooserDeps {
  /** Repaints the app. */
  apply(pair: ColorPairName): void;
  /** Keeps the pair on the phone. */
  keep(pair: ColorPairName): void;
  save(pair: ColorPairName): Promise<SavePairResult>;
}

export interface PairChooser {
  /**
   * The household row loaded with this pair: it becomes the pair a failed choice goes back to.
   * Returns false while a choice is being saved, so a load never repaints over a newer tap.
   */
  loaded(pair: ColorPairName): boolean;
  /** Repaints at once, saves, and goes back on failure. An answer to an older tap is ignored. */
  choose(pair: ColorPairName): Promise<SavePairResult | null>;
}

export function createPairChooser(deps: PairChooserDeps, start: ColorPairName = DEFAULT_COLOR_PAIR): PairChooser {
  let confirmed = start;
  let latest = 0;
  let saving = 0;
  return {
    loaded(pair) {
      if (!isColourPair(pair) || saving > 0) return false;
      confirmed = pair;
      return true;
    },
    async choose(pair) {
      if (!isColourPair(pair)) return null;
      const ticket = ++latest;
      deps.apply(pair);
      deps.keep(pair);
      saving++;
      let result: SavePairResult;
      try {
        result = await deps.save(pair);
      } finally {
        saving--;
      }
      // A saved older tap still tells us what the household has, without repainting.
      if (result.ok) confirmed = result.pair;
      if (ticket !== latest) return null;
      if (result.ok) {
        if (result.pair !== pair) {
          deps.apply(result.pair);
          deps.keep(result.pair);
        }
      } else {
        deps.apply(confirmed);
        deps.keep(confirmed);
      }
      return result;
    },
  };
}
