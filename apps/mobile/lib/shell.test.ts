import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  EMPTY_SHELL,
  HOME_PATH,
  PAGES_WITHOUT_SHELL,
  SHELL_FOLDER,
  TITLE_FADE_MS,
  goBack,
  keepGoodData,
  loadShellData,
  nextShownKeys,
  openFromMenu,
  shellDataFor,
  shownEntry,
  titleChange,
  titleListeners,
  type ShellClient,
  type ShellData,
  type ShellRouter,
} from './shell';

const APP_DIR = join(__dirname, '..', 'app');
const SHELL_DIR = join(APP_DIR, SHELL_FOLDER);
const COMPONENTS_DIR = join(__dirname, '..', 'components');

function fakeRouter(canGoBack: boolean): ShellRouter & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    canGoBack: () => canGoBack,
    back: () => calls.push('back'),
    replace: (href) => calls.push(`replace ${href}`),
    dismissTo: (href) => calls.push(`dismissTo ${href}`),
  };
}

function fakeClient(names: unknown, person: unknown, failPerson = false): ShellClient & { reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    from: (table) => {
      reads.push(table);
      return { select: () => Promise.resolve({ data: names, error: null }) };
    },
    rpc: (fn) => {
      reads.push(fn);
      return Promise.resolve(failPerson ? { data: null, error: { message: 'no' } } : { data: person, error: null });
    },
  };
}

describe('every signed-in page sits in the shell, drawn once above them (DIP-UX7 D-1, DIP-UX8 D-1)', () => {
  const pages = readdirSync(SHELL_DIR).filter((file) => file.endsWith('.tsx') && file !== '_layout.tsx');
  const layout = readFileSync(join(SHELL_DIR, '_layout.tsx'), 'utf8');

  it('finds the pages in the shell folder', () => {
    expect(pages.length).toBeGreaterThanOrEqual(14);
    expect(pages).toContain('home.tsx');
    expect(pages).toContain('accounts.tsx');
    expect(pages).toContain('design.tsx');
  });

  it('keeps only the pages before sign-in, the Menu and the shell folder outside it', () => {
    const outside = readdirSync(APP_DIR).filter((name) => name !== SHELL_FOLDER);
    expect(outside.sort()).toEqual([...PAGES_WITHOUT_SHELL].sort());
  });

  it('draws the banner once, in the shell layout, over the pages navigator', () => {
    expect(layout.match(/<FamilyBanner\b/g)).toHaveLength(1);
    expect(layout).toMatch(/<Stack\b[^>]*screenListeners=\{listeners\}/s);
    expect(layout.indexOf('<FamilyBanner')).toBeLessThan(layout.indexOf('<Stack'));
    expect(layout).toContain('<ShellProvider>');
  });

  it("shows My budget's unread count on the shell's menu button, on every page (DIP-S5.6 D-3)", () => {
    expect(layout).toMatch(/<FamilyBanner\b[^]*?\bcount=\{badge\}/);
    expect(readFileSync(join(SHELL_DIR, 'home.tsx'), 'utf8')).toMatch(/setBadge\(badgeCount\(/);
    expect(readFileSync(join(COMPONENTS_DIR, 'FamilyBanner.tsx'), 'utf8')).toMatch(/<MenuButton compact onPress=\{onMenu\} count=\{count\} \/>/);
    const provider = readFileSync(join(COMPONENTS_DIR, 'ShellProvider.tsx'), 'utf8');
    expect(provider).toMatch(/setBadge\(0\)/);
    expect(provider).toMatch(/badge: signedIn \? badge : 0/);
  });

  it('draws the banner nowhere else', () => {
    const elsewhere = [
      ...readdirSync(APP_DIR).filter((name) => name.endsWith('.tsx')).map((name) => join(APP_DIR, name)),
      ...pages.map((name) => join(SHELL_DIR, name)),
      ...readdirSync(COMPONENTS_DIR).filter((name) => name.endsWith('.tsx') && name !== 'FamilyBanner.tsx').map((name) => join(COMPONENTS_DIR, name)),
    ];
    for (const file of elsewhere) expect(readFileSync(file, 'utf8'), file).not.toMatch(/<FamilyBanner\b/);
  });

  it.each(pages)('%s renders its body in ShellPage and draws no top of its own', (file) => {
    const source = readFileSync(join(SHELL_DIR, file), 'utf8');
    expect(source).toContain('<ShellPage');
    expect(source).not.toMatch(/\bAppShell\b/);
    expect(source).not.toMatch(/\bSafeTop\b/);
    expect(source).not.toMatch(/\bTopRow\b/);
    expect(source).not.toMatch(/<Screen\b/);
  });

  it.each(pages)('%s gives a title, and Back on every page but My budget', (file) => {
    const source = readFileSync(join(SHELL_DIR, file), 'utf8');
    const tags = source.match(/<ShellPage\b[^>]*?\/?>/gs) ?? [];
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) {
      expect(tag).toMatch(/\btitle=/);
      if (file === 'home.tsx') expect(tag).not.toMatch(/\bback=/);
      else expect(tag).toMatch(/\bback=/);
    }
  });

  it('gives each page its title through the shell (ShellPage calls useShellPage)', () => {
    expect(readFileSync(join(COMPONENTS_DIR, 'ShellPage.tsx'), 'utf8')).toMatch(/useShellPage\(/);
  });

  it('keeps the pages before sign-in and the Menu panel out of the shell', () => {
    for (const file of ['sign-in.tsx', 'forgot-password.tsx', 'index.tsx', 'menu.tsx']) {
      expect(readFileSync(join(APP_DIR, file), 'utf8')).not.toMatch(/<ShellPage\b|<FamilyBanner\b/);
    }
  });
});

describe('goBack', () => {
  it('goes to the previous page when there is one', () => {
    const router = fakeRouter(true);
    goBack(router, '/accounts');
    expect(router.calls).toEqual(['back']);
  });

  it("goes to the page's fallback when there is nothing to go back to", () => {
    const router = fakeRouter(false);
    goBack(router, '/accounts');
    expect(router.calls).toEqual(['replace /accounts']);
  });
});

describe('openFromMenu (DIP-UX7 D-5, DIP-UX8 D-4)', () => {
  it('returns to the Home already open for My budget', () => {
    const router = fakeRouter(true);
    openFromMenu(router, HOME_PATH);
    expect(router.calls).toEqual(['dismissTo /home']);
  });

  it('opens every other row inside the shell behind the Menu, never a second shell', () => {
    const router = fakeRouter(true);
    openFromMenu(router, '/accounts');
    expect(router.calls).toEqual(['dismissTo /accounts']);
    expect(router.calls.some((call) => call.startsWith('replace'))).toBe(false);
  });
});

describe('row 2 follows the page coming into view (DIP-UX8 D-2)', () => {
  const pages = { home: { title: 'My budget' }, accounts: { title: 'Accounts', back: '/home' } };

  it('shows the page as soon as it starts to come in, and on focus', () => {
    const shown: string[] = [];
    const listeners = titleListeners('accounts', (key) => shown.push(key));
    listeners.transitionStart({ data: { closing: false } });
    listeners.focus();
    expect(shown).toEqual(['accounts', 'accounts']);
  });

  it('does not show a page that is closing, so a swipe-back fades to the page underneath in step', () => {
    const shown: string[] = [];
    titleListeners('accounts', (key) => shown.push(key)).transitionStart({ data: { closing: true } });
    titleListeners('home', (key) => shown.push(key)).transitionStart({ data: { closing: false } });
    expect(shown).toEqual(['home']);
  });

  it('goes back to the page that stayed when a swipe-back is given up', () => {
    const shown: string[] = [];
    titleListeners('accounts', (key) => shown.push(key)).gestureCancel();
    expect(shown).toEqual(['accounts']);
  });

  it("shows the page's title and Back, and My budget has no Back", () => {
    expect(shownEntry(pages, { key: 'accounts', previous: 'home' })).toEqual({ title: 'Accounts', back: '/home' });
    expect(shownEntry(pages, { key: 'home', previous: 'accounts' })).toEqual({ title: 'My budget' });
  });

  it('keeps the title it showed until a new page gives its own, so the row never goes blank', () => {
    expect(shownEntry(pages, { key: 'goals', previous: 'home' })).toEqual({ title: 'My budget' });
    expect(shownEntry({}, { key: null, previous: null })).toBeNull();
  });

  it('remembers the page it showed before when the page changes', () => {
    const first = nextShownKeys({ key: null, previous: null }, 'home');
    expect(first).toEqual({ key: 'home', previous: null });
    const second = nextShownKeys(first, 'accounts');
    expect(second).toEqual({ key: 'accounts', previous: 'home' });
    expect(nextShownKeys(second, 'accounts')).toBe(second);
  });
});

describe('the title fade (DIP-UX8 B-1 a)', () => {
  it('takes 150 ms in all', () => {
    expect(TITLE_FADE_MS).toBe(150);
  });

  it('fades when the title or Back changes, and does nothing when neither does', () => {
    expect(titleChange({ title: 'My budget', hasBack: false }, { title: 'Accounts', hasBack: true })).toBe('fade');
    expect(titleChange({ title: 'Accounts', hasBack: true }, { title: 'Accounts', hasBack: false })).toBe('fade');
    expect(titleChange({ title: 'Accounts', hasBack: true }, { title: 'Accounts', hasBack: true })).toBe('none');
  });

  it('shows the very first title at once', () => {
    expect(titleChange({ title: '', hasBack: false }, { title: 'My budget', hasBack: false })).toBe('set');
  });
});

describe('keepGoodData (DIP-UX8 D-3)', () => {
  const good: ShellData = { alias: { status: 'ok', alias: 'Saving Punzalans' }, me: { displayName: 'Joseph', role: 'parent', isOwner: true }, plan: 'family' };

  it('takes a new good read, such as a nickname changed in Settings', () => {
    const next: ShellData = { alias: { status: 'ok', alias: 'The Punzalans' }, me: good.me, plan: good.plan };
    expect(keepGoodData(good, next)).toEqual(next);
  });

  it('keeps the last good name and initials when a read fails', () => {
    expect(keepGoodData(good, { alias: { status: 'none' }, me: null, plan: null })).toBe(good);
  });

  it('keeps the name when only the person read fails, and the other way round', () => {
    const renamed: ShellData = { alias: { status: 'ok', alias: 'The Punzalans' }, me: null, plan: null };
    expect(keepGoodData(good, renamed)).toEqual({ alias: renamed.alias, me: good.me, plan: good.plan });
    expect(keepGoodData(good, { alias: { status: 'none' }, me: good.me, plan: null })).toBe(good);
  });

  it('shows what the first read found when nothing good was read before', () => {
    expect(keepGoodData(EMPTY_SHELL, { alias: { status: 'none' }, me: null, plan: null })).toEqual({ alias: { status: 'none' }, me: null, plan: null });
  });

  it('keeps the last good plan when a read fails, and takes a new one (DIP-STEW-143 D-1)', () => {
    expect(keepGoodData(good, { alias: good.alias, me: good.me, plan: null })).toBe(good);
    const individual: ShellData = { ...good, plan: 'individual' };
    expect(keepGoodData(good, individual)).toEqual(individual);
  });

  it('still shows nothing once signed out, whatever was kept', () => {
    expect(shellDataFor(false, keepGoodData(good, { alias: { status: 'none' }, me: null, plan: null }))).toEqual(EMPTY_SHELL);
  });
});

describe('loadShellData (DIP-UX7 D-2)', () => {
  it('reads the family name and the person, the same two reads as before', async () => {
    const client = fakeClient([{ name: 'Punzalan', nickname: 'Saving Punzalans' }], [{ display_name: 'Joseph Punzalan', role: 'parent', is_owner: true }]);
    const data = await loadShellData(client);
    expect(client.reads.sort()).toEqual(['households', 'my_person']);
    expect(data.alias).toEqual({ status: 'ok', alias: 'Saving Punzalans' });
    expect(data.me).toEqual({ displayName: 'Joseph Punzalan', role: 'parent', isOwner: true });
    expect(data.plan).toBeNull();
  });

  it('carries the plan from the same household read (DIP-STEW-143 D-1)', async () => {
    const client = fakeClient([{ name: 'Holt', nickname: null, plan: 'individual' }], [{ display_name: 'Sage Holt', role: 'parent', is_owner: true }]);
    const data = await loadShellData(client);
    expect(client.reads.sort()).toEqual(['households', 'my_person']);
    expect(data.plan).toBe('individual');
  });

  it('shows no person when that read fails', async () => {
    const data = await loadShellData(fakeClient([{ name: 'Punzalan', nickname: null }], null, true));
    expect(data.me).toBeNull();
    expect(data.alias).toEqual({ status: 'ok', alias: 'Punzalan' });
  });
});

describe('shellDataFor', () => {
  const data = { alias: { status: 'ok' as const, alias: 'Saving Punzalans' }, me: { displayName: 'Joseph', role: 'parent' as const, isOwner: true }, plan: 'family' as const };

  it('shows what was read while signed in', () => {
    expect(shellDataFor(true, data)).toBe(data);
  });

  it('shows nothing once signed out, so the next person never sees the last family', () => {
    expect(shellDataFor(false, data)).toEqual(EMPTY_SHELL);
  });

  it('starts empty', () => {
    expect(EMPTY_SHELL).toEqual({ alias: null, me: null, plan: null });
  });
});
