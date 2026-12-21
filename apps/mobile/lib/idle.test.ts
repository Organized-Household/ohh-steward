import { IDLE_MESSAGES } from '@ohh/shared';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createIdleGuard, IDLE_STATE_KEY, keepScreenOnReturn, TOUCH_WRITE_INTERVAL_MS } from './idle';
import { loadIdleMinutes, saveIdleMinutes, type RpcClient } from './idle-settings';
import type { AuthStorage } from './secure-storage';

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 12, 15, 0, 0);

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  let writes = 0;
  const storage: AuthStorage = {
    getItem: async (k) => items.get(k) ?? null,
    setItem: async (k, v) => {
      writes += 1;
      items.set(k, v);
    },
    removeItem: async (k) => {
      items.delete(k);
    },
  };
  return { storage, items, writes: () => writes };
}

function setup(opts: { initial?: Record<string, string>; serverMinutes?: number | null } = {}) {
  const mem = memoryStorage(opts.initial);
  let now = T0;
  let signOuts = 0;
  const guard = createIdleGuard({
    storage: mem.storage,
    now: () => now,
    signOut: async () => {
      signOuts += 1;
    },
    fetchMinutes: async () => (opts.serverMinutes === undefined ? 30 : opts.serverMinutes),
  });
  return {
    guard,
    mem,
    advance: (ms: number) => {
      now += ms;
    },
    signOuts: () => signOuts,
    record: () => JSON.parse(mem.items.get(IDLE_STATE_KEY) ?? 'null'),
  };
}

const record = (userId: string, minutes: number, lastActiveMs: number) => ({
  [IDLE_STATE_KEY]: JSON.stringify({ userId, minutes, lastActiveMs }),
});

describe('0 = never sign me out (STEW-183)', () => {
  it('stays signed in however long the app sits, with no timer', async () => {
    const t = setup({ initial: record('u1', 0, T0), serverMinutes: 0 });
    t.advance(30 * 24 * 60 * MIN);
    expect(await t.guard.resumed('u1')).toBe('active');
    expect(t.guard.msUntilExpiry()).toBeNull();
    t.advance(7 * 24 * 60 * MIN);
    expect(await t.guard.tick()).toBe('active');
    expect(await t.guard.touched()).toBe('active');
    expect(t.signOuts()).toBe(0);
  });
  it('a clock that went back is no reason to sign out with 0', async () => {
    const t = setup({ initial: record('u1', 0, T0 + 10 * MIN), serverMinutes: 0 });
    expect(await t.guard.resumed('u1')).toBe('active');
    expect(t.signOuts()).toBe(0);
  });
  it('choosing a number again starts the timer from now', async () => {
    const t = setup({ initial: record('u1', 0, T0), serverMinutes: 0 });
    await t.guard.resumed('u1');
    await t.guard.minutesChanged(15);
    expect(t.guard.msUntilExpiry()).toBe(15 * MIN);
  });
});

describe('a fresh sign-in (TC-3.3-1)', () => {
  it('starts counting from now with the person\'s own minutes', async () => {
    const t = setup({ serverMinutes: 45 });
    expect(await t.guard.resumed('u1')).toBe('active');
    expect(t.record()).toEqual({ userId: 'u1', minutes: 45, lastActiveMs: T0 });
    expect(t.signOuts()).toBe(0);
  });
  it('keeps the default 30 when the setting cannot be read', async () => {
    const t = setup({ serverMinutes: null });
    await t.guard.resumed('u1');
    expect(t.record().minutes).toBe(30);
  });
});

describe('coming back after the idle time (TC-3.3-2)', () => {
  it('signs out when the app opens 30 minutes after last use', async () => {
    const t = setup({ initial: record('u1', 30, T0 - 30 * MIN) });
    expect(await t.guard.resumed('u1')).toBe('expired');
    expect(t.signOuts()).toBe(1);
    expect(t.mem.items.has(IDLE_STATE_KEY)).toBe(false);
  });
  it('stays signed in just before the time and restarts the count', async () => {
    const t = setup({ initial: record('u1', 30, T0 - 29 * MIN) });
    expect(await t.guard.resumed('u1')).toBe('active');
    expect(t.signOuts()).toBe(0);
    expect(t.record().lastActiveMs).toBe(T0);
  });
  it('signs out on the timer while the app sits untouched in front', async () => {
    const t = setup();
    await t.guard.resumed('u1');
    expect(t.guard.msUntilExpiry()).toBe(30 * MIN);
    t.advance(30 * MIN);
    expect(await t.guard.tick()).toBe('expired');
    expect(t.signOuts()).toBe(1);
    expect(t.guard.msUntilExpiry()).toBeNull();
  });
  it('signs out on a touch that comes after the time, when the timer did not run', async () => {
    const t = setup();
    await t.guard.resumed('u1');
    t.advance(31 * MIN);
    expect(await t.guard.touched()).toBe('expired');
    expect(t.signOuts()).toBe(1);
  });
  it('a touch inside the time restarts the count', async () => {
    const t = setup();
    await t.guard.resumed('u1');
    t.advance(20 * MIN);
    expect(await t.guard.touched()).toBe('active');
    t.advance(20 * MIN);
    expect(await t.guard.tick()).toBe('active');
    expect(t.guard.msUntilExpiry()).toBe(10 * MIN);
  });
  it('keeps the exact last-use time when the app goes to the background', async () => {
    const t = setup();
    await t.guard.resumed('u1');
    t.advance(5_000);
    await t.guard.touched();
    expect(t.record().lastActiveMs).toBe(T0);
    await t.guard.backgrounded();
    expect(t.record().lastActiveMs).toBe(T0 + 5_000);
  });
  it('writes the last-use time at most every 15 seconds while touched', async () => {
    const t = setup();
    await t.guard.resumed('u1');
    const before = t.mem.writes();
    for (let i = 0; i < 10; i += 1) {
      t.advance(1_000);
      await t.guard.touched();
    }
    expect(t.mem.writes()).toBe(before);
    t.advance(TOUCH_WRITE_INTERVAL_MS);
    await t.guard.touched();
    expect(t.mem.writes()).toBe(before + 1);
  });
});

describe('records that cannot be trusted sign out (fail closed)', () => {
  it('another person\'s record', async () => {
    const t = setup({ initial: record('someone-else', 30, T0) });
    expect(await t.guard.resumed('u1')).toBe('expired');
  });
  it('an unreadable record', async () => {
    const t = setup({ initial: { [IDLE_STATE_KEY]: '{not json' } });
    expect(await t.guard.resumed('u1')).toBe('expired');
  });
  it('minutes outside the limits', async () => {
    const t = setup({ initial: record('u1', 9999, T0) });
    expect(await t.guard.resumed('u1')).toBe('expired');
  });
  it('a last-use time in the future (clock moved back)', async () => {
    const t = setup({ initial: record('u1', 30, T0 + MIN) });
    expect(await t.guard.resumed('u1')).toBe('expired');
  });
});

describe('the person\'s own setting (TC-3.3-3)', () => {
  it('uses the changed minutes from the next check on', async () => {
    const t = setup();
    await t.guard.resumed('u1');
    await t.guard.minutesChanged(5);
    t.advance(5 * MIN);
    expect(await t.guard.tick()).toBe('expired');
  });
  it('picks up a change made on another device when the app comes back', async () => {
    const t = setup({ initial: record('u1', 30, T0 - 10 * MIN), serverMinutes: 120 });
    await t.guard.resumed('u1');
    expect(t.record().minutes).toBe(120);
  });
  it('forgets the record on sign-out', async () => {
    const t = setup();
    await t.guard.resumed('u1');
    await t.guard.signedOut();
    expect(t.mem.items.has(IDLE_STATE_KEY)).toBe(false);
    expect(await t.guard.tick()).toBe('active');
    expect(t.signOuts()).toBe(0);
  });
});

function rpcClient(result: { data: unknown; error: { code?: string } | null } | 'throw') {
  const calls: { fn: string; args?: Record<string, unknown> }[] = [];
  const client: RpcClient = {
    rpc: async (fn, args) => {
      calls.push({ fn, args });
      if (result === 'throw') throw new Error('offline');
      return result;
    },
  };
  return { client, calls };
}

describe('saving the idle timeout (TC-3.3-3, TC-3.3-4)', () => {
  it('saves a value inside the limits through the person\'s own function', async () => {
    const { client, calls } = rpcClient({ data: 45, error: null });
    expect(await saveIdleMinutes(client, ' 45 ')).toEqual({ ok: true, minutes: 45, message: IDLE_MESSAGES.saved });
    expect(calls).toEqual([{ fn: 'set_my_idle_timeout', args: { p_minutes: 45 } }]);
  });
  it('refuses values outside the limits with a plain message and no call', async () => {
    const { client, calls } = rpcClient({ data: 1, error: null });
    for (const typed of ['4', '1', '241', '', 'ten', '30.5']) {
      expect(await saveIdleMinutes(client, typed)).toEqual({ ok: false, message: IDLE_MESSAGES.outOfRange });
    }
    expect(calls).toHaveLength(0);
  });
  it('shows the same plain message when the database refuses the value', async () => {
    const { client } = rpcClient({ data: null, error: { code: '22023' } });
    expect(await saveIdleMinutes(client, '30')).toEqual({ ok: false, message: IDLE_MESSAGES.outOfRange });
  });
  it('says the account has no household when the database answers not_allowed', async () => {
    const { client } = rpcClient({ data: null, error: { code: '42501' } });
    expect(await saveIdleMinutes(client, '30')).toEqual({ ok: false, message: IDLE_MESSAGES.notAllowed });
    expect(IDLE_MESSAGES.notAllowed).not.toBe(IDLE_MESSAGES.failed);
    expect(IDLE_MESSAGES.notAllowed).not.toMatch(/connection/i);
  });
  it('says it could not save on any other error or no network', async () => {
    for (const code of ['PGRST301', '500', undefined]) {
      expect(await saveIdleMinutes(rpcClient({ data: null, error: { code } }).client, '30')).toEqual({
        ok: false,
        message: IDLE_MESSAGES.failed,
      });
    }
    expect(await saveIdleMinutes(rpcClient('throw').client, '30')).toEqual({ ok: false, message: IDLE_MESSAGES.failed });
  });
  it('reads the person\'s own value, or nothing on an error', async () => {
    expect(await loadIdleMinutes(rpcClient({ data: 60, error: null }).client)).toBe(60);
    expect(await loadIdleMinutes(rpcClient({ data: null, error: { code: '42501' } }).client)).toBeNull();
    expect(await loadIdleMinutes(rpcClient('throw').client)).toBeNull();
  });
});

describe('coming back to the front without a blank frame (no flicker on return)', () => {
  const signedIn = (id: string) => ({ status: 'signed-in', session: { user: { id } } });
  it('keeps the screen for the same person inside the idle time', async () => {
    const t = setup();
    await t.guard.resumed('u1');
    t.advance(29 * MIN);
    expect(t.guard.stillActive('u1')).toBe(true);
    expect(keepScreenOnReturn(signedIn('u1'), t.guard, 'u1')).toBe(true);
  });
  it('shows loading once the idle time has passed, so nothing shows before the lock or sign-out', async () => {
    const t = setup();
    await t.guard.resumed('u1');
    t.advance(30 * MIN);
    expect(t.guard.stillActive('u1')).toBe(false);
    expect(keepScreenOnReturn(signedIn('u1'), t.guard, 'u1')).toBe(false);
  });
  it('shows loading when the clock went back, for another person, or with no record', async () => {
    const t = setup();
    expect(t.guard.stillActive('u1')).toBe(false);
    await t.guard.resumed('u1');
    expect(t.guard.stillActive('u2')).toBe(false);
    t.advance(-MIN);
    expect(t.guard.stillActive('u1')).toBe(false);
    expect(keepScreenOnReturn(signedIn('u1'), null, 'u1')).toBe(false);
  });
  it('keeps the loading frame for locked, loading, code and other-person screens', async () => {
    const t = setup();
    await t.guard.resumed('u1');
    expect(keepScreenOnReturn({ status: 'locked' }, t.guard, 'u1')).toBe(false);
    expect(keepScreenOnReturn({ status: 'loading' }, t.guard, 'u1')).toBe(false);
    expect(keepScreenOnReturn({ status: 'needs-code', session: { user: { id: 'u1' } } }, t.guard, 'u1')).toBe(false);
    expect(keepScreenOnReturn(signedIn('u2'), t.guard, 'u1')).toBe(false);
  });
  it('is the only way the return skips loading, and the check still runs every time', () => {
    const src = readFileSync(resolve(__dirname, 'session.tsx'), 'utf8');
    expect(src).toMatch(/!keepScreenOnReturn\(stateRef\.current, idle, session\.user\.id\)\) \{\s*setState\(\{ status: 'loading' \}\);\s*\}\s*void check\(session\);/);
  });
});
