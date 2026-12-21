// The idle timeout on the phone (S3.3, DIP-S3.3 D-1, D-3, D-4; ATD DD-07, AA-2).
// The last time the person used the app is kept in the device's secure store next to the
// session. When the app opens, comes back to the front, or the person touches it after the
// set minutes, the session is signed out here and on the server (scope local revokes this
// device's refresh token). No record means a fresh sign-in (the record is removed whenever the
// app finds nobody signed in), so counting starts then. A record that cannot be trusted
// (unreadable, another person's, a clock that went backwards) signs out: fail closed.
// S11.10 (DIP-S11.10 D-3): with Face ID on for this person, `lock` says to lock instead of signing
// out, for a record that can be trusted. The record keeps the time of the last full sign-in on this
// phone (`signedInMs`, set when a fresh record starts); a record without it never locks.
// STEW-141 (DIP-STEW-141 D-1, D-2): a generation number drops writes that began before a sign-out or
// a new sign-in, so a write still under way can't put the previous person's record back; and a new
// password sign-in replaces whatever record is stored (`startFresh`) instead of meeting it as
// another person's.
import { IDLE_TIMEOUT_MINUTES, idleExpired, isIdleMinutes } from '@ohh/shared';
import type { AuthStorage } from './secure-storage';

export const IDLE_STATE_KEY = 'ohh.idle';
/** Writes of the last-use time at most this often while the person keeps touching the app. */
export const TOUCH_WRITE_INTERVAL_MS = 15_000;

export interface IdleRecord {
  userId: string;
  minutes: number;
  lastActiveMs: number;
  /** When this person last signed in in full on this phone (S11.10 B-3). */
  signedInMs?: number;
  /**
   * STEW-184 (DIP-STEW-184 D-1): the person signed out with Face ID on, so the session is kept
   * locked for a Face ID sign-in. Only an unlock or a full sign-out clears it.
   */
  kept?: true;
}

export interface IdleDeps {
  storage: AuthStorage;
  now: () => number;
  /** Signs out on this device and revokes its refresh token. */
  signOut: () => Promise<void>;
  /** The person's own setting from the database, or null when it cannot be read now. */
  fetchMinutes: () => Promise<number | null>;
  /** S11.10: lock instead of signing out for this trustworthy record? Absent or failing: sign out. */
  lock?: (record: IdleRecord) => Promise<boolean>;
}

export type IdleCheck = 'active' | 'expired' | 'locked';

function parseRecord(raw: string | null): IdleRecord | null | 'bad' {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return 'bad';
    const { userId, minutes, lastActiveMs, signedInMs, kept } = value as Record<string, unknown>;
    if (typeof userId !== 'string' || !isIdleMinutes(minutes) || typeof lastActiveMs !== 'number') return 'bad';
    if (signedInMs !== undefined && typeof signedInMs !== 'number') return 'bad';
    if (kept !== undefined && kept !== true) return 'bad';
    const record: IdleRecord = signedInMs === undefined ? { userId, minutes, lastActiveMs } : { userId, minutes, lastActiveMs, signedInMs };
    return kept === true ? { ...record, kept: true } : record;
  } catch {
    return 'bad';
  }
}

/** A record that can't be trusted for a lock: the clock went backwards or the time is unreadable. */
function clockWentBack(record: IdleRecord, now: number): boolean {
  if (!Number.isFinite(record.lastActiveMs)) return true;
  // STEW-183: with 0 (never) nothing is timed, so a clock change is no reason to sign out.
  return record.minutes !== IDLE_TIMEOUT_MINUTES.never && now < record.lastActiveMs;
}

export function createIdleGuard(deps: IdleDeps) {
  let current: IdleRecord | null = null;
  let locked: IdleRecord | null = null;
  let lastWriteMs = 0;
  // D-1: moves on at each sign-out and new sign-in; a write begun under an older one is dropped.
  let generation = 0;

  /** Puts the stored record back in line with the current one, after a write that lost a race. */
  async function settle() {
    await (current
      ? deps.storage.setItem(IDLE_STATE_KEY, JSON.stringify(current))
      : deps.storage.removeItem(IDLE_STATE_KEY)
    ).catch(() => undefined);
  }

  async function save(record: IdleRecord, gen: number = generation) {
    if (gen !== generation) return;
    current = record;
    lastWriteMs = record.lastActiveMs;
    await deps.storage.setItem(IDLE_STATE_KEY, JSON.stringify(record));
    // A sign-out or a new sign-in while this write was under way: the newer state wins.
    if (gen !== generation) await settle();
  }

  async function expire(): Promise<IdleCheck> {
    generation += 1;
    current = null;
    locked = null;
    await deps.storage.removeItem(IDLE_STATE_KEY).catch(() => undefined);
    await deps.signOut().catch(() => undefined);
    return 'expired';
  }

  /** The minutes passed for a record that can be trusted: lock when asked to, else sign out. */
  async function lockOrExpire(record: IdleRecord): Promise<IdleCheck> {
    const lock = deps.lock ? await deps.lock(record).catch(() => false) : false;
    if (!lock) return expire();
    current = null;
    locked = record;
    return 'locked';
  }

  async function refreshMinutes() {
    const gen = generation;
    const minutes = await deps.fetchMinutes().catch(() => null);
    if (current && isIdleMinutes(minutes) && minutes !== current.minutes) {
      await save({ ...current, minutes }, gen);
    }
  }

  function freshRecord(userId: string, now: number): IdleRecord {
    const fresh: IdleRecord = { userId, minutes: IDLE_TIMEOUT_MINUTES.default, lastActiveMs: now };
    // The last full sign-in time matters only where locking is offered (S11.10).
    return deps.lock ? { ...fresh, signedInMs: now } : fresh;
  }

  const guard = {
    /**
     * The app opened or came back to the front with a stored session. Signs out when the
     * set minutes have passed, or when the record is unreadable or another person's.
     */
    async resumed(userId: string): Promise<IdleCheck> {
      const gen = generation;
      const raw = await deps.storage.getItem(IDLE_STATE_KEY).catch(() => 'bad');
      // D-1: a sign-out or a new sign-in during the read: write nothing. Active only when the new
      // sign-in was this person's own (its record is already in place); the session layer drops the rest.
      if (gen !== generation) return current?.userId === userId ? 'active' : 'expired';
      const stored = parseRecord(raw);
      const now = deps.now();
      if (stored === null) {
        // A fresh sign-in, or a session from a build before this story: start counting now.
        await save(freshRecord(userId, now), gen);
      } else if (stored === 'bad' || stored.userId !== userId || clockWentBack(stored, now)) {
        return expire();
      } else if (stored.kept === true) {
        // STEW-184: signed out with Face ID on: reopens only through Face ID (or signs out in full).
        return lockOrExpire(stored);
      } else if (idleExpired(stored.lastActiveMs, stored.minutes, now)) {
        return lockOrExpire(stored);
      } else {
        await save({ ...stored, lastActiveMs: now }, gen);
      }
      await refreshMinutes();
      return 'active';
    },

    /**
     * DIP-STEW-141 D-2: someone just signed in with their password on this phone. Their own record
     * replaces whatever is stored (another person's included), counting from now, with this as the
     * last full sign-in. Called only for a session that arrived while Sign in was showing.
     */
    async startFresh(userId: string): Promise<void> {
      generation += 1;
      locked = null;
      current = null;
      await save(freshRecord(userId, deps.now()));
    },

    /** The person touched the app. Signs out if the set minutes passed without a check. */
    async touched(): Promise<IdleCheck> {
      if (!current) return 'active';
      const now = deps.now();
      if (clockWentBack(current, now)) return expire();
      if (idleExpired(current.lastActiveMs, current.minutes, now)) return lockOrExpire(current);
      current = { ...current, lastActiveMs: now };
      if (now - lastWriteMs >= TOUCH_WRITE_INTERVAL_MS) await save(current);
      return 'active';
    },

    /** The app went to the background: keep the exact last-use time. */
    async backgrounded(): Promise<void> {
      if (current) await save(current);
    },

    /** Called by the timer while the app is in front and untouched. */
    async tick(): Promise<IdleCheck> {
      if (!current) return 'active';
      const now = deps.now();
      if (clockWentBack(current, now)) return expire();
      return idleExpired(current.lastActiveMs, current.minutes, now) ? lockOrExpire(current) : 'active';
    },

    /** S11.10: the locked record (for its last full sign-in time), or null when not locked. */
    lockedRecord(): IdleRecord | null {
      return locked;
    },

    /**
     * S11.10: the unlock passed and the session refreshed: the idle count starts again. The last full
     * sign-in time is kept as it was, so a Face ID sign-in never extends the 14 days (DIP-STEW-184 D-9).
     */
    async unlocked(): Promise<void> {
      if (!locked) return;
      const record: IdleRecord = { ...locked, lastActiveMs: deps.now() };
      delete record.kept;
      locked = null;
      await save(record);
    },

    /**
     * STEW-184 (DIP-STEW-184 D-1): Sign out with Face ID on keeps the session locked for a Face ID
     * sign-in, when the lock rules allow it (Face ID on, biometrics set up, within the 14 days).
     * False: sign out in full as before.
     */
    async keepAfterSignOut(): Promise<boolean> {
      if (!current || !deps.lock) return false;
      const record: IdleRecord = { ...current, kept: true };
      const lock = await deps.lock(record).catch(() => false);
      if (!lock) return false;
      // Written straight to storage: `save` would make it the running record. If the mark can't be
      // kept, a restart would reopen without Face ID, so sign out in full instead (fail closed).
      try {
        await deps.storage.setItem(IDLE_STATE_KEY, JSON.stringify(record));
      } catch {
        return false;
      }
      generation += 1;
      current = null;
      locked = record;
      return true;
    },

    /**
     * Back at the front: true only when this person's record in memory shows the set minutes have
     * not passed and the clock has not gone back. Lets the screen stay as it was while `resumed`
     * checks again; anything else (no record, another person, time passed) answers false.
     */
    stillActive(userId: string): boolean {
      if (!current || current.userId !== userId) return false;
      const now = deps.now();
      return !clockWentBack(current, now) && !idleExpired(current.lastActiveMs, current.minutes, now);
    },

    /** Milliseconds until the set minutes pass, for the timer; null when nobody is signed in or 0 (never) is set. */
    msUntilExpiry(): number | null {
      if (!current || current.minutes === IDLE_TIMEOUT_MINUTES.never) return null;
      return Math.max(0, current.lastActiveMs + current.minutes * 60_000 - deps.now());
    },

    /** The person changed their setting on this device. */
    async minutesChanged(minutes: number): Promise<void> {
      if (current && isIdleMinutes(minutes)) await save({ ...current, minutes, lastActiveMs: deps.now() });
    },

    /** The person signed out: forget the record. */
    async signedOut(): Promise<void> {
      generation += 1;
      current = null;
      locked = null;
      await deps.storage.removeItem(IDLE_STATE_KEY).catch(() => undefined);
    },
  };
  return guard;
}

export type IdleGuard = ReturnType<typeof createIdleGuard>;

/**
 * Coming back to the front, the current screen stays (no loading frame) only for the same
 * signed-in person whose idle time has plainly not passed. Locked, loading, signed-out and code
 * screens, and any doubt about the idle time, go through loading as before.
 */
export function keepScreenOnReturn(
  state: { status: string; session?: { user: { id: string } } },
  idle: Pick<IdleGuard, 'stillActive'> | null,
  userId: string,
): boolean {
  if (state.status !== 'signed-in' || state.session?.user.id !== userId) return false;
  return idle !== null && idle.stillActive(userId);
}
