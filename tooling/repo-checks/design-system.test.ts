import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { COLOR_PAIR_NAMES, colorPairs, sharedColors } from '../../packages/shared/src/tokens';

// S1.4 (DIP-S1.4): the design tokens match the owner's design direction, colours stay behind tokens,
// and nothing turns off text scaling or crosses the web/phone line.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file: string) => readFileSync(path.join(repoRoot, file), 'utf8');
const DIRECTION = 'documentation/design/DESIGN_DIRECTION.md';

function filesUnder(dir: string): string[] {
  if (!existsSync(path.join(repoRoot, dir))) return [];
  return readdirSync(path.join(repoRoot, dir)).flatMap((name) => {
    if (name === 'node_modules' || name === 'dist' || name === '.next' || name === '.expo') return [];
    const rel = path.join(dir, name);
    return statSync(path.join(repoRoot, rel)).isDirectory() ? filesUnder(rel) : [rel];
  });
}

const sourceFiles = (dir: string) => filesUnder(dir).filter((file) => /\.(ts|tsx)$/.test(file) && !/\.test\.tsx?$/.test(file));
const SCREEN_CODE = [...sourceFiles('packages/shared/src/ui'), ...sourceFiles('apps/web/app'), ...sourceFiles('apps/mobile/app'), ...sourceFiles('apps/mobile/components')];
const HEX = /#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/;

// The table rows of DESIGN_DIRECTION.md: `token` | use | five pair values.
function directionTable(): Record<string, string[]> {
  const rows: Record<string, string[]> = {};
  for (const line of read(DIRECTION).split('\n')) {
    const cells = line.split('|').map((cell) => cell.trim());
    const token = cells[1]?.match(/^`(\w+)`$/)?.[1];
    if (!token) continue;
    rows[token] = cells.slice(2, -1).map((cell) => cell.match(/#[0-9A-F]{6}/)?.[0] ?? cell);
  }
  return rows;
}

describe('design tokens match DESIGN_DIRECTION.md (S1.4 TC-1.4-1, adapted)', () => {
  const table = directionTable();

  it.each(Object.keys(colorPairs.evergreen))('%s has the documented value in every pair', (token) => {
    const documented = table[token];
    expect(documented, token).toBeDefined();
    const values = (documented ?? []).slice(-COLOR_PAIR_NAMES.length);
    COLOR_PAIR_NAMES.forEach((pair, index) => {
      expect(colorPairs[pair][token as keyof (typeof colorPairs)['evergreen']], `${pair} ${token}`).toBe(values[index]);
    });
  });

  it.each(Object.keys(sharedColors))('shared %s has the documented value', (token) => {
    expect(table[token]?.[0]).toBe(sharedColors[token as keyof typeof sharedColors]);
  });
});

describe('screen code (S1.4 AC1, AC4)', () => {
  it('finds the component and sample files', () => {
    expect(SCREEN_CODE).toContain(path.join('apps', 'web', 'app', 'design', 'page.tsx'));
    expect(SCREEN_CODE).toContain(path.join('apps', 'mobile', 'app', '(app)', 'design.tsx'));
  });

  it.each(SCREEN_CODE)('%s has no colour literals', (file) => {
    expect(read(file)).not.toMatch(HEX);
  });

  it.each(SCREEN_CODE)('%s does not turn off or cap text scaling or cut text off', (file) => {
    const text = read(file);
    expect(text).not.toMatch(/allowFontScaling\s*=\s*\{\s*false\s*\}/);
    expect(text).not.toMatch(/maxFontSizeMultiplier/);
    expect(text).not.toMatch(/numberOfLines/);
  });

  it('keeps React Native out of web components and the DOM out of phone components', () => {
    for (const file of sourceFiles('packages/shared/src/ui')) {
      const text = read(file);
      if (file.endsWith('.web.tsx') || file.endsWith('.web.ts')) expect(text, file).not.toMatch(/from 'react-native/);
      if (file.endsWith('.native.tsx') || file.endsWith('.native.ts')) expect(text, file).not.toMatch(/from 'react-dom/);
    }
  });
});

describe('packaging and fonts (S1.4)', () => {
  it('serves the phone components to React Native and the web components elsewhere', () => {
    const pkg = JSON.parse(read('packages/shared/package.json')) as { exports: Record<string, Record<string, { default: string }>> };
    expect(pkg.exports['./ui']?.['react-native']?.default).toBe('./dist/ui/index.native.js');
    expect(pkg.exports['./ui']?.default?.default).toBe('./dist/ui/index.web.js');
  });

  it('bundles fonts instead of loading them from a font service', () => {
    const files = [...sourceFiles('apps'), ...sourceFiles('packages'), ...filesUnder('apps/web/app').filter((f) => f.endsWith('.css'))];
    for (const file of files) expect(read(file), file).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
  });
});

describe('screen tops (DIP-UX1)', () => {
  it('shows no expo-router header on any phone screen (D-1)', () => {
    const layout = read('apps/mobile/app/_layout.tsx');
    expect(layout).toMatch(/<Stack screenOptions=\{\{ headerShown: false \}\}>/);
    for (const file of sourceFiles('apps/mobile/app')) {
      expect(read(file), file).not.toMatch(/headerShown: true|headerTitle|options=\{\{ title:/);
    }
  });

  it('uses Lucide\'s Eye and EyeClosed for the password eye on both platforms (D-3; STEW-185: closed while masked)', () => {
    expect(read('packages/shared/src/ui/components.native.tsx')).toMatch(/import \{ Eye, EyeClosed \} from 'lucide-react-native';/);
    expect(read('packages/shared/src/ui/password-toggle.web.tsx')).toMatch(/import \{ Eye, EyeClosed \} from 'lucide-react';/);
  });
});

// DIP-UX3 (owner, Dec 13): the environment label is at the footer only, drawn once by the root
// layout in the normal layout (never over a screen); the banner's emblem is the Steward logo file;
// the change needs no new build (app.json names no image).
describe('menu, footer and emblem (DIP-UX3)', () => {
  const layout = read('apps/mobile/app/_layout.tsx');
  const footer = read('apps/mobile/components/EnvironmentFooter.tsx');
  const banner = read('apps/mobile/components/FamilyBanner.tsx');

  it('shows the environment label at the top of no screen', () => {
    const screens = [...sourceFiles('apps/mobile/app'), ...sourceFiles('apps/mobile/components')].filter(
      (file) => !file.endsWith('EnvironmentFooter.tsx') && !file.endsWith('_layout.tsx'),
    );
    for (const file of screens) {
      const source = read(file);
      expect(source, file).not.toMatch(/EnvironmentLabel|EnvironmentFooter|config\.label/);
    }
  });

  it('draws the footer once, in the root layout, under the screens', () => {
    expect(layout.match(/<EnvironmentFooter\b/g)).toHaveLength(1);
    expect(layout.indexOf('</SafeAreaInsetsContext.Provider>')).toBeLessThan(layout.indexOf('<EnvironmentFooter'));
    expect(layout).toMatch(/footerLayout\(config\.label, insets\)/);
  });

  it('never lays the footer over a screen', () => {
    expect(footer).not.toMatch(/position:\s*'absolute'|absoluteFill/);
  });

  it('uses the Steward logo file as the emblem, with no letter', () => {
    // DIP-STEW-150 D-6: the emblem is the Steward icon in the person's colour pair.
    expect(banner).toMatch(/source=\{BRAND_IMAGES\[pair\]\.emblem\}/);
    expect(existsSync(path.join(repoRoot, 'apps/mobile/assets/brand/evergreen-emblem.png'))).toBe(true);
    expect(banner).not.toMatch(/emblemLetter/);
  });

  it('puts the menu button below the banner row', () => {
    const hairline = banner.indexOf('borderBottomWidth');
    expect(hairline).toBeGreaterThan(-1);
    expect(banner.indexOf('<MenuButton')).toBeGreaterThan(banner.indexOf('Powered by Steward'));
  });

  // DIP-UX3 kept images out of app.json so the emblem shipped as an update. DIP-STEW-150 adds the
  // app icon and splash there on purpose (new phone builds); the banner emblem still is not one.
  it('names only the DIP-STEW-150 icon and splash images in app.json, not the emblem', () => {
    const appJson = read('apps/mobile/app.json');
    expect(appJson.match(/[\w./-]+\.png/g)?.sort()).toEqual([
      './assets/adaptive-foreground.png',
      './assets/icon.png',
      './assets/splash-logo.png',
    ]);
    expect(appJson).not.toMatch(/steward-logo|emblem/);
  });
});

describe('menu row, menu band and initials circle (DIP-UX4)', () => {
  const home = read('apps/mobile/app/(app)/home.tsx');
  const shell = read('apps/mobile/app/(app)/_layout.tsx');
  const banner = read('apps/mobile/components/FamilyBanner.tsx');
  const menu = read('apps/mobile/app/menu.tsx');

  it('drops the signed-in line from Home', () => {
    expect(home).not.toMatch(/Signed in as|You're signed in|isHiddenChildEmail/);
    // DIP-UX8: the shell's layout draws the banner once and passes the person and the showing
    // page's title; Home gives its title through ShellPage.
    expect(home).toMatch(/<ShellPage\b/);
    expect(shell).toMatch(/<FamilyBanner[^>]*\bme=\{data\.me\}[^>]*\btitle=/);
  });

  it('puts the initials circle in the banner row and the title beside the menu button', () => {
    const hairline = banner.indexOf('borderBottomWidth');
    const avatar = banner.indexOf('<InitialsAvatar');
    const button = banner.indexOf('<MenuButton');
    expect(avatar).toBeGreaterThan(banner.indexOf('Powered by Steward'));
    expect(button).toBeGreaterThan(avatar);
    // DIP-UX8: row 2 shows the title through its fade (row.title).
    expect(banner.indexOf('{row.title}')).toBeGreaterThan(button);
    expect(hairline).toBeGreaterThan(-1);
  });

  it('keeps the Menu panel inside the band, not full height', () => {
    expect(menu).toMatch(/menuBand\(/);
    expect(menu).not.toMatch(/height: '100%'/);
    expect(menu).not.toMatch(/insets\.top \+|insets\.bottom \+/);
  });
});

describe('menu panel top row (DIP-UX5)', () => {
  const menu = read('apps/mobile/app/menu.tsx');

  it('has no Steward title and puts the person in the close button row', () => {
    expect(menu).not.toMatch(/>\s*Steward\s*</);
    const name = menu.indexOf('{me.displayName}');
    const close = menu.indexOf('<CloseButton');
    expect(name).toBeGreaterThan(-1);
    expect(close).toBeGreaterThan(name);
    expect(menu.indexOf('accessibilityRole="menu"')).toBeGreaterThan(close);
  });
});

describe('slim see-through title row (DIP-UX6)', () => {
  const banner = read('apps/mobile/components/FamilyBanner.tsx');
  const page = read('apps/mobile/components/ShellPage.tsx');
  const shell = read('apps/mobile/app/(app)/_layout.tsx');

  it('floats a slim row over the page, menu button left, title right', () => {
    expect(banner).toMatch(/<MenuButton compact\b/);
    expect(banner).toMatch(/TITLE_ROW_FILL_OPACITY/);
    expect(banner).toMatch(/minHeight: TITLE_ROW_MIN_HEIGHT/);
    expect(banner).toMatch(/position: 'absolute'/);
    expect(banner).toMatch(/textAlign: 'right'/);
    expect(banner.indexOf('{row.title}')).toBeGreaterThan(banner.indexOf('<MenuButton compact'));
  });

  it('gives the page the row height as top space', () => {
    // DIP-STEW-147: row 2's height is still the first thing handed to the page; the Back bar's comes second.
    expect(banner).toMatch(/children\(rowHeight, bottomInset\)/);
    // DIP-UX8: the shell hands row 2's height to every page, and each page's Screen leaves it as top
    // space through ShellPage, Home's included.
    expect(shell).toMatch(/<ShellInsetContext\.Provider value=\{topInset\}>/);
    expect(page).toMatch(/contentTopInset=\{topInset\}/);
  });
});
