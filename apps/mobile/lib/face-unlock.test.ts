import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  FACE_FAILURES_MAX,
  FACE_TEXT,
  FACE_UNLOCK_MS,
  faceKey,
  forgetFace,
  readFace,
  shouldLock,
  tryUnlock,
  turnOffFace,
  turnOnFace,
  withinDays,
  type BiometricKind,
  type BiometricResult,
  type Biometrics,
} from './face-unlock';
import { createIdleGuard, IDLE_STATE_KEY, type IdleRecord } from './idle';
import type { AuthStorage } from './secure-storage';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const T0 = Date.UTC(2026, 11, 14, 15, 0, 0);
const ME = 'user-1';
const OTHER = 'user-2';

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

function fakeBiometrics(kind: BiometricKind | null = 'face-id', answers: BiometricResult[] = []) {
  const prompts: string[] = [];
  const biometrics: Biometrics = {
    available: vi.fn(async () => kind),
    check: vi.fn(async (prompt: string) => {
      prompts.push(prompt);
      return answers.shift() ?? 'pass';
    }),
  };
  return { biometrics, prompts, setKind: (k: BiometricKind | null) => (kind = k) };
}

const faceOn = (userId = ME, failures = 0) => ({ [faceKey(ME)]: JSON.stringify({ userId, failures }) });

/** An idle guard with Face ID wired as the app wires it. */
function guardWith(opts: { face?: Record<string, string>; kind?: BiometricKind | null; idle?: IdleRecord } = {}) {
  const mem = memoryStorage({
    ...(opts.face ?? {}),
    ...(opts.idle ? { [IDLE_STATE_KEY]: JSON.stringify(opts.idle) } : {}),
  });
  const bio = fakeBiometrics(opts.kind === undefined ? 'face-id' : opts.kind);
  let now = T0;
  let signOuts = 0;
  const deps = { storage: mem.storage, biometrics: bio.biometrics, now: () => now };
  const guard = createIdleGuard({
    storage: mem.storage,
    now: () => now,
    signOut: async () => {
      signOuts += 1;
    },
    fetchMinutes: async () => 30,
    lock: (record) => shouldLock(deps, record.userId, record.signedInMs),
  });
  return {
    guard,
    deps,
    mem,
    bio,
    advance: (ms: number) => {
      now += ms;
    },
    signOuts: () => signOuts,
  };
}

describe('TC-11.10-1: with Face ID on, the idle time locks instead of signing out', () => {
  it('a fresh sign-in keeps when it happened, for the 14 days', async () => {
    const t = guardWith({ face: faceOn() });
    expect(await t.guard.resumed(ME)).toBe('active');
    expect(JSON.parse(t.mem.items.get(IDLE_STATE_KEY)!)).toMatchObject({ userId: ME, signedInMs: T0 });
  });

  it('the timer, a touch, or reopening after the minutes all lock; nothing is signed out', async () => {
    for (const how of ['tick', 'touched', 'resumed'] as const) {
      const t = guardWith({ face: faceOn() });
      await t.guard.resumed(ME);
      t.advance(31 * MIN);
      const result = how === 'resumed' ? await t.guard.resumed(ME) : await t.guard[how]();
      expect(result).toBe('locked');
      expect(t.signOuts()).toBe(0);
      expect(t.mem.items.has(IDLE_STATE_KEY)).toBe(true);
      expect(t.guard.lockedRecord()).toMatchObject({ userId: ME, signedInMs: T0 });
      expect(t.guard.msUntilExpiry()).toBeNull();
    }
  });

  it('a pass reopens the session and the idle count starts again', async () => {
    const t = guardWith({ face: faceOn() });
    await t.guard.resumed(ME);
    t.advance(31 * MIN);
    await t.guard.tick();
    const locked = t.guard.lockedRecord()!;
    expect(await tryUnlock(t.deps, ME, locked.signedInMs)).toBe('unlocked');
    await t.guard.unlocked();
    expect(t.guard.lockedRecord()).toBeNull();
    expect(t.guard.msUntilExpiry()).toBe(30 * MIN);
    expect(JSON.parse(t.mem.items.get(IDLE_STATE_KEY)!)).toMatchObject({ lastActiveMs: T0 + 31 * MIN, signedInMs: T0 });
  });

  it('reopening the app while locked locks again (the lock isn’t lost by closing the app)', async () => {
    const t = guardWith({ face: faceOn() });
    await t.guard.resumed(ME);
    t.advance(31 * MIN);
    expect(await t.guard.tick()).toBe('locked');
    t.advance(5 * MIN);
    expect(await t.guard.resumed(ME)).toBe('locked');
  });

  it('asks the phone with the passcode never offered, on the lock screen’s words', async () => {
    const source = readFileSync(resolve(__dirname, 'biometrics.ts'), 'utf8');
    expect(source).toMatch(/disableDeviceFallback: true/);
    expect(source).toMatch(/biometricsSecurityLevel: 'strong'/);
    const t = guardWith({ face: faceOn() });
    await tryUnlock(t.deps, ME, T0);
    expect(t.bio.prompts).toEqual([FACE_TEXT.promptUnlock]);
  });

  it('while locked, the app holds token refresh and shows no session to the screens', () => {
    const session = readFileSync(resolve(__dirname, 'session.tsx'), 'utf8');
    expect(session).toMatch(/\{ status: 'locked'; userId: string; kind: BiometricKind \| null; afterSignOut\?: boolean \}/);
    expect(session).toMatch(/holdTokenRefresh\(true\)/);
    // The unlock refreshes with the server before any state with a session is set.
    const unlockBody = session.slice(session.indexOf('const unlock = useCallback'));
    expect(unlockBody.indexOf('refreshSession()')).toBeGreaterThan(-1);
    // DIP-S3.6-F1: the state is worked out (stateFor) and set only after the refresh.
    expect(unlockBody.indexOf('refreshSession()')).toBeLessThan(unlockBody.indexOf('await stateFor(client, session)'));
    expect(unlockBody.indexOf('await stateFor(client, session)')).toBeLessThan(unlockBody.indexOf('setState(next)'));
    const layout = readFileSync(resolve(__dirname, '../app/_layout.tsx'), 'utf8');
    expect(layout).toMatch(/display: locked \? 'none' : 'flex'/);
    expect(layout).toMatch(/key=\{generation\}/);
  });
});

describe('TC-11.10-2: no record, or a record that can’t be trusted, signs out as today', () => {
  it('Face ID off: the idle time signs out, as before this story', async () => {
    const t = guardWith();
    await t.guard.resumed(ME);
    t.advance(31 * MIN);
    expect(await t.guard.tick()).toBe('expired');
    expect(t.signOuts()).toBe(1);
  });

  it('another person’s Face ID record, or an unreadable one, counts as off', async () => {
    await expect(readFace(memoryStorage(faceOn(OTHER)).storage, ME)).resolves.toBeNull();
    await expect(readFace(memoryStorage({ [faceKey(ME)]: '{nope' }).storage, ME)).resolves.toBeNull();
    await expect(readFace(memoryStorage({ [faceKey(ME)]: JSON.stringify({ userId: ME, failures: -1 }) }).storage, ME)).resolves.toBeNull();
    const t = guardWith({ face: faceOn(OTHER) });
    await t.guard.resumed(ME);
    t.advance(31 * MIN);
    expect(await t.guard.tick()).toBe('expired');
  });

  it('an idle record from before this story (no sign-in time) never locks', async () => {
    const t = guardWith({ face: faceOn(), idle: { userId: ME, minutes: 30, lastActiveMs: T0 } });
    t.advance(31 * MIN);
    expect(await t.guard.resumed(ME)).toBe('expired');
    expect(t.signOuts()).toBe(1);
  });

  it('another person’s idle record, a bad one, or a clock that went back signs out without a lock', async () => {
    const other = guardWith({ face: faceOn(), idle: { userId: OTHER, minutes: 30, lastActiveMs: T0 - 40 * MIN, signedInMs: T0 - DAY } });
    expect(await other.guard.resumed(ME)).toBe('expired');
    const bad = guardWith({ face: faceOn(), idle: { userId: ME, minutes: 30, lastActiveMs: T0, signedInMs: 'x' as unknown as number } });
    expect(await bad.guard.resumed(ME)).toBe('expired');
    const back = guardWith({ face: faceOn(), idle: { userId: ME, minutes: 30, lastActiveMs: T0 + 60 * MIN, signedInMs: T0 - DAY } });
    expect(await back.guard.resumed(ME)).toBe('expired');
  });

  it('a lock check that fails signs out', async () => {
    const t = guardWith({ face: faceOn() });
    t.bio.biometrics.available = vi.fn(async () => {
      throw new Error('no module');
    });
    await t.guard.resumed(ME);
    t.advance(31 * MIN);
    expect(await t.guard.tick()).toBe('expired');
  });

  it('a phone whose face or fingerprint was removed: the next lock is a sign-out and the setting turns off', async () => {
    const t = guardWith({ face: faceOn() });
    await t.guard.resumed(ME);
    t.bio.setKind(null);
    t.advance(31 * MIN);
    expect(await t.guard.tick()).toBe('expired');
    expect(t.mem.items.has(faceKey(ME))).toBe(false);
  });
});

describe('TC-11.10-3: a fail, a cancel, the passcode, or past 14 days signs out', () => {
  const signedIn = T0 - DAY;

  it.each([
    ['a cancel (or the phone’s passcode button)', 'cancel'],
    ['a phone error or lockout', 'error'],
  ] as const)('%s signs out', async (_name, answer) => {
    const { storage } = memoryStorage(faceOn());
    const { biometrics } = fakeBiometrics('face-id', [answer]);
    expect(await tryUnlock({ storage, biometrics, now: () => T0 }, ME, signedIn)).toBe('sign-out');
  });

  it('a non-match lets them try again, and five in a row sign out', async () => {
    const { storage, items } = memoryStorage(faceOn());
    const { biometrics } = fakeBiometrics('face-id', Array<BiometricResult>(FACE_FAILURES_MAX).fill('fail'));
    const deps = { storage, biometrics, now: () => T0 };
    for (let i = 1; i < FACE_FAILURES_MAX; i += 1) {
      expect(await tryUnlock(deps, ME, signedIn)).toBe('try-again');
      expect(JSON.parse(items.get(faceKey(ME))!)).toEqual({ userId: ME, failures: i });
    }
    expect(await tryUnlock(deps, ME, signedIn)).toBe('sign-out');
  });

  it('the count is kept on the phone, so closing the app doesn’t reset it; a pass does', async () => {
    const { storage, items } = memoryStorage(faceOn(ME, FACE_FAILURES_MAX - 1));
    expect(await tryUnlock({ storage, biometrics: fakeBiometrics('face-id', ['fail']).biometrics, now: () => T0 }, ME, signedIn)).toBe('sign-out');
    items.set(faceKey(ME), JSON.stringify({ userId: ME, failures: 3 }));
    expect(await tryUnlock({ storage, biometrics: fakeBiometrics('face-id', ['pass']).biometrics, now: () => T0 }, ME, signedIn)).toBe('unlocked');
    expect(JSON.parse(items.get(faceKey(ME))!)).toEqual({ userId: ME, failures: 0 });
  });

  it('a failed count that can’t be saved signs out', async () => {
    const { storage } = memoryStorage(faceOn());
    storage.setItem = async () => {
      throw new Error('locked keychain');
    };
    expect(await tryUnlock({ storage, biometrics: fakeBiometrics('face-id', ['fail']).biometrics, now: () => T0 }, ME, signedIn)).toBe('sign-out');
  });

  it('past 14 days from the last full sign-in: no lock, and an old lock can’t be reopened', async () => {
    expect(withinDays(T0, T0 + FACE_UNLOCK_MS - 1)).toBe(true);
    expect(withinDays(T0, T0 + FACE_UNLOCK_MS)).toBe(false);
    expect(withinDays(undefined, T0)).toBe(false);
    expect(withinDays(T0 + MIN, T0)).toBe(false);
    const t = guardWith({ face: faceOn(), idle: { userId: ME, minutes: 30, lastActiveMs: T0, signedInMs: T0 - 14 * DAY } });
    t.advance(31 * MIN);
    expect(await t.guard.resumed(ME)).toBe('expired');
    // Locked on day 13, opened on day 15.
    const { storage } = memoryStorage(faceOn());
    const { biometrics, prompts } = fakeBiometrics();
    expect(await tryUnlock({ storage, biometrics, now: () => T0 + 15 * DAY }, ME, T0)).toBe('sign-out');
    expect(prompts).toEqual([]);
  });

  it('Face ID turned off or removed from the phone while locked: Unlock signs out without asking', async () => {
    const { storage } = memoryStorage();
    const { biometrics, prompts } = fakeBiometrics();
    expect(await tryUnlock({ storage, biometrics, now: () => T0 }, ME, signedIn)).toBe('sign-out');
    const second = memoryStorage(faceOn());
    const gone = fakeBiometrics(null);
    expect(await tryUnlock({ storage: second.storage, biometrics: gone.biometrics, now: () => T0 }, ME, signedIn)).toBe('sign-out');
    expect(second.items.has(faceKey(ME))).toBe(false);
    expect([...prompts, ...gone.prompts]).toEqual([]);
  });

  it('Sign in with password and every sign-out remove Face ID for that person on this phone', () => {
    const session = readFileSync(resolve(__dirname, 'session.tsx'), 'utf8');
    expect(session).toMatch(/forgetFace\(faceStorage\(\), previous\)/);
    expect(session).toMatch(/signOut\(\{ scope: 'local' \}\)/);
  });
});

describe('turning on and off (B-4)', () => {
  it('needs one pass, on the turn-on words', async () => {
    const { storage, items } = memoryStorage();
    const bio = fakeBiometrics('fingerprint', ['pass']);
    expect(await turnOnFace({ storage, biometrics: bio.biometrics }, ME)).toBe('on');
    expect(bio.prompts).toEqual([FACE_TEXT.promptTurnOn]);
    expect(JSON.parse(items.get(faceKey(ME))!)).toEqual({ userId: ME, failures: 0 });
  });

  it.each(['fail', 'cancel', 'error'] as const)('a %s leaves it off', async (answer) => {
    const { storage, items } = memoryStorage();
    expect(await turnOnFace({ storage, biometrics: fakeBiometrics('face-id', [answer]).biometrics }, ME)).toBe('not-passed');
    expect(items.size).toBe(0);
  });

  it('a phone without a strong biometric can’t turn it on, and a phone error says so', async () => {
    const { storage } = memoryStorage();
    expect(await turnOnFace({ storage, biometrics: fakeBiometrics(null).biometrics }, ME)).toBe('unavailable');
    const broken = fakeBiometrics();
    broken.biometrics.check = async () => {
      throw new Error('no module');
    };
    expect(await turnOnFace({ storage, biometrics: broken.biometrics }, ME)).toBe('failed');
  });

  it('turning off and sign-out remove the record', async () => {
    const one = memoryStorage(faceOn());
    expect(await turnOffFace(one.storage, ME)).toBe(true);
    expect(one.items.size).toBe(0);
    const two = memoryStorage(faceOn());
    await forgetFace(two.storage, ME);
    expect(two.items.size).toBe(0);
  });

  it('the Settings section hides on a phone without a strong biometric (unless blocked), and says who can reopen', () => {
    const source = readFileSync(resolve(__dirname, '../components/FaceUnlockSection.tsx'), 'utf8');
    expect(source).toMatch(/if \(kind === 'loading'\) return null;\s*if \(kind === null && !blocked\) return null;/);
    expect(source).toMatch(/FACE_TEXT\.warning/);
    // STEW-184 D-5 (owner, Dec 21): the note and what Sign out now keeps, shown where it is turned on.
    expect(FACE_TEXT.warning).toBe('Anyone whose face or fingerprint is saved on this phone can open your Steward.');
    expect(source).toMatch(/FACE_TEXT\.keptNote/);
    expect(FACE_TEXT.keptNote).toContain('14 days');
    expect(FACE_TEXT.keptNote).toContain('Sign out completely');
  });
});

describe('STEW-146: Face ID turned off for Steward in the iPhone\u2019s Settings', () => {
  const source = readFileSync(resolve(__dirname, '../components/FaceUnlockSection.tsx'), 'utf8');

  it('locking still signs out and turns the setting off while Face ID is blocked (available() is null)', async () => {
    const t = guardWith({ face: faceOn(), kind: null, idle: { userId: ME, minutes: 30, lastActiveMs: T0, signedInMs: T0 } });
    await t.guard.resumed(ME);
    t.advance(31 * MIN);
    expect(await t.guard.tick()).toBe('expired');
    expect(t.signOuts()).toBe(1);
    expect(t.mem.items.has(faceKey(ME))).toBe(false);
  });

  it('unlocking still signs out while Face ID is blocked', async () => {
    const storage = memoryStorage(faceOn()).storage;
    expect(await tryUnlock({ storage, biometrics: fakeBiometrics(null).biometrics, now: () => T0 }, ME, T0 - DAY)).toBe('sign-out');
  });

  it('keeps the section with the blocked line and a button to the iPhone\u2019s Settings (D-2)', () => {
    expect(FACE_TEXT.blocked).toBe('Face ID is turned off for Steward. To use it, open the iPhone\u2019s Settings, tap Steward and turn on Face ID.');
    expect(FACE_TEXT.openSettings).toBe('Open iPhone Settings');
    expect(source).toContain('{FACE_TEXT.blocked}');
    expect(source).toContain('label={FACE_TEXT.openSettings}');
    expect(source).toContain('Linking.openSettings()');
    expect(source).toContain('setBlocked(found === null && isBlocked)');
  });

  it('reads the phone again when the app comes back and after a turn-on try that didn\u2019t pass (D-3)', () => {
    expect(source).toMatch(/AppState\.addEventListener\('change', \(next\) => \{\s*if \(next === 'active'\) void readPhone\(\);/);
    expect(source).toMatch(/setMessage\(result === 'not-passed' \? FACE_TEXT\.notPassed : FACE_TEXT\.failed\);[\s\S]{0,120}await readPhone\(\);/);
    expect(source).toContain('sub.remove()');
  });
});
