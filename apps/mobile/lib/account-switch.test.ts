// STEW-141 (DIP-STEW-141): switching accounts on one phone opens the new person's Home on the
// first try, and nothing of the previous person is applied to them.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COLOUR_STORAGE_KEY, forgetLastPair } from './colour-pair';
import { FONT_STORAGE_KEY, forgetLastFont } from './body-font';
import { faceKey } from './face-unlock';
import { beginFreshSignIn, isFreshSignIn } from './fresh-sign-in';
import { createIdleGuard, IDLE_STATE_KEY, TOUCH_WRITE_INTERVAL_MS } from './idle';
import type { AuthStorage } from './secure-storage';

const ROOT = join(__dirname, '..');
const read = (...parts: string[]) => readFileSync(join(ROOT, ...parts), 'utf8');
const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 14, 19, 0, 0);

/** A store whose writes can be held, to replay a write finishing after a sign-out. */
function heldStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  let holdNext: 'get' | 'set' | null = null;
  let release: (() => void) | null = null;
  const wait = () =>
    new Promise<void>((resolve) => {
      release = resolve;
    });
  const storage: AuthStorage = {
    getItem: async (k) => {
      const value = items.get(k) ?? null;
      if (holdNext === 'get') {
        holdNext = null;
        await wait();
      }
      return value;
    },
    setItem: async (k, v) => {
      if (holdNext === 'set') {
        holdNext = null;
        await wait();
      }
      items.set(k, v);
    },
    removeItem: async (k) => {
      items.delete(k);
    },
  };
  return {
    storage,
    items,
    hold: (what: 'get' | 'set') => {
      holdNext = what;
    },
    release: () => release?.(),
  };
}

function setup(initial: Record<string, string> = {}, withLock = false) {
  const mem = heldStorage(initial);
  let now = T0;
  let signOuts = 0;
  const guard = createIdleGuard({
    storage: mem.storage,
    now: () => now,
    signOut: async () => {
      signOuts += 1;
    },
    fetchMinutes: async () => 30,
    ...(withLock ? { lock: async () => false } : {}),
  });
  return {
    guard,
    mem,
    advance: (ms: number) => {
      now += ms;
    },
    signOuts: () => signOuts,
    stored: () => JSON.parse(mem.items.get(IDLE_STATE_KEY) ?? 'null'),
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const recordOf = (userId: string) => ({ [IDLE_STATE_KEY]: JSON.stringify({ userId, minutes: 30, lastActiveMs: T0 }) });

describe('D-1: a write that began before a sign-out never puts the old record back', () => {
  it('resumed() whose read finishes after the sign-out', async () => {
    const t = setup(recordOf('a'));
    t.mem.hold('get');
    const pending = t.guard.resumed('a');
    await flush();
    await t.guard.signedOut();
    t.mem.release();
    expect(await pending).toBe('expired');
    // Nothing written back, and no second sign-out.
    expect(t.stored()).toBeNull();
    expect(t.signOuts()).toBe(0);
  });

  it('a read under way when the same person signs in again counts their new record', async () => {
    const t = setup(recordOf('a'));
    t.mem.hold('get');
    const pending = t.guard.resumed('a');
    await flush();
    await t.guard.startFresh('a');
    t.mem.release();
    expect(await pending).toBe('active');
    expect(t.stored()?.userId).toBe('a');
  });

  it('resumed() whose write finishes after the sign-out leaves no record', async () => {
    const t = setup(recordOf('a'));
    t.mem.hold('set');
    const pending = t.guard.resumed('a');
    await flush();
    await t.guard.signedOut();
    t.mem.release();
    await pending;
    expect(t.stored()).toBeNull();
  });

  it('touched() whose write finishes after the sign-out leaves no record', async () => {
    const t = setup();
    await t.guard.resumed('a');
    t.advance(TOUCH_WRITE_INTERVAL_MS);
    t.mem.hold('set');
    const pending = t.guard.touched();
    await flush();
    await t.guard.signedOut();
    t.mem.release();
    await pending;
    expect(t.stored()).toBeNull();
  });

  it('backgrounded() whose write finishes after the sign-out leaves no record', async () => {
    const t = setup();
    await t.guard.resumed('a');
    t.mem.hold('set');
    const pending = t.guard.backgrounded();
    await flush();
    await t.guard.signedOut();
    t.mem.release();
    await pending;
    expect(t.stored()).toBeNull();
  });

  it('a late write from before a new sign-in leaves the new person\'s record in place', async () => {
    const t = setup();
    await t.guard.resumed('a');
    t.mem.hold('set');
    const pending = t.guard.backgrounded();
    await flush();
    await t.guard.startFresh('b');
    t.mem.release();
    await pending;
    expect(t.stored()?.userId).toBe('b');
  });

  it('the touch on Sign out, then the next person signs in: Home on the first try', async () => {
    const t = setup();
    await t.guard.resumed('a');
    t.advance(TOUCH_WRITE_INTERVAL_MS);
    t.mem.hold('set');
    const touch = t.guard.touched();
    await flush();
    await t.guard.signedOut();
    t.mem.release();
    await touch;
    expect(await t.guard.resumed('b')).toBe('active');
    expect(t.signOuts()).toBe(0);
  });
});

describe('D-2: a new sign-in starts its own record', () => {
  it('replaces another person\'s record, and the check that follows is active', async () => {
    const t = setup(recordOf('a'), true);
    t.advance(5 * MIN);
    await t.guard.startFresh('b');
    expect(t.stored()).toEqual({ userId: 'b', minutes: 30, lastActiveMs: T0 + 5 * MIN, signedInMs: T0 + 5 * MIN });
    expect(await t.guard.resumed('b')).toBe('active');
    expect(t.signOuts()).toBe(0);
  });

  it('without a new sign-in, another person\'s record still signs out (fail closed unchanged)', async () => {
    const t = setup(recordOf('a'));
    expect(await t.guard.resumed('b')).toBe('expired');
    expect(t.signOuts()).toBe(1);
    expect(t.stored()).toBeNull();
  });

  it('the idle minutes still count after a new sign-in', async () => {
    const t = setup();
    await t.guard.startFresh('b');
    await t.guard.resumed('b');
    t.advance(31 * MIN);
    expect(await t.guard.tick()).toBe('expired');
  });
});

describe('only a sign-in from the Sign in screen counts as new (D-2, D-3)', () => {
  it('a session that arrives while signed out', () => {
    expect(isFreshSignIn('signed-out', 'SIGNED_IN')).toBe(true);
  });
  it('never the start-up event, even when signed out', () => {
    expect(isFreshSignIn('signed-out', 'INITIAL_SESSION')).toBe(false);
  });
  it('never a restored session, a token refresh or a Face ID unlock', () => {
    // supabase-js sends SIGNED_IN when it restores a stored session: the app is loading or signed in.
    expect(isFreshSignIn('loading', 'SIGNED_IN')).toBe(false);
    expect(isFreshSignIn('signed-in', 'SIGNED_IN')).toBe(false);
    expect(isFreshSignIn('signed-in', 'TOKEN_REFRESHED')).toBe(false);
    // A Face ID unlock refreshes the session while the app is locked.
    expect(isFreshSignIn('locked', 'TOKEN_REFRESHED')).toBe(false);
    expect(isFreshSignIn('locked', 'SIGNED_IN')).toBe(false);
    // The two-step code passing.
    expect(isFreshSignIn('needs-code', 'MFA_CHALLENGE_VERIFIED')).toBe(false);
  });
});

describe('D-3: Face ID starts off for the person signing in', () => {
  function faceStore(initial: Record<string, string>) {
    const items = new Map(Object.entries(initial));
    const storage: AuthStorage = {
      getItem: async (k) => items.get(k) ?? null,
      setItem: async (k, v) => void items.set(k, v),
      removeItem: async (k) => void items.delete(k),
    };
    return { storage, items };
  }

  it('a new sign-in removes that person\'s Face ID setting and starts the idle record', async () => {
    const face = faceStore({ [faceKey('b')]: JSON.stringify({ userId: 'b', failures: 0 }) });
    const started: string[] = [];
    await beginFreshSignIn({ idle: { startFresh: async (id) => void started.push(id) }, faceStorage: face.storage }, 'b');
    expect(started).toEqual(['b']);
    expect(face.items.has(faceKey('b'))).toBe(false);
  });

  it('leaves other people\'s Face ID settings alone and never throws', async () => {
    const face = faceStore({ [faceKey('a')]: JSON.stringify({ userId: 'a', failures: 0 }) });
    await expect(
      beginFreshSignIn({ idle: { startFresh: async () => Promise.reject(new Error('x')) }, faceStorage: face.storage }, 'b'),
    ).resolves.toBeUndefined();
    expect(face.items.has(faceKey('a'))).toBe(true);
  });

  it('the session runs it only behind isFreshSignIn, before the check, and the unlock path never does', () => {
    const src = read('lib', 'session.tsx');
    expect(src.match(/beginFreshSignIn\(/g)).toHaveLength(1);
    expect(src).toMatch(/const fresh = isFreshSignIn\(before\.status, event\);/);
    expect(src).toMatch(/if \(fresh\) await beginFreshSignIn\(\{ idle, faceStorage: faceStorage\(\) \}, session\.user\.id\);\s*await check\(session\);/);
    // The unlock's own refresh returns before the fresh check is ever reached.
    const handler = src.slice(src.indexOf('onAuthStateChange'));
    expect(handler.indexOf('if (unlocking.current) return;')).toBeLessThan(handler.indexOf('isFreshSignIn('));
    // The unlock itself never removes Face ID.
    const unlock = src.slice(src.indexOf('const unlock = useCallback'), src.indexOf('return (\n    <AuthContext'));
    expect(unlock).not.toMatch(/forgetFace|beginFreshSignIn/);
  });
});

describe('D-4: the kept font and colour pair go on sign-out', () => {
  function store(initial: Record<string, string>, failing = false) {
    const items = new Map(Object.entries(initial));
    const storage: Pick<AuthStorage, 'removeItem'> = {
      removeItem: async (k) => {
        if (failing) throw new Error('locked');
        items.delete(k);
      },
    };
    return { storage, items };
  }

  it('forgetLastFont and forgetLastPair remove the kept values', async () => {
    const s = store({ [FONT_STORAGE_KEY]: 'lora', [COLOUR_STORAGE_KEY]: 'forest' });
    await forgetLastFont(s.storage);
    await forgetLastPair(s.storage);
    expect(s.items.size).toBe(0);
  });

  it('never throw when the store fails', async () => {
    const s = store({}, true);
    await expect(forgetLastFont(s.storage)).resolves.toBeUndefined();
    await expect(forgetLastPair(s.storage)).resolves.toBeUndefined();
  });

  it('both providers forget and show the defaults once signed out', () => {
    const font = read('components', 'BodyFontProvider.tsx');
    expect(font).toMatch(/if \(!ready \|\| state\.status !== 'signed-out'\) return;\s*void forgetLastFont\(storage\);\s*if \(chooser\.loaded\(DEFAULT_BODY_FONT\)\) setFont\(DEFAULT_BODY_FONT\);/);
    const pair = read('components', 'ColourPairProvider.tsx');
    expect(pair).toMatch(/if \(!ready \|\| state\.status !== 'signed-out'\) return;\s*void forgetLastPair\(storage\);\s*if \(chooser\.loaded\(DEFAULT_COLOR_PAIR\)\) setPair\(DEFAULT_COLOR_PAIR\);/);
  });
});
