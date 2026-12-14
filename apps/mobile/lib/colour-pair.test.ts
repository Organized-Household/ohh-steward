import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { COLOR_PAIR_NAMES, DEFAULT_COLOR_PAIR, contrastResults, isTextPair, type ColorPairName, type ColorToken } from '@ohh/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  COLOUR_MESSAGES,
  COLOUR_PAIR_WORDS,
  COLOUR_STORAGE_KEY,
  COLOUR_TEXT,
  createPairChooser,
  isColourPair,
  keepLastPair,
  loadMyPair,
  readLastPair,
  saveMyPair,
  type SavePairResult,
} from './colour-pair';
import type { RpcClient } from './idle-settings';

const MIGRATION = join(__dirname, '..', '..', '..', 'supabase', 'migrations', '20261214233000_household_color_pair.sql');
const PERSON_MIGRATION = join(__dirname, '..', '..', '..', 'supabase', 'migrations', '20261215070000_person_color_pair.sql');
const MOBILE = join(__dirname, '..');

function rpcClient(answer: { data: unknown; error: { code?: string } | null } | Error) {
  const calls: { fn: string; args?: Record<string, unknown> }[] = [];
  const client: RpcClient = {
    rpc: (fn, args) => {
      calls.push({ fn, args });
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    },
  };
  return { client, calls };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe('the five pairs', () => {
  it('has words for every pair the app knows', () => {
    expect(Object.keys(COLOUR_PAIR_WORDS).sort()).toEqual([...COLOR_PAIR_NAMES].sort());
    for (const name of COLOR_PAIR_NAMES) {
      expect(COLOUR_PAIR_WORDS[name].name.length).toBeGreaterThan(0);
      expect(COLOUR_PAIR_WORDS[name].description.length).toBeGreaterThan(0);
    }
  });

  it('knows only the five names, exactly', () => {
    for (const name of COLOR_PAIR_NAMES) expect(isColourPair(name)).toBe(true);
    for (const value of ['teal', 'Plum', '', null, undefined, 3, {}]) expect(isColourPair(value)).toBe(false);
  });

  it('matches the database check and function (the migration lists the same five names)', () => {
    const sql = readFileSync(MIGRATION, 'utf8');
    const lists = [...sql.matchAll(/(?:color_pair|p_pair)\s+(?:not\s+)?in\s*\(([^)]*)\)/gi)].map((m) =>
      [...(m[1] ?? '').matchAll(/'([^']*)'/g)].map((q) => q[1]),
    );
    expect(lists.length).toBe(2);
    for (const list of lists) expect(list).toEqual([...COLOR_PAIR_NAMES]);
    expect(sql).toMatch(/default 'evergreen'/);
    expect(DEFAULT_COLOR_PAIR).toBe('evergreen');
  });

  it('matches the per-person check and function (STEW-144 migration lists the same five names)', () => {
    const sql = readFileSync(PERSON_MIGRATION, 'utf8');
    const lists = [...sql.matchAll(/(?:color_pair|p_pair)\s+(?:not\s+)?in\s*\(([^)]*)\)/gi)].map((m) =>
      [...(m[1] ?? '').matchAll(/'([^']*)'/g)].map((q) => q[1]),
    );
    expect(lists.length).toBe(2);
    for (const list of lists) expect(list).toEqual([...COLOR_PAIR_NAMES]);
    // Null until they pick, so my_person falls back to the household's pair (DIP-STEW-144 D-1, D-3).
    expect(sql).not.toMatch(/people\s+add column color_pair text\s+not null/i);
    expect(sql).toMatch(/coalesce\(p\.color_pair, h\.color_pair\)/);
  });

  it('every pair meets WCAG AA for each text pairing and the input border (S1.4 AC2, S1.6 AC5)', () => {
    const results = contrastResults();
    for (const name of COLOR_PAIR_NAMES) {
      const mine = results.filter((r) => r.pair === name);
      expect(mine.length).toBeGreaterThan(0);
      for (const r of mine) expect(r.ratio, `${name}: ${r.foreground} on ${r.background}`).toBeGreaterThanOrEqual(r.minimum);
    }
  });

  it('the Colours section uses only text pairings the contrast check covers', () => {
    const used: [ColorToken, ColorToken][] = [
      ['ink', 'bg'], // section title
      ['muted', 'bg'], // "Preview" and the hint
      ['soft', 'dark'], // preview label and note
      ['onDark', 'dark'], // preview amount, check mark
      ['dark', 'accent'], // preview initial
      ['ink', 'card'], // pair name
      ['muted', 'card'], // pair description
    ];
    for (const [text, background] of used) expect(isTextPair(text, background), `${text} on ${background}`).toBe(true);
  });
});

describe('everyone picks their own (DIP-STEW-144 D-5)', () => {
  it('says it is their own choice and no longer says parents choose', () => {
    expect(COLOUR_TEXT.hint).toMatch(/your own choice/i);
    expect(JSON.stringify(COLOUR_TEXT)).not.toMatch(/parents/i);
    expect(JSON.stringify(COLOUR_MESSAGES)).not.toMatch(/parents/i);
  });

  it('the Colours section has no parents-only gate and Settings shows it to everyone', () => {
    const section = readFileSync(join(MOBILE, 'components', 'ColourSection.tsx'), 'utf8');
    expect(section).toMatch(/export function ColourSection\(\)/);
    expect(section).not.toMatch(/canChange|disabled=/);
    const settings = readFileSync(join(MOBILE, 'app', '(app)', 'settings.tsx'), 'utf8');
    expect(settings).toMatch(/<ColourSection \/>/);
    expect(settings).not.toMatch(/canChangePair/);
  });

  it('the provider reads and saves the person\'s own pair, not the household\'s', () => {
    const provider = readFileSync(join(MOBILE, 'components', 'ColourPairProvider.tsx'), 'utf8');
    expect(provider).toMatch(/loadMyPair\(client\)/);
    expect(provider).toMatch(/saveMyPair\(client, next\)/);
    expect(provider).not.toMatch(/HouseholdPair|set_household_color_pair/);
  });
});

describe('loadMyPair', () => {
  it('reads color_pair from the one my_person row', async () => {
    const { client, calls } = rpcClient({ data: [{ color_pair: 'plum', body_font: 'inter' }], error: null });
    expect(await loadMyPair(client)).toBe('plum');
    expect(calls).toEqual([{ fn: 'my_person', args: undefined }]);
  });

  it.each([
    ['an unknown name', { data: [{ color_pair: 'teal' }], error: null }],
    ['no row', { data: [], error: null }],
    ['two rows', { data: [{ color_pair: 'plum' }, { color_pair: 'lagoon' }], error: null }],
    ['an error', { data: null, error: { code: '42501' } }],
    ['not a list', { data: { color_pair: 'plum' }, error: null }],
    ['a row that is not an object', { data: ['plum'], error: null }],
    ['a row with no pair', { data: [{ body_font: 'inter' }], error: null }],
  ])('gives null for %s', async (_label, answer) => {
    expect(await loadMyPair(rpcClient(answer).client)).toBeNull();
  });

  it('gives null when the call throws', async () => {
    expect(await loadMyPair(rpcClient(new Error('offline')).client)).toBeNull();
  });
});

describe('the pair kept on the phone', () => {
  it('reads a known pair under its key', async () => {
    const getItem = vi.fn().mockResolvedValue('harbour');
    expect(await readLastPair({ getItem })).toBe('harbour');
    expect(getItem).toHaveBeenCalledWith(COLOUR_STORAGE_KEY);
    expect(COLOUR_STORAGE_KEY).toMatch(/^[A-Za-z0-9._-]{1,128}$/);
  });

  it.each([['nothing kept', null], ['an unknown value', 'teal'], ['another case', 'Harbour']])(
    'gives null for %s',
    async (_label, value) => {
      expect(await readLastPair({ getItem: vi.fn().mockResolvedValue(value) })).toBeNull();
    },
  );

  it('gives null when the store fails', async () => {
    expect(await readLastPair({ getItem: vi.fn().mockRejectedValue(new Error('locked')) })).toBeNull();
  });

  it('keeps a known pair, never an unknown one, and swallows a store failure', async () => {
    const setItem = vi.fn().mockResolvedValue(undefined);
    await keepLastPair({ setItem }, 'lagoon');
    expect(setItem).toHaveBeenCalledWith(COLOUR_STORAGE_KEY, 'lagoon');
    await keepLastPair({ setItem }, 'teal' as ColorPairName);
    expect(setItem).toHaveBeenCalledTimes(1);
    await expect(keepLastPair({ setItem: vi.fn().mockRejectedValue(new Error('locked')) }, 'plum')).resolves.toBeUndefined();
  });
});

describe('saveMyPair', () => {
  it('calls set_my_color_pair and returns the stored pair', async () => {
    const { client, calls } = rpcClient({ data: 'midnight', error: null });
    expect(await saveMyPair(client, 'midnight')).toEqual({ ok: true, pair: 'midnight' });
    expect(calls).toEqual([{ fn: 'set_my_color_pair', args: { p_pair: 'midnight' } }]);
  });

  it.each([
    ['a refusal (42501)', { data: null, error: { code: '42501' } }],
    ['another error', { data: null, error: { code: '22023' } }],
    ['an unknown answer', { data: 'teal', error: null }],
    ['no answer', { data: null, error: null }],
  ])('fails plainly for %s', async (_label, answer) => {
    const { client } = rpcClient(answer);
    expect(await saveMyPair(client, 'plum')).toEqual({ ok: false, message: COLOUR_MESSAGES.failed });
  });

  it('fails plainly when the call throws, and never sends an unknown name', async () => {
    expect(await saveMyPair(rpcClient(new Error('offline')).client, 'plum')).toEqual({ ok: false, message: COLOUR_MESSAGES.failed });
    const { client, calls } = rpcClient({ data: 'teal', error: null });
    expect(await saveMyPair(client, 'teal' as ColorPairName)).toEqual({ ok: false, message: COLOUR_MESSAGES.failed });
    expect(calls).toEqual([]);
  });
});

describe('createPairChooser', () => {
  function setup(start?: ColorPairName) {
    const shown: ColorPairName[] = [];
    const kept: ColorPairName[] = [];
    const saves: { pair: ColorPairName; answer: ReturnType<typeof deferred<SavePairResult>> }[] = [];
    const chooser = createPairChooser(
      {
        apply: (p) => shown.push(p),
        keep: (p) => kept.push(p),
        save: (pair) => {
          const answer = deferred<SavePairResult>();
          saves.push({ pair, answer });
          return answer.promise;
        },
      },
      start,
    );
    const answer = (index: number, result: SavePairResult) => {
      const save = saves[index];
      if (!save) throw new Error(`no save ${index}`);
      save.answer.resolve(result);
    };
    return { chooser, shown, kept, saves, answer };
  }

  it('repaints and keeps the pair at once, before the save answers', async () => {
    const { chooser, shown, kept, saves, answer } = setup();
    const done = chooser.choose('plum');
    expect(shown).toEqual(['plum']);
    expect(kept).toEqual(['plum']);
    expect(saves.map((s) => s.pair)).toEqual(['plum']);
    answer(0, { ok: true, pair: 'plum' });
    expect(await done).toEqual({ ok: true, pair: 'plum' });
    expect(shown).toEqual(['plum']);
  });

  it('goes back to the pair before when the save fails', async () => {
    const { chooser, shown, kept, answer } = setup('lagoon');
    const done = chooser.choose('plum');
    answer(0, { ok: false, message: COLOUR_MESSAGES.failed });
    expect(await done).toEqual({ ok: false, message: COLOUR_MESSAGES.failed });
    expect(shown).toEqual(['plum', 'lagoon']);
    expect(kept).toEqual(['plum', 'lagoon']);
  });

  it('starts from Evergreen and goes back to the loaded household pair', async () => {
    const { chooser, shown, answer } = setup();
    expect(chooser.loaded('harbour')).toBe(true);
    const done = chooser.choose('midnight');
    answer(0, { ok: false, message: COLOUR_MESSAGES.failed });
    await done;
    expect(shown).toEqual(['midnight', 'harbour']);
    const second = setup();
    const again = second.chooser.choose('midnight');
    second.answer(0, { ok: false, message: COLOUR_MESSAGES.failed });
    await again;
    expect(second.shown).toEqual(['midnight', 'evergreen']);
  });

  it('does not let a load repaint while a choice is being saved', async () => {
    const { chooser, answer } = setup();
    const done = chooser.choose('plum');
    expect(chooser.loaded('evergreen')).toBe(false);
    answer(0, { ok: true, pair: 'plum' });
    await done;
    expect(chooser.loaded('plum')).toBe(true);
    expect(chooser.loaded('teal' as ColorPairName)).toBe(false);
  });

  it('ignores the answer to an older tap: the last tap wins on screen', async () => {
    const { chooser, shown, answer } = setup('evergreen');
    const first = chooser.choose('plum');
    const second = chooser.choose('lagoon');
    answer(0, { ok: false, message: COLOUR_MESSAGES.failed });
    expect(await first).toBeNull();
    expect(shown).toEqual(['plum', 'lagoon']);
    answer(1, { ok: true, pair: 'lagoon' });
    expect(await second).toEqual({ ok: true, pair: 'lagoon' });
    expect(shown).toEqual(['plum', 'lagoon']);
  });

  it('remembers a saved older tap as the pair to go back to', async () => {
    const { chooser, shown, answer } = setup('evergreen');
    const first = chooser.choose('plum');
    const second = chooser.choose('lagoon');
    answer(0, { ok: true, pair: 'plum' });
    await first;
    answer(1, { ok: false, message: COLOUR_MESSAGES.failed });
    await second;
    expect(shown).toEqual(['plum', 'lagoon', 'plum']);
  });

  it('shows what the database stored when it differs from the tap', async () => {
    const { chooser, shown, answer } = setup();
    const done = chooser.choose('plum');
    answer(0, { ok: true, pair: 'harbour' });
    await done;
    expect(shown).toEqual(['plum', 'harbour']);
  });

  it('does nothing for an unknown name', async () => {
    const { chooser, shown, saves } = setup();
    expect(await chooser.choose('teal' as ColorPairName)).toBeNull();
    expect(shown).toEqual([]);
    expect(saves).toEqual([]);
  });
});
