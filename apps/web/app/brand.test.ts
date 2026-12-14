import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { metadata } from './layout';

// DIP-STEW-150 D-4: the Evergreen Steward icon on the web.
const pub = new URL('../public/', import.meta.url);

describe('web icons and manifest', () => {
  it('lists the icons and the manifest in the page head', () => {
    expect(metadata.icons).toEqual({
      icon: [
        { url: '/favicon.ico', sizes: 'any' },
        { url: '/favicon.svg', type: 'image/svg+xml' },
      ],
      apple: '/apple-touch-icon.png',
    });
    expect(metadata.manifest).toBe('/site.webmanifest');
  });

  it('ships every file the head and manifest name', () => {
    for (const f of ['favicon.ico', 'favicon.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png']) {
      expect(existsSync(new URL(f, pub)), f).toBe(true);
    }
  });

  it('names the app and uses Evergreen in the manifest', () => {
    const m = JSON.parse(readFileSync(new URL('site.webmanifest', pub), 'utf8'));
    expect(m).toMatchObject({ name: 'OHh Steward', short_name: 'Steward', theme_color: '#173F33', background_color: '#173F33', display: 'standalone' });
    expect(m.icons.map((i: { src: string }) => i.src)).toEqual(['/icon-192.png', '/icon-512.png']);
  });

  it('keeps scripts out of the SVG icon', () => {
    const svg = readFileSync(new URL('favicon.svg', pub), 'utf8');
    expect(svg).not.toMatch(/<script|onload=|foreignObject|href="http/i);
  });
});
