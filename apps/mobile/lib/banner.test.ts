import { describe, expect, it } from 'vitest';
import { bannerContent, emblemLetter } from './banner';
import { aliasFrom } from './household';

// DIP-UX1 D-4: the emblem placeholder and the banner's lines.
describe('emblemLetter', () => {
  it('is the first letter, upper case', () => {
    expect(emblemLetter('rivera')).toBe('R');
    expect(emblemLetter('Élan house')).toBe('É');
  });

  it('skips leading spaces', () => {
    expect(emblemLetter('  punzalan')).toBe('P');
  });

  it('keeps an emoji whole', () => {
    expect(emblemLetter('🌲 Pines')).toBe('🌲');
  });

  it('is "O" when there is nothing to show', () => {
    expect(emblemLetter('   ')).toBe('O');
  });
});

describe('bannerContent', () => {
  it('shows nothing while loading', () => {
    expect(bannerContent(null)).toEqual({ title: '', emblemLetter: '', poweredBy: false });
  });

  it('shows the family name with "Powered by Steward"', () => {
    expect(bannerContent({ status: 'ok', alias: 'The Rivera Family' })).toEqual({
      title: 'The Rivera Family',
      emblemLetter: 'T',
      poweredBy: true,
    });
  });

  it('names the app, with no "Powered by" line, when there is no household name', () => {
    expect(bannerContent({ status: 'none' })).toEqual({ title: 'OHh Steward', emblemLetter: 'O', poweredBy: false });
  });
});

// DIP-UX2 D-5: the emblem follows the title, so a nickname gives its own letter.
describe('bannerContent with a nickname', () => {
  it('uses the nickname\'s first letter', () => {
    expect(bannerContent(aliasFrom({ name: 'Punzalan', nickname: 'Saving Punzalans' }))).toEqual({
      title: 'Saving Punzalans',
      emblemLetter: 'S',
      poweredBy: true,
    });
  });
});
