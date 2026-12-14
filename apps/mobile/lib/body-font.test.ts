import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { BODY_FONT_NAMES, bodyFontFamilies, type BodyFontName } from '@ohh/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  BODY_FONT_WORDS,
  FONT_MESSAGES,
  FONT_STORAGE_KEY,
  FONT_TEXT,
  createFontChooser,
  keepLastFont,
  loadMyBodyFont,
  readLastFont,
  saveMyBodyFont,
  type SaveFontResult,
} from './body-font';
import type { RpcClient } from './idle-settings';

const ROOT = join(__dirname, '..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');

function rpcClient(answer: { data: unknown; error: { code?: string } | null } | Error) {
  const rpc = vi.fn(async () => {
    if (answer instanceof Error) throw answer;
    return answer;
  });
  return { client: { rpc } as unknown as RpcClient, rpc };
}

function sourceFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir)).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(join(ROOT, path)).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('the six fonts', () => {
  it('has a name and words for every font', () => {
    for (const name of BODY_FONT_NAMES) {
      expect(BODY_FONT_WORDS[name].name).toBeTruthy();
      expect(BODY_FONT_WORDS[name].description).toBeTruthy();
    }
    expect(BODY_FONT_WORDS.atkinson.name).toBe('Atkinson Hyperlegible');
    expect(Object.keys(BODY_FONT_WORDS).sort()).toEqual([...BODY_FONT_NAMES].sort());
  });

  it('bundles a file for every family name the app can ask for (AC4)', () => {
    const files = read('components/font-files.ts');
    for (const name of BODY_FONT_NAMES) {
      for (const family of new Set(Object.values(bodyFontFamilies[name]))) {
        expect(files).toContain(`${family},`);
        expect(files).toMatch(new RegExp(`import \\{ ${family} \\} from '@expo-google-fonts/[a-z-]+/\\w+';`));
      }
    }
  });

  it('imports only the weights it uses, never a whole font package', () => {
    const files = read('components/font-files.ts');
    expect(files).not.toMatch(/from '@expo-google-fonts\/[a-z-]+';/);
    expect(files).not.toMatch(/Italic/);
  });

  it('leaves no text on a fixed font: nothing reads nativeFontFamilies directly', () => {
    const offenders = [...sourceFiles('app'), ...sourceFiles('components'), ...sourceFiles('lib')].filter((path) =>
      read(path).includes('nativeFontFamilies'),
    );
    expect(offenders).toEqual([]);
  });

  it('wraps the footer and every screen in BodyFontProvider, inside the colours', () => {
    const layout = read('app/_layout.tsx');
    expect(layout.indexOf('<ColourPairProvider>')).toBeLessThan(layout.indexOf('<BodyFontProvider>'));
    expect(layout.indexOf('<BodyFontProvider>')).toBeLessThan(layout.indexOf('<WithFooter>'));
    expect(layout.indexOf('</WithFooter>')).toBeLessThan(layout.indexOf('</BodyFontProvider>'));
  });

  it('shows the Font section in Settings, inside the shell, for everyone', () => {
    const settings = read('app/(app)/settings.tsx');
    expect(settings).toContain('<ShellPage title="Preferences"');
    expect(settings).toMatch(/\n {6}<FontSection \/>\n/);
  });

  it('previews with fixed sample text, never household data (build note 3)', () => {
    expect(FONT_TEXT.previewSample).toBe('Left to spend this month: $642 of $2,400');
    const section = read('components/FontSection.tsx');
    expect(section).toContain('FONT_TEXT.previewSample');
    expect(section).not.toMatch(/\.from\(|\.rpc\(|useAuth|household/);
  });
});

describe('loadMyBodyFont', () => {
  it('reads body_font from my_person', async () => {
    const { client, rpc } = rpcClient({ data: [{ display_name: 'Dana', body_font: 'nunito' }], error: null });
    await expect(loadMyBodyFont(client)).resolves.toBe('nunito');
    expect(rpc).toHaveBeenCalledWith('my_person');
  });

  it('gives null for an unknown name, no row, several rows, an error or a throw', async () => {
    for (const answer of [
      { data: [{ body_font: 'comic' }], error: null },
      { data: [{ display_name: 'Dana' }], error: null },
      { data: [], error: null },
      { data: [{ body_font: 'lato' }, { body_font: 'lato' }], error: null },
      { data: null, error: { code: '42501' } },
      { data: 'lato', error: null },
      { data: [null], error: null },
    ]) {
      await expect(loadMyBodyFont(rpcClient(answer).client)).resolves.toBeNull();
    }
    await expect(loadMyBodyFont(rpcClient(new Error('offline')).client)).resolves.toBeNull();
  });
});

describe('the font kept on the phone', () => {
  it('reads a known font under its key', async () => {
    const getItem = vi.fn(async () => 'roboto');
    await expect(readLastFont({ getItem })).resolves.toBe('roboto');
    expect(getItem).toHaveBeenCalledWith(FONT_STORAGE_KEY);
    expect(FONT_STORAGE_KEY).toMatch(/^[A-Za-z0-9._-]+$/);
  });

  it('gives null for an unknown value or a failing store', async () => {
    await expect(readLastFont({ getItem: async () => 'Comic Sans' })).resolves.toBeNull();
    await expect(readLastFont({ getItem: async () => null })).resolves.toBeNull();
    await expect(readLastFont({ getItem: async () => Promise.reject(new Error('locked')) })).resolves.toBeNull();
  });

  it('keeps a known font, never an unknown one, and swallows a store failure', async () => {
    const setItem = vi.fn(async () => undefined);
    await keepLastFont({ setItem }, 'lato');
    await keepLastFont({ setItem }, 'comic' as BodyFontName);
    expect(setItem.mock.calls).toEqual([[FONT_STORAGE_KEY, 'lato']]);
    await expect(keepLastFont({ setItem: async () => Promise.reject(new Error('full')) }, 'lato')).resolves.toBeUndefined();
  });
});

describe('saveMyBodyFont', () => {
  it('calls set_my_body_font and returns the stored font', async () => {
    const { client, rpc } = rpcClient({ data: 'atkinson', error: null });
    await expect(saveMyBodyFont(client, 'atkinson')).resolves.toEqual({ ok: true, font: 'atkinson' });
    expect(rpc).toHaveBeenCalledWith('set_my_body_font', { p_font: 'atkinson' });
  });

  it('fails plainly on an error, an odd answer or a throw, and never sends an unknown name', async () => {
    const failed = { ok: false, message: FONT_MESSAGES.failed };
    await expect(saveMyBodyFont(rpcClient({ data: null, error: { code: '42501' } }).client, 'lato')).resolves.toEqual(failed);
    await expect(saveMyBodyFont(rpcClient({ data: 'comic', error: null }).client, 'lato')).resolves.toEqual(failed);
    await expect(saveMyBodyFont(rpcClient(new Error('offline')).client, 'lato')).resolves.toEqual(failed);
    const { client, rpc } = rpcClient({ data: 'lato', error: null });
    await expect(saveMyBodyFont(client, 'comic' as BodyFontName)).resolves.toEqual(failed);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('createFontChooser', () => {
  function setup(opts: { load?: (font: BodyFontName) => Promise<boolean>; save?: (font: BodyFontName) => Promise<SaveFontResult> } = {}) {
    const shown: BodyFontName[] = [];
    const kept: BodyFontName[] = [];
    const load = vi.fn(opts.load ?? (async () => true));
    const save = vi.fn(opts.save ?? (async (font: BodyFontName) => ({ ok: true as const, font })));
    const chooser = createFontChooser({ load, apply: (font) => shown.push(font), keep: (font) => kept.push(font), save });
    return { chooser, shown, kept, load, save };
  }

  it('loads the files, then redraws and keeps the font before the save answers', async () => {
    let answer: (value: SaveFontResult) => void = () => undefined;
    const { chooser, shown, kept, load } = setup({ save: () => new Promise((resolve) => (answer = resolve)) });
    const done = chooser.choose('nunito');
    await vi.waitFor(() => expect(shown).toEqual(['nunito']));
    expect(load).toHaveBeenCalledWith('nunito');
    expect(kept).toEqual(['nunito']);
    answer({ ok: true, font: 'nunito' });
    await expect(done).resolves.toEqual({ ok: true, font: 'nunito' });
    expect(shown).toEqual(['nunito']);
  });

  it('changes nothing when the font fails to load', async () => {
    const { chooser, shown, kept, save } = setup({ load: async () => false });
    await expect(chooser.choose('roboto')).resolves.toEqual({ ok: false, message: FONT_MESSAGES.loadFailed });
    expect(shown).toEqual([]);
    expect(kept).toEqual([]);
    expect(save).not.toHaveBeenCalled();
  });

  it('goes back to Inter at first, or to the font my_person gave, when the save fails', async () => {
    const failed = { ok: false as const, message: FONT_MESSAGES.failed };
    const first = setup({ save: async () => failed });
    await first.chooser.choose('lato');
    expect(first.shown).toEqual(['lato', 'inter']);
    expect(first.kept).toEqual(['lato', 'inter']);

    const second = setup({ save: async () => failed });
    expect(second.chooser.loaded('atkinson')).toBe(true);
    await second.chooser.choose('lato');
    expect(second.shown).toEqual(['lato', 'atkinson']);
  });

  it('does not let a my_person read redraw while a choice is under way', async () => {
    let answer: (value: SaveFontResult) => void = () => undefined;
    const { chooser, save } = setup({ save: () => new Promise((resolve) => (answer = resolve)) });
    const done = chooser.choose('roboto');
    expect(chooser.loaded('lato')).toBe(false);
    await vi.waitFor(() => expect(save).toHaveBeenCalled());
    expect(chooser.loaded('lato')).toBe(false);
    answer({ ok: true, font: 'roboto' });
    await done;
    expect(chooser.loaded('lato')).toBe(true);
  });

  it('ignores the answer to an older tap: the last tap wins on screen', async () => {
    const answers: Array<(value: SaveFontResult) => void> = [];
    const { chooser, shown } = setup({ save: () => new Promise((resolve) => answers.push(resolve)) });
    const first = chooser.choose('roboto');
    await vi.waitFor(() => expect(answers.length).toBe(1));
    const second = chooser.choose('nunito');
    await vi.waitFor(() => expect(answers.length).toBe(2));
    answers[1]!({ ok: true, font: 'nunito' });
    answers[0]!({ ok: false, message: FONT_MESSAGES.failed });
    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toEqual({ ok: true, font: 'nunito' });
    expect(shown).toEqual(['roboto', 'nunito']);
  });

  it('ignores a slow load once a newer tap has come', async () => {
    let finishLoad: (ok: boolean) => void = () => undefined;
    let calls = 0;
    const { chooser, shown } = setup({
      load: (font) => (++calls === 1 ? new Promise((resolve) => (finishLoad = resolve)) : Promise.resolve(BODY_FONT_NAMES.includes(font))),
    });
    const slow = chooser.choose('atkinson');
    await chooser.choose('lato');
    finishLoad(true);
    await expect(slow).resolves.toBeNull();
    expect(shown).toEqual(['lato']);
  });

  it('does nothing for an unknown name', async () => {
    const { chooser, shown, load } = setup();
    await expect(chooser.choose('comic' as BodyFontName)).resolves.toBeNull();
    expect(chooser.loaded('comic' as BodyFontName)).toBe(false);
    expect(shown).toEqual([]);
    expect(load).not.toHaveBeenCalled();
  });
});
