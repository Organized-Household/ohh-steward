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

  it('draws the browser icon as the roof and bars alone, filling the icon, in Evergreen colours', () => {
    const svg = readFileSync(new URL('favicon.svg', pub), 'utf8');
    expect(svg).not.toContain('<rect width="256" height="256"');
    expect(svg).toContain('scale(1.378)');
    const colours = [...new Set(svg.match(/#[0-9A-Fa-f]{6}/g))].sort();
    expect(colours).toEqual(['#4CB884', '#D9B65C']);
  });

  it('keeps scripts out of the SVG icon', () => {
    const svg = readFileSync(new URL('favicon.svg', pub), 'utf8');
    expect(svg).not.toMatch(/<script|onload=|foreignObject|href="http/i);
  });
});

// STEW-157: the header shows the app emblem, not the old "S" letter tile.
describe('web header emblem', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

  it('draws the roof and three bars from the theme colours', () => {
    const src = read('./brand-emblem.tsx');
    expect(src).toContain('fill="var(--ohh-dark)"');
    expect(src).toContain('stroke="var(--ohh-bg)"');
    expect(src.match(/fill="var\(--ohh-accent\)"/g)).toHaveLength(3);
    expect(src).toContain('aria-hidden="true"');
  });

  it('is used by the home and register headers, with no letter tile left', () => {
    for (const page of ['./home-content.tsx', './register/register-content.tsx']) {
      const src = read(page);
      expect(src, page).toContain('<BrandEmblem className={styles.mark} />');
      expect(src, page).not.toMatch(/aria-hidden="true">\s*S\s*<\/span>/);
    }
  });
});
