import { readFileSync, existsSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { COLOR_PAIR_NAMES, type ColorPairName } from '@ohh/shared';
import {
  BRAND_BACKGROUND,
  OHH_LOGO_ASPECT,
  SIGN_IN_LOGO_LABEL,
  SIGN_IN_LOGO_WIDTH,
  SIGN_IN_SQUARE_MAX,
  WORDMARK_ASPECT,
  brandImageFile,
  signInSquare,
} from './brand';

// DIP-STEW-150: the Evergreen app icon, splash and Sign in logo.
const root = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const appJson = JSON.parse(read('app.json')) as {
  expo: {
    icon?: string;
    android: { adaptiveIcon?: { foregroundImage: string; backgroundColor: string } };
    plugins: (string | [string, Record<string, unknown>])[];
  };
};
const pngSize = (path: string) => {
  const b = readFileSync(new URL(path, root));
  expect(b.subarray(1, 4).toString('latin1')).toBe('PNG');
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
};


/**
 * The box around a PNG's visible pixels (alpha > 0), for 8-bit RGBA, non-interlaced files. No
 * dependency: the image is inflated and unfiltered here (PNG spec filters 0 to 4).
 */
const visibleBox = (path: string) => {
  const b = readFileSync(new URL(path, root));
  const width = b.readUInt32BE(16);
  const height = b.readUInt32BE(20);
  expect([b[24], b[25], b[28]]).toEqual([8, 6, 0]); // bit depth 8, RGBA, not interlaced
  const parts: Buffer[] = [];
  for (let at = 8; at < b.length; ) {
    const length = b.readUInt32BE(at);
    if (b.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(b.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const stride = width * 4;
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)] ?? 0;
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x] ?? 0;
      const left = x >= 4 ? (pixels[y * stride + x - 4] ?? 0) : 0;
      const up = y > 0 ? (pixels[(y - 1) * stride + x] ?? 0) : 0;
      const upLeft = x >= 4 && y > 0 ? (pixels[(y - 1) * stride + x - 4] ?? 0) : 0;
      const paeth = () => {
        const p = left + up - upLeft;
        const [pa, pb, pc] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - upLeft)];
        return pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      };
      const add = [0, left, up, (left + up) >> 1, paeth()][filter] ?? 0;
      pixels[y * stride + x] = (v + add) & 0xff;
    }
  }
  let [x0, y0, x1, y1] = [width, height, -1, -1];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if ((pixels[y * stride + x * 4 + 3] ?? 0) > 0) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  return { width, height, boxWidth: x1 - x0 + 1, boxHeight: y1 - y0 + 1 };
};

describe('app icon and splash (D-1, D-2)', () => {
  it('uses the Evergreen icon on both phones', () => {
    expect(appJson.expo.icon).toBe('./assets/icon.png');
    expect(pngSize('assets/icon.png')).toEqual({ width: 1024, height: 1024 });
    expect(appJson.expo.android.adaptiveIcon).toEqual({
      foregroundImage: './assets/adaptive-foreground.png',
      backgroundColor: BRAND_BACKGROUND,
    });
    expect(existsSync(new URL('assets/adaptive-foreground.png', root))).toBe(true);
  });

  // DIP-STEW-150-wordmark W-4: the splash shows the Evergreen Steward wordmark (was the OHh logo).
  it('shows the Evergreen Steward wordmark on Evergreen while the app opens', () => {
    const splash = appJson.expo.plugins.find((p) => Array.isArray(p) && p[0] === 'expo-splash-screen');
    expect(splash).toEqual([
      'expo-splash-screen',
      { backgroundColor: BRAND_BACKGROUND, image: './assets/splash-logo.png', imageWidth: 200, resizeMode: 'contain' },
    ]);
    expect(pngSize('assets/splash-logo.png').width).toBeGreaterThanOrEqual(600);
    const splashBytes = readFileSync(new URL('assets/splash-logo.png', root));
    expect(splashBytes.equals(readFileSync(new URL(`assets/${brandImageFile('evergreen', 'wordmark')}`, root)))).toBe(true);
  });

  it('adds only the splash as a new native module', () => {
    const names = appJson.expo.plugins.map((p) => (Array.isArray(p) ? p[0] : p));
    expect(names).toEqual(['expo-router', 'expo-notifications', 'expo-local-authentication', 'expo-splash-screen']);
  });
});

// DIP-STEW-150-wordmark W-2: the Sign in block shows the Steward wordmark on a square in the pair's
// dark colour (was the wide OHh logo up to 280 wide, D-3).
describe('Sign in wordmark square (D-3, wordmark W-2)', () => {
  it('is a square up to 220 wide that fits the whole wordmark inside its padding', () => {
    const big = signInSquare(390);
    expect(big.side).toBe(SIGN_IN_SQUARE_MAX);
    expect(big.image.height).toBe(big.side - 2 * big.padding);
    expect(big.image.width).toBeLessThan(big.image.height);
    expect(Math.abs(big.image.width / big.image.height - WORDMARK_ASPECT)).toBeLessThan(0.01);
    expect(signInSquare(240).side).toBe(192);
  });

  it('shows the pair’s wordmark on the theme’s dark colour, named for screen readers', () => {
    const block = read('components/PoweredByBlock.tsx');
    expect(block).toContain('source={BRAND_IMAGES[pair].wordmark}');
    expect(block).toContain('backgroundColor: colors.dark');
    expect(block).toContain('width: square.side');
    expect(block).toContain('height: square.side');
    expect(block).toContain('accessibilityLabel={SIGN_IN_LOGO_LABEL}');
    expect(block).toContain('Powered by:');
    expect(block).not.toContain('APP_NAME');
    expect(block).not.toMatch(/#[0-9A-Fa-f]{6}/);
    expect(SIGN_IN_LOGO_LABEL).toBe('OHh Steward');
  });
});

describe('logos in each colour pair (D-6)', () => {
  it('has a logo, an emblem and a wordmark for each of the five pairs', () => {
    for (const pair of COLOR_PAIR_NAMES) {
      const logo = pngSize(`assets/${brandImageFile(pair, 'logo')}`);
      expect(logo.width).toBeGreaterThanOrEqual(SIGN_IN_LOGO_WIDTH * 3);
      expect(Math.abs(logo.width / logo.height - OHH_LOGO_ASPECT)).toBeLessThan(0.01);
      expect(pngSize(`assets/${brandImageFile(pair, 'emblem')}`)).toEqual({ width: 192, height: 192 });
      // DIP-STEW-150-wordmark W-1: sharp at three times the square's size, in the wordmark's shape.
      const wordmark = pngSize(`assets/${brandImageFile(pair, 'wordmark')}`);
      expect(wordmark.height).toBeGreaterThanOrEqual(SIGN_IN_SQUARE_MAX * 3);
      expect(Math.abs(wordmark.width / wordmark.height - WORDMARK_ASPECT)).toBeLessThan(0.01);
    }
  });

  it('names each pair’s own files, and Evergreen for anything unknown', () => {
    expect(brandImageFile('harbour', 'logo')).toBe('brand/harbour-logo.png');
    expect(brandImageFile('midnight', 'emblem')).toBe('brand/midnight-emblem.png');
    expect(brandImageFile('neon' as ColorPairName, 'logo')).toBe('brand/evergreen-logo.png');
  });

  it('bundles exactly those files for each pair', () => {
    const map = read('components/brand-images.ts');
    for (const pair of COLOR_PAIR_NAMES) {
      for (const image of ['logo', 'emblem', 'wordmark'] as const) {
        expect(map).toContain(`from '../assets/${brandImageFile(pair, image)}'`);
      }
      const name = pair.toUpperCase();
      expect(map).toMatch(new RegExp(`\\b${pair}: \\{ logo: ${name}_LOGO, emblem: ${name}_EMBLEM, wordmark: ${name}_WORDMARK \\}`));
    }
  });

  it('follows the pair on screen: the person’s own, or before sign-in the last one this phone showed', () => {
    for (const file of ['components/PoweredByBlock.tsx', 'components/FamilyBanner.tsx']) {
      const text = read(file);
      expect(text).toMatch(/const \{ pair \} = useColourPair\(\);/);
      expect(text).toMatch(/BRAND_IMAGES\[pair\]\.(logo|emblem|wordmark)/);
    }
    // The provider opens in the kept pair (Evergreen when none) and follows my_person() once signed in.
    const provider = read('components/ColourPairProvider.tsx');
    expect(provider).toMatch(/useState<ColorPairName>\(DEFAULT_COLOR_PAIR\)/);
    expect(provider).toMatch(/readLastPair\(storage\)/);
    expect(provider).toMatch(/loadMyPair\(client\)/);
  });

  it('keeps the app icon and splash Evergreen', () => {
    expect(BRAND_BACKGROUND).toBe('#173F33');
    expect(appJson.expo.android.adaptiveIcon?.backgroundColor).toBe(BRAND_BACKGROUND);
  });
});

describe('Home emblem is the whole square icon (fix: emblem cut off, Dec 14)', () => {
  // Joseph, Dec 14: the Home banner showed only a thin top strip of the icon. The emblem files held
  // only the top quarter of the icon. Each must show the whole icon, filling its square.
  it.each(COLOR_PAIR_NAMES)('%s emblem shows the whole icon, as tall as it is wide', (pair) => {
    const box = visibleBox(`assets/${brandImageFile(pair, 'emblem')}`);
    expect(box.width).toBe(box.height);
    expect(box.boxWidth / box.width).toBeGreaterThan(0.9);
    expect(box.boxHeight / box.height).toBeGreaterThan(0.9);
    expect(Math.abs(box.boxWidth - box.boxHeight)).toBeLessThanOrEqual(2);
  });

  it.each(COLOR_PAIR_NAMES)('%s Sign in logo shows its whole artwork', (pair) => {
    const box = visibleBox(`assets/${brandImageFile(pair, 'logo')}`);
    expect(box.boxWidth / box.width).toBeGreaterThan(0.8);
    expect(box.boxHeight / box.height).toBeGreaterThan(0.8);
  });

  // DIP-STEW-150-wordmark W-1: the cropped wordmark keeps all of its artwork, edge to edge.
  it.each(COLOR_PAIR_NAMES)('%s wordmark shows its whole artwork', (pair) => {
    const box = visibleBox(`assets/${brandImageFile(pair, 'wordmark')}`);
    expect(box.boxWidth).toBe(box.width);
    expect(box.boxHeight).toBe(box.height);
  });

  it('the banner draws the emblem in a square box that fits the whole image', () => {
    const banner = readFileSync(new URL('components/FamilyBanner.tsx', root), 'utf8');
    const image = banner.slice(banner.indexOf('source={BRAND_IMAGES[pair].emblem}'));
    const style = image.slice(0, image.indexOf('/>'));
    expect(style).toContain('resizeMode="contain"');
    const size = style.match(/width: (\d+), height: (\d+)/);
    expect(size?.[1]).toBe(size?.[2]);
  });
});
