import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterSignIn, parseRemembered, readRemembered, REMEMBER_ME_KEY, toRemembered } from './remember-me';
import type { AuthStorage } from './secure-storage';

function memory(initial: Record<string, string> = {}): AuthStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: async (key) => data[key] ?? null,
    setItem: async (key, value) => {
      data[key] = value;
    },
    removeItem: async (key) => {
      delete data[key];
    },
  };
}

describe('Remember me (STEW-182)', () => {
  it('keeps the email after a sign-in with Remember me on', async () => {
    const storage = memory();
    await afterSignIn(storage, true, { mode: 'email', email: ' pat@example.com ' });
    expect(await readRemembered(storage)).toEqual({ mode: 'email', email: 'pat@example.com' });
  });

  it('keeps the username in lower case', async () => {
    const storage = memory();
    await afterSignIn(storage, true, { mode: 'username', username: 'Audrey' });
    expect(await readRemembered(storage)).toEqual({ mode: 'username', username: 'audrey' });
  });

  it('forgets what was kept when Remember me is off', async () => {
    const storage = memory({ [REMEMBER_ME_KEY]: JSON.stringify({ mode: 'email', email: 'pat@example.com' }) });
    await afterSignIn(storage, false, { mode: 'email', email: 'pat@example.com' });
    expect(storage.data[REMEMBER_ME_KEY]).toBeUndefined();
  });

  it('never keeps anything but the mode and the email or username', () => {
    const withSecret = { mode: 'email', email: 'pat@example.com', password: 'hunter2' } as unknown as Parameters<typeof toRemembered>[0];
    expect(JSON.stringify(toRemembered(withSecret))).not.toContain('hunter2');
  });

  it('reads nothing from bad or empty storage', async () => {
    expect(parseRemembered(null)).toBeNull();
    expect(parseRemembered('not json')).toBeNull();
    expect(parseRemembered(JSON.stringify({ mode: 'email', email: 'no-at-sign' }))).toBeNull();
    expect(parseRemembered(JSON.stringify({ mode: 'username', username: 'bad name!' }))).toBeNull();
    const broken: AuthStorage = {
      getItem: async () => {
        throw new Error('locked');
      },
      setItem: async () => undefined,
      removeItem: async () => undefined,
    };
    await expect(readRemembered(broken)).resolves.toBeNull();
  });

  it('shows Remember me in both sign-in modes and saves only after a sign-in', () => {
    const screen = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../app/sign-in.tsx'), 'utf8');
    expect(screen.match(/<RememberMe /g)).toHaveLength(2);
    expect(screen).toContain("afterSignIn(householdCodeStorage(), remember, { mode: 'email', email })");
    expect(screen).toContain("afterSignIn(householdCodeStorage(), remember, { mode: 'username', username })");
  });
});
