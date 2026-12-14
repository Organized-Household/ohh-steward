import { describe, expect, it } from 'vitest';
import { bannerContent } from './banner';
import { aliasFrom } from './household';

// DIP-UX1 D-4 and DIP-UX3 D-4: the banner's lines. The emblem is always the Steward logo for now,
// so the content holds no emblem letter.
describe('bannerContent', () => {
  it('shows nothing while loading', () => {
    expect(bannerContent(null)).toEqual({ title: '', poweredBy: false });
  });

  it('shows the family name with "Powered by Steward"', () => {
    expect(bannerContent({ status: 'ok', alias: 'The Rivera Family' })).toEqual({
      title: 'The Rivera Family',
      poweredBy: true,
    });
  });

  it('names the app, with no "Powered by" line, when there is no household name', () => {
    expect(bannerContent({ status: 'none' })).toEqual({ title: 'OHh Steward', poweredBy: false });
  });

  it('holds no emblem letter (the logo is the emblem)', () => {
    expect(Object.keys(bannerContent({ status: 'ok', alias: 'Rivera' })).sort()).toEqual(['poweredBy', 'title']);
  });
});

// DIP-UX2 D-5: the title follows the nickname.
describe('bannerContent with a nickname', () => {
  it('uses the nickname', () => {
    expect(bannerContent(aliasFrom({ name: 'Punzalan', nickname: 'Saving Punzalans', plan: 'family' }))).toEqual({
      title: 'Saving Punzalans',
      poweredBy: true,
    });
  });
});
