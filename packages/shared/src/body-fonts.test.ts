import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BODY_FONT_NAMES,
  DEFAULT_BODY_FONT,
  bodyFontFamilies,
  isBodyFont,
  nativeFontFamilies,
  nativeFontFamiliesFor,
  themeColors,
  typeScale,
} from './tokens';
import { textSpec } from './ui/specs';
import { nativeText } from './ui/style-native';

const MIGRATION = join(__dirname, '..', '..', '..', 'supabase', 'migrations', '20261215030000_person_body_font.sql');

describe('body fonts (S1.7)', () => {
  it('offers the six fonts, Inter first and by default', () => {
    expect(BODY_FONT_NAMES).toEqual(['inter', 'roboto', 'open_sans', 'lato', 'nunito', 'atkinson']);
    expect(DEFAULT_BODY_FONT).toBe('inter');
  });

  it('resolves every weight the app asks for, for every font (AC4)', () => {
    const bodyWeights = new Set(
      Object.values(typeScale)
        .filter((style) => style.font === 'body')
        .map((style) => style.weight),
    );
    for (const name of BODY_FONT_NAMES) {
      for (const weight of [400, 500, 600] as const) expect(bodyFontFamilies[name][weight]).toMatch(/^\w+_\d{3}\w+$/);
      for (const style of Object.values(typeScale)) {
        expect(nativeFontFamiliesFor(name)[style.font][style.weight]).toBeTruthy();
      }
      for (const weight of bodyWeights) expect(bodyFontFamilies[name][weight]).toBeTruthy();
    }
  });

  it('keeps Inter as today and headings in Fraunces for every font (B-2 (a))', () => {
    expect(bodyFontFamilies.inter).toEqual(nativeFontFamilies.body);
    for (const name of BODY_FONT_NAMES) expect(nativeFontFamiliesFor(name).display).toEqual(nativeFontFamilies.display);
  });

  it('uses Lato\'s nearest weights and Atkinson Hyperlegible Next (B-3 (a))', () => {
    expect(bodyFontFamilies.lato).toEqual({ 400: 'Lato_400Regular', 500: 'Lato_400Regular', 600: 'Lato_700Bold' });
    expect(Object.values(bodyFontFamilies.atkinson).every((family) => family.startsWith('AtkinsonHyperlegibleNext_'))).toBe(true);
  });

  it('draws text in the chosen body font and headings in Fraunces', () => {
    for (const name of BODY_FONT_NAMES) {
      expect(nativeText(textSpec('body'), themeColors(), name).fontFamily).toBe(bodyFontFamilies[name][400]);
      expect(nativeText(textSpec('button'), themeColors(), name).fontFamily).toBe(bodyFontFamilies[name][600]);
      expect(nativeText(textSpec('title'), themeColors(), name).fontFamily).toBe('Fraunces_600SemiBold');
    }
    expect(nativeText(textSpec('body'), themeColors()).fontFamily).toBe('Inter_400Regular');
  });

  it('accepts only the six names', () => {
    for (const name of BODY_FONT_NAMES) expect(isBodyFont(name)).toBe(true);
    for (const value of ['Inter', 'comic', '', null, undefined, 3, 'atkinson ']) expect(isBodyFont(value)).toBe(false);
  });

  it('matches the database check and function (the migration lists the same six names)', () => {
    const sql = readFileSync(MIGRATION, 'utf8');
    const lists = [...sql.matchAll(/in \(('[a-z_]+'(?:, '[a-z_]+')*)\)/g)].map((match) =>
      match[1]!.split(', ').map((quoted) => quoted.slice(1, -1)),
    );
    expect(lists.length).toBe(2);
    for (const list of lists) expect(list).toEqual([...BODY_FONT_NAMES]);
    expect(sql).toContain("default 'inter'");
  });
});
