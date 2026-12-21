// STEW-184 (DIP-STEW-184): Face ID / fingerprint stays on after Sign out, as a kept locked sign-in.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { FACE_TEXT, faceKey, shouldLock, tryUnlock, type BiometricKind, type BiometricResult, type Biometrics } from './face-unlock';
import { createIdleGuard, IDLE_STATE_KEY, type IdleRecord } from './idle';
import { endKeptSignIn } from './kept-sign-in';
import type { AuthStorage } from './secure-storage';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const T0 = Date.UTC(2026, 11, 21, 15, 0, 0);
const ME = 'user-me';
const SESSION_KEY = 'sb-poqvothxwmjbtitqtbgh-auth-token';

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  const storage: AuthStorage = {
    getItem: async (k) => items.get(k) ?? null,
    setItem: async (k, v) => {
      items.set(k, v);
    },
    removeItem: async (k) => {
      items.delete(k);
    },
  };
  return { storage, items };
}

function fakeBiometrics(kind: BiometricKind | null = 'face-id', answers: BiometricResult[] = []): Biometrics {
  return { available: vi.fn(async () => kind), check: vi.fn(async () => answers.shift() ?? 'pass') };
}

function setup(opts: { faceOn?: boolean; kind?: BiometricKind | null; idle?: IdleRecord; answers?: BiometricResult[] } = {}) {
  const mem = memoryStorage({
    [SESSION_KEY]: '{"refresh_token":"kept"}',
    ...(opts.faceOn === false ? {} : { [faceKey(ME)]: JSON.stringify({ userId: ME, failures: 0 }) }),
    ...(opts.idle ? { [IDLE_STATE_KEY]: JSON.stringify(opts.idle) } : {}),
  });
  let now = T0;
  const deps = { storage: mem.storage, biometrics: fakeBiometrics(opts.kind === undefined ? 'face-id' : opts.kind, opts.answers), now: () => now };
  const make = () =>
    createIdleGuard({
      storage: mem.storage,
      now: () => now,
      signOut: async () => undefined,
      fetchMinutes: async () => 30,
      lock: (record) => shouldLock(deps, record.userId, record.signedInMs),
    });
  return {
    guard: make(),
    restart: make,
    deps,
    mem,
    advance: (ms: number) => {
      now += ms;
    },
    idleRecord: () => JSON.parse(mem.items.get(IDLE_STATE_KEY) ?? 'null') as IdleRecord | null,
  };
}

describe('D-1: Sign out with Face ID on keeps the session locked', () => {
  it('keeps it, marked, and a restart opens on the Face ID sign-in, not signed in', async () => {
    const t = setup();
    await t.guard.resumed(ME);
    expect(await t.guard.keepAfterSignOut()).toBe(true);
    expect(t.guard.lockedRecord()).toMatchObject({ userId: ME, kept: true, signedInMs: T0 });
    expect(t.idleRecord()).toMatchObject({ kept: true });
    expect(t.guard.msUntilExpiry()).toBeNull();
    t.advance(2 * MIN);
    const after = t.restart();
    expect(await after.resumed(ME)).toBe('locked');
    expect(after.lockedRecord()?.kept).toBe(true);
  });

  it('signs out in full when Face ID is off, biometrics are gone, or the 14 days have passed', async () => {
    for (const opts of [{ faceOn: false }, { kind: null }] as const) {
      const t = setup(opts);
      await t.guard.resumed(ME);
      expect(await t.guard.keepAfterSignOut()).toBe(false);
    }
    const old = setup();
    await old.guard.resumed(ME);
    old.advance(14 * DAY);
    await old.guard.touched();
    expect(await old.guard.keepAfterSignOut()).toBe(false);
  });

  it('fails closed when the kept mark cannot be written', async () => {
    const t = setup();
    await t.guard.resumed(ME);
    t.mem.storage.setItem = async () => {
      throw new Error('locked');
    };
    expect(await t.guard.keepAfterSignOut()).toBe(false);
    expect(t.guard.lockedRecord()).toBeNull();
  });
});

describe('D-2, D-9: the Face ID sign-in', () => {
  it('a cancel on the signed-out screen stays there and counts nothing', async () => {
    const t = setup({ answers: ['cancel'] });
    expect(await tryUnlock(t.deps, ME, T0, { cancelKeeps: true })).toBe('cancelled');
    expect(JSON.parse(t.mem.items.get(faceKey(ME))!)).toEqual({ userId: ME, failures: 0 });
  });

  it('a cancel on the idle lock still signs out, as before', async () => {
    const t = setup({ answers: ['cancel'] });
    expect(await tryUnlock(t.deps, ME, T0)).toBe('sign-out');
  });

  it('five failed tries in a row end it', async () => {
    const t = setup({ answers: ['fail', 'fail', 'fail', 'fail', 'fail'] });
    for (let i = 0; i < 4; i += 1) expect(await tryUnlock(t.deps, ME, T0, { cancelKeeps: true })).toBe('try-again');
    expect(await tryUnlock(t.deps, ME, T0, { cancelKeeps: true })).toBe('sign-out');
  });

  it('a Face ID sign-in never extends the 14 days and clears the kept mark', async () => {
    const t = setup();
    await t.guard.resumed(ME);
    t.advance(3 * DAY);
    await t.guard.touched();
    await t.guard.keepAfterSignOut();
    await t.guard.unlocked();
    const record = t.idleRecord()!;
    expect(record.signedInMs).toBe(T0);
    expect(record.kept).toBeUndefined();
    t.advance(11 * DAY);
    expect(await tryUnlock(t.deps, ME, record.signedInMs, { cancelKeeps: true })).toBe('sign-out');
  });
});

describe('D-3, D-10: Sign out completely ends it like today\'s full sign-out', () => {
  it('calls the server sign-out (scope local) and leaves no session, idle record or Face ID record', async () => {
    const t = setup();
    await t.guard.resumed(ME);
    await t.guard.keepAfterSignOut();
    // supabase-js scope local removes the stored session before it calls the server.
    const signOut = vi.fn(async () => {
      t.mem.items.delete(SESSION_KEY);
      return { error: null };
    });
    await endKeptSignIn({ signOut, idle: t.guard, faceStorage: t.mem.storage }, ME);
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(t.mem.items.has(SESSION_KEY)).toBe(false);
    expect(t.mem.items.has(IDLE_STATE_KEY)).toBe(false);
    expect(t.mem.items.has(faceKey(ME))).toBe(false);
    expect(t.guard.lockedRecord()).toBeNull();
  });

  it('still clears this phone when the server call fails', async () => {
    const t = setup();
    await t.guard.resumed(ME);
    await t.guard.keepAfterSignOut();
    await endKeptSignIn({ signOut: async () => Promise.reject(new Error('offline')), idle: t.guard, faceStorage: t.mem.storage }, ME);
    expect(t.mem.items.has(IDLE_STATE_KEY)).toBe(false);
    expect(t.mem.items.has(faceKey(ME))).toBe(false);
  });

  it('the session wires Sign out, the scope local call, the notice and the signed-out screen', () => {
    const session = readFileSync(resolve(__dirname, 'session.tsx'), 'utf8');
    expect(session).toContain('idle.keepAfterSignOut()');
    expect(session).toContain("signOut: () => client.auth.signOut({ scope: 'local' })");
    expect(session).toContain('setNotice(FACE_TEXT.sessionEnded)');
    expect(session).toContain("{ cancelKeeps: now.afterSignOut === true }");
    const lock = readFileSync(resolve(__dirname, '../components/LockScreen.tsx'), 'utf8');
    expect(lock).toContain('FACE_TEXT.signInWith[kind]');
    expect(lock).toContain('FACE_TEXT.signOutCompletely');
    expect(FACE_TEXT.sessionEnded).toBe('Your sign-in ended. Sign in with your password.');
  });
});
