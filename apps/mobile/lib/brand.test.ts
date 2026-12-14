import { readFileSync, existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BRAND_BACKGROUND, OHH_LOGO_ASPECT, SIGN_IN_LOGO_LABEL, SIGN_IN_LOGO_WIDTH, signInLogoSize } from './brand';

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
    const { width, height } = pngSize('assets/ohh-logo.png');
    expect(width).toBeGreaterThanOrEqual(SIGN_IN_LOGO_WIDTH * 3);
    expect(Math.abs(width / height - OHH_LOGO_ASPECT)).toBeLessThan(0.01);
  });

  it('replaces the wordmark with the logo image, named for screen readers', () => {
    const block = read('components/PoweredByBlock.tsx');
    expect(block).toContain("from '../assets/ohh-logo.png'");
    expect(block).toContain('accessibilityLabel={SIGN_IN_LOGO_LABEL}');
    expect(block).toContain('Powered by:');
    expect(block).not.toContain('APP_NAME');
    expect(SIGN_IN_LOGO_LABEL).toBe('OHh Steward');
  });

  it('uses the square Steward icon as the banner emblem', () => {
    expect(pngSize('assets/steward-logo.png')).toEqual({ width: 192, height: 192 });
  });
});
