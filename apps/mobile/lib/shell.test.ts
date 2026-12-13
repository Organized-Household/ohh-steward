import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EMPTY_SHELL, HOME_PATH, PAGES_WITHOUT_SHELL, goBack, loadShellData, openFromMenu, shellDataFor, type ShellClient, type ShellRouter } from './shell';

const APP_DIR = join(__dirname, '..', 'app');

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

describe('every signed-in page sits in the app shell (DIP-UX7 D-1)', () => {
  const pages = readdirSync(APP_DIR).filter((file) => file.endsWith('.tsx'));
  const inShell = pages.filter((file) => !(PAGES_WITHOUT_SHELL as readonly string[]).includes(file));

  it('finds the pages', () => {
    expect(inShell.length).toBeGreaterThanOrEqual(14);
    expect(inShell).toContain('home.tsx');
    expect(inShell).toContain('accounts.tsx');
    expect(inShell).toContain('design.tsx');
  });

  it.each(inShell)('%s draws AppShell and not its own top', (file) => {
    const source = readFileSync(join(APP_DIR, file), 'utf8');
    expect(source).toContain('<AppShell');
    expect(source).not.toMatch(/\bSafeTop\b/);
    expect(source).not.toMatch(/\bTopRow\b/);
    expect(source).not.toMatch(/<Screen\b/);
  });

  it.each(inShell)('%s shows Back on every page but My budget', (file) => {
    const source = readFileSync(join(APP_DIR, file), 'utf8');
    const tags = source.match(/<AppShell\b[^>]*?\/?>/gs) ?? [];
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) {
      if (file === 'home.tsx') expect(tag).not.toMatch(/\bback=/);
      else expect(tag).toMatch(/\bback=/);
    }
  });

  it('keeps the pages before sign-in and the Menu panel out of the shell', () => {
    for (const file of ['sign-in.tsx', 'forgot-password.tsx', 'index.tsx', 'menu.tsx']) {
      expect(readFileSync(join(APP_DIR, file), 'utf8')).not.toContain('<AppShell');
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

describe('openFromMenu (DIP-UX7 D-5)', () => {
  it('returns to the Home already open for My budget', () => {
    const router = fakeRouter(true);
    openFromMenu(router, HOME_PATH);
    expect(router.calls).toEqual(['dismissTo /home']);
  });

  it('opens every other row as before', () => {
    const router = fakeRouter(true);
    openFromMenu(router, '/accounts');
    expect(router.calls).toEqual(['replace /accounts']);
  });
});

describe('loadShellData (DIP-UX7 D-2)', () => {
  it('reads the family name and the person, the same two reads as before', async () => {
    const client = fakeClient([{ name: 'Punzalan', nickname: 'Saving Punzalans' }], [{ display_name: 'Joseph Punzalan', role: 'parent', is_owner: true }]);
    const data = await loadShellData(client);
    expect(client.reads.sort()).toEqual(['households', 'my_person']);
    expect(data.alias).toEqual({ status: 'ok', alias: 'Saving Punzalans' });
    expect(data.me).toEqual({ displayName: 'Joseph Punzalan', role: 'parent', isOwner: true });
  });

  it('shows no person when that read fails', async () => {
    const data = await loadShellData(fakeClient([{ name: 'Punzalan', nickname: null }], null, true));
    expect(data.me).toBeNull();
    expect(data.alias).toEqual({ status: 'ok', alias: 'Punzalan' });
  });
});

describe('shellDataFor', () => {
  const data = { alias: { status: 'ok' as const, alias: 'Saving Punzalans' }, me: { displayName: 'Joseph', role: 'parent' as const, isOwner: true } };

  it('shows what was read while signed in', () => {
    expect(shellDataFor(true, data)).toBe(data);
  });

  it('shows nothing once signed out, so the next person never sees the last family', () => {
    expect(shellDataFor(false, data)).toEqual(EMPTY_SHELL);
  });

  it('starts empty', () => {
    expect(EMPTY_SHELL).toEqual({ alias: null, me: null });
  });
});
