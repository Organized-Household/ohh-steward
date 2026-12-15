import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import PrivacyPage, { metadata } from './page';
import { PRIVACY_INTRO, PRIVACY_SECTIONS } from './privacy-content';

// STEW-154: the public privacy policy for TestFlight external testing.
const html = renderToStaticMarkup(createElement(PrivacyPage));
const text = html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ');
const css = readFileSync(new URL('./privacy.module.css', import.meta.url), 'utf8');
const pageSource = readFileSync(new URL('./page.tsx', import.meta.url), 'utf8');

describe('privacy policy page (STEW-154)', () => {
  it('has its own title and one main heading', () => {
    expect(metadata.title).toBe('Privacy policy · Steward');
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(text).toContain('Privacy policy');
  });

  it('says it is the testing-period policy, pending the lawyer’s review', () => {
    expect(text).toContain('Testing version');
    expect(text).toContain('A lawyer is still reviewing how Steward handles children’s information');
  });

  it('shows every section', () => {
    for (const line of PRIVACY_INTRO) expect(text).toContain(line);
    for (const section of PRIVACY_SECTIONS) {
      expect(text).toContain(section.title);
      for (const line of [...(section.paragraphs ?? []), ...(section.points ?? [])]) expect(text).toContain(line);
    }
  });

  it('states the product’s privacy choices', () => {
    expect(text).toContain('birth month and year, never the day');
    expect(text).toContain('confirmed they are 18 or older');
    expect(text).toContain('never asks for a push token');
    expect(text).toContain('United States (Oregon)');
    expect(text).toContain('Settings and choose Delete account');
    expect(text).toContain('Contact us');
  });

  it('needs no sign-in, settings or forms', () => {
    expect(html).not.toMatch(/<form|<input/);
    expect(pageSource).not.toMatch(/webConfig|serverSupabase|dynamic/);
    expect(metadata.robots).toBeUndefined();
  });

  it('uses colours only through the theme variables', () => {
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
    expect(css).toContain('var(--ohh-ink)');
  });
});
