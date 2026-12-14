import { readFileSync, existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COLOR_PAIR_NAMES, type ColorPairName } from '@ohh/shared';
import { BRAND_BACKGROUND, OHH_LOGO_ASPECT, SIGN_IN_LOGO_LABEL, SIGN_IN_LOGO_WIDTH, brandImageFile, signInLogoSize } from './brand';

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

  it('shows the light OHh logo on Evergreen while the app opens', () => {
    const splash = appJson.expo.plugins.find((p) => Array.isArray(p) && p[0] === 'expo-splash-screen');
    expect(splash).toEqual([
      'expo-splash-screen',
      { backgroundColor: BRAND_BACKGROUND, image: './assets/splash-logo.png', imageWidth: 200, resizeMode: 'contain' },
    ]);
    expect(pngSize('assets/splash-logo.png').width).toBeGreaterThanOrEqual(600);
  });

  it('adds only the splash as a new native module', () => {
    const names = appJson.expo.plugins.map((p) => (Array.isArray(p) ? p[0] : p));
    expect(names).toEqual(['expo-router', 'expo-notifications', 'expo-local-authentication', 'expo-splash-screen']);
  });
});

describe('Sign in logo (D-3)', () => {
  it('sits centred up to 280 wide, like FlockPulse, in the logo shape', () => {
    expect(signInLogoSize(390)).toEqual({ width: SIGN_IN_LOGO_WIDTH, height: Math.round(280 / OHH_LOGO_ASPECT) });
    expect(signInLogoSize(300).width).toBe(252);
  });

  it('replaces the wordmark with the logo image, named for screen readers', () => {
    const block = read('components/PoweredByBlock.tsx');
    expect(block).toContain('source={BRAND_IMAGES[pair].logo}');
    expect(block).toContain('accessibilityLabel={SIGN_IN_LOGO_LABEL}');
    expect(block).toContain('Powered by:');
    expect(block).not.toContain('APP_NAME');
    expect(SIGN_IN_LOGO_LABEL).toBe('OHh Steward');
  });
});

describe('logos in each colour pair (D-6)', () => {
  it('has a logo and an emblem for each of the five pairs', () => {
    for (const pair of COLOR_PAIR_NAMES) {
      const logo = pngSize(`assets/${brandImageFile(pair, 'logo')}`);
      expect(logo.width).toBeGreaterThanOrEqual(SIGN_IN_LOGO_WIDTH * 3);
      expect(Math.abs(logo.width / logo.height - OHH_LOGO_ASPECT)).toBeLessThan(0.01);
      expect(pngSize(`assets/${brandImageFile(pair, 'emblem')}`)).toEqual({ width: 192, height: 192 });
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
      for (const image of ['logo', 'emblem'] as const) {
        expect(map).toContain(`from '../assets/${brandImageFile(pair, image)}'`);
      }
      expect(map).toMatch(new RegExp(`\\b${pair}: \\{ logo: ${pair.toUpperCase()}_LOGO, emblem: ${pair.toUpperCase()}_EMBLEM \\}`));
    }
  });

  it('follows the pair on screen: the person’s own, or before sign-in the last one this phone showed', () => {
    for (const file of ['components/PoweredByBlock.tsx', 'components/FamilyBanner.tsx']) {
      const text = read(file);
      expect(text).toMatch(/const \{ pair \} = useColourPair\(\);/);
      expect(text).toMatch(/BRAND_IMAGES\[pair\]\.(logo|emblem)/);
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
