// Face ID (or a fingerprint) to reopen a locked session (S11.10; DIP-S11.10 B-1 (a) to B-5 (a),
// D-1 to D-3, and the reviewer's build notes 1 to 6).
// With it on, the idle timeout locks instead of signing out: the session stays in secure storage,
// nothing from the household is drawn, and token refresh is held. Only the phone's strong biometric
// check reopens it, never the phone's passcode. A cancel, a phone error, five failed tries in a row,
// a session past 14 days from the last full sign-in on this phone, or biometrics that were removed
// from the phone each end in a full sign-out, exactly as the idle timeout does today.
// The 14 days are counted on this phone, from its own clock: a convenience, not a server rule.
// The phone's check can't tell whose face or finger it is (B-4's small print).
import type { AuthStorage } from './secure-storage';

/** B-3 (a): a locked session can be reopened this long after the last full sign-in on this phone. */
export const FACE_UNLOCK_DAYS = 14;
export const FACE_UNLOCK_MS = FACE_UNLOCK_DAYS * 24 * 60 * 60 * 1000;
/** Build note 6: this many failed tries in a row signs out. */
export const FACE_FAILURES_MAX = 5;

export const FACE_KEY_PREFIX = 'ohh.face.';
/** The secure-store key for this person on this phone (D-1). */
export function faceKey(userId: string): string {
  return `${FACE_KEY_PREFIX}${userId}`;
}

/** What the phone has: Face ID, a face, or a fingerprint. Null: no strong biometric set up. */
export type BiometricKind = 'face-id' | 'face' | 'fingerprint';

/** One check's outcome. `fail`: didn't match, may try again; `cancel`/`error`: sign out. */
export type BiometricResult = 'pass' | 'fail' | 'cancel' | 'error';

/** The phone's biometrics, through expo-local-authentication in lib/biometrics.ts; a stand-in in tests. */
export interface Biometrics {
  /** The strong biometric set up on the phone now, or null (build notes 1, 2). */
  available(): Promise<BiometricKind | null>;
  /** One check, with the passcode never offered (B-2 (a)). */
  check(prompt: string): Promise<BiometricResult>;
}

export interface FaceRecord {
  userId: string;
  /** Failed tries in a row since the last pass (build note 6). */
  failures: number;
}

export const FACE_TEXT = {
  heading: { 'face-id': 'Face ID', face: 'Face unlock', fingerprint: 'Fingerprint unlock' },
  // STEW-184 D-5 (owner, Dec 21): the explanation sits where it is turned on, shown on or off.
  about: 'Reopen Steward with your face or fingerprint when it locks after the minutes above, or after you sign out, instead of typing your password.',
  warning: 'Anyone whose face or fingerprint is saved on this phone can open your Steward.',
  keptNote: 'Signing out keeps a locked sign-in on this phone for 14 days from your last password sign-in. To end it, tap Sign out completely on the Sign in screen, or turn this off.',
  on: 'On for this phone.',
  off: 'Off for this phone.',
  turnOn: { 'face-id': 'Turn on Face ID', face: 'Turn on face unlock', fingerprint: 'Turn on fingerprint unlock' },
  turnOff: { 'face-id': 'Turn off Face ID', face: 'Turn off face unlock', fingerprint: 'Turn off fingerprint unlock' },
  notPassed: 'The check didn’t pass, so it’s still off.',
  failed: 'Couldn’t change this. Try again.',
  promptTurnOn: 'Turn on unlock for Steward',
  promptUnlock: 'Unlock Steward',
  lockTitle: 'Steward is locked',
  lockBody: 'It locked after the minutes you set without use.',
  /** STEW-184 D-2: the screen after Sign out with Face ID on. */
  signedOutTitle: 'Sign in',
  signedOutBody: 'You signed out. Your face or fingerprint signs you back in on this phone.',
  signInWith: { 'face-id': 'Sign in with Face ID', face: 'Sign in with your face', fingerprint: 'Sign in with fingerprint' },
  signOutCompletely: 'Sign out completely',
  signOutCompletelyNote: 'Then sign in with a password, or as someone else.',
  /** D-8: the kept session couldn't be refreshed (for example after a password change elsewhere). */
  sessionEnded: 'Your sign-in ended. Sign in with your password.',
  unlock: { 'face-id': 'Unlock with Face ID', face: 'Unlock with your face', fingerprint: 'Unlock with fingerprint' },
  signIn: 'Sign in with password',
  tryAgain: 'That didn’t match. Try again.',
  checking: 'Checking…',
  /** DIP-STEW-146 D-2 (B-1 default): Face ID is turned off for Steward in the iPhone's Settings. */
  blocked: 'Face ID is turned off for Steward. To use it, open the iPhone’s Settings, tap Steward and turn on Face ID.',
  openSettings: 'Open iPhone Settings',
} as const;

function parseFace(raw: string | null, userId: string): FaceRecord | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const v = value as Record<string, unknown>;
    if (v.userId !== userId || typeof v.failures !== 'number' || !Number.isInteger(v.failures) || v.failures < 0) return null;
    return { userId, failures: v.failures };
  } catch {
    return null;
  }
}

/** This person's record on this phone; null means off (an unreadable or another person's record counts as off). */
export async function readFace(storage: AuthStorage, userId: string): Promise<FaceRecord | null> {
  const raw = await storage.getItem(faceKey(userId)).catch(() => null);
  return parseFace(raw, userId);
}

async function remove(storage: AuthStorage, userId: string): Promise<void> {
  await storage.removeItem(faceKey(userId)).catch(() => undefined);
}

/** Within B-3's days from the last full sign-in on this phone. A missing or future time fails closed. */
export function withinDays(signedInMs: number | undefined, now: number): boolean {
  return typeof signedInMs === 'number' && Number.isFinite(signedInMs) && signedInMs <= now && now - signedInMs < FACE_UNLOCK_MS;
}

export interface LockDeps {
  storage: AuthStorage;
  biometrics: Biometrics;
  now: () => number;
}

/**
 * When the idle time has passed for a trustworthy record of this person: lock (true) or sign out
 * as today (false). Biometrics no longer set up turns the setting off (build note 2).
 */
export async function shouldLock(deps: LockDeps, userId: string, signedInMs: number | undefined): Promise<boolean> {
  const face = await readFace(deps.storage, userId);
  if (face === null) return false;
  const kind = await deps.biometrics.available().catch(() => null);
  if (kind === null) {
    await remove(deps.storage, userId);
    return false;
  }
  return withinDays(signedInMs, deps.now());
}

/** What the lock screen does after a tap on Unlock. `cancelled`: the person backed out; nothing ends (STEW-184 D-2). */
export type UnlockOutcome = 'unlocked' | 'try-again' | 'cancelled' | 'sign-out';

/**
 * One unlock try (B-1, B-2, B-3; build notes 2, 5, 6). Checks again that the setting is on, the
 * biometric is still set up and the 14 days haven't passed before asking the phone.
 */
export async function tryUnlock(
  deps: LockDeps,
  userId: string,
  signedInMs: number | undefined,
  options: { cancelKeeps?: boolean } = {},
): Promise<UnlockOutcome> {
  const face = await readFace(deps.storage, userId);
  if (face === null || !withinDays(signedInMs, deps.now())) return 'sign-out';
  const kind = await deps.biometrics.available().catch(() => null);
  if (kind === null) {
    await remove(deps.storage, userId);
    return 'sign-out';
  }
  const result = await deps.biometrics.check(FACE_TEXT.promptUnlock).catch((): BiometricResult => 'error');
  if (result === 'pass') {
    if (face.failures !== 0) await deps.storage.setItem(faceKey(userId), JSON.stringify({ userId, failures: 0 }));
    return 'unlocked';
  }
  if (result === 'fail') {
    const failures = face.failures + 1;
    if (failures >= FACE_FAILURES_MAX) return 'sign-out';
    try {
      await deps.storage.setItem(faceKey(userId), JSON.stringify({ userId, failures }));
    } catch {
      // A count that can't be kept can't be trusted: fail closed.
      return 'sign-out';
    }
    return 'try-again';
  }
  // STEW-184 D-2: on the signed-out screen a cancel stays there; a tap by mistake costs nothing.
  if (result === 'cancel' && options.cancelKeeps) return 'cancelled';
  return 'sign-out';
}

export type TurnOnResult = 'on' | 'not-passed' | 'unavailable' | 'failed';

/** Turning on needs one pass first (B-4 (a)). */
export async function turnOnFace(deps: Pick<LockDeps, 'storage' | 'biometrics'>, userId: string): Promise<TurnOnResult> {
  try {
    if ((await deps.biometrics.available()) === null) return 'unavailable';
    const result = await deps.biometrics.check(FACE_TEXT.promptTurnOn);
    if (result !== 'pass') return 'not-passed';
    const record: FaceRecord = { userId, failures: 0 };
    await deps.storage.setItem(faceKey(userId), JSON.stringify(record));
    return 'on';
  } catch {
    return 'failed';
  }
}

/** Turning off, or signing out, removes it from this phone (B-4 (a)). */
export async function turnOffFace(storage: AuthStorage, userId: string): Promise<boolean> {
  try {
    await storage.removeItem(faceKey(userId));
    return true;
  } catch {
    return false;
  }
}

/** Sign-out removes it for this person on this phone (B-4 (a)). */
export async function forgetFace(storage: AuthStorage, userId: string): Promise<void> {
  await remove(storage, userId);
}
