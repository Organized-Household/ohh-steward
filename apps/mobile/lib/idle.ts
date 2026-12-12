// The idle timeout on the phone (S3.3, DIP-S3.3 D-1, D-3, D-4; ATD DD-07, AA-2).
// The last time the person used the app is kept in the device's secure store next to the
// session. When the app opens, comes back to the front, or the person touches it after the
// set minutes, the session is signed out here and on the server (scope local revokes this
// device's refresh token). No record means a fresh sign-in (the record is removed whenever the
// app finds nobody signed in), so counting starts then. A record that cannot be trusted
// (unreadable, another person's, a clock that went backwards) signs out: fail closed.
import { IDLE_TIMEOUT_MINUTES, idleExpired, isIdleMinutes } from '@ohh/shared';
import type { AuthStorage } from './secure-storage';

export const IDLE_STATE_KEY = 'ohh.idle';
/** Writes of the last-use time at most this often while the person keeps touching the app. */
export const TOUCH_WRITE_INTERVAL_MS = 15_000;

export interface IdleRecord {
  userId: string;
  minutes: number;
  lastActiveMs: number;
}

export interface IdleDeps {
  storage: AuthStorage;
  now: () => number;
  /** Signs out on this device and revokes its refresh token. */
  signOut: () => Promise<void>;
  /** The person's own setting from the database, or null when it cannot be read now. */
  fetchMinutes: () => Promise<number | null>;
}

export type IdleCheck = 'active' | 'expired';

function parseRecord(raw: string | null): IdleRecord | null | 'bad' {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return 'bad';
    const { userId, minutes, lastActiveMs } = value as Record<string, unknown>;
    if (typeof userId !== 'string' || !isIdleMinutes(minutes) || typeof lastActiveMs !== 'number') return 'bad';
    return { userId, minutes, lastActiveMs };
  } catch {
    return 'bad';
  }
}

export function createIdleGuard(deps: IdleDeps) {
  let current: IdleRecord | null = null;
  let lastWriteMs = 0;

  async function save(record: IdleRecord) {
    current = record;
    lastWriteMs = record.lastActiveMs;
    await deps.storage.setItem(IDLE_STATE_KEY, JSON.stringify(record));
  }

  async function expire(): Promise<IdleCheck> {
    current = null;
    await deps.storage.removeItem(IDLE_STATE_KEY).catch(() => undefined);
    await deps.signOut().catch(() => undefined);
    return 'expired';
  }

  async function refreshMinutes() {
    const minutes = await deps.fetchMinutes().catch(() => null);
    if (current && isIdleMinutes(minutes) && minutes !== current.minutes) {
      await save({ ...current, minutes });
    }
  }

  return {
    /**
     * The app opened or came back to the front with a stored session. Signs out when the
     * set minutes have passed, or when the record is unreadable or another person's.
     */
    async resumed(userId: string): Promise<IdleCheck> {
      const stored = parseRecord(await deps.storage.getItem(IDLE_STATE_KEY).catch(() => 'bad'));
      const now = deps.now();
      if (stored === null) {
        // A fresh sign-in, or a session from a build before this story: start counting now.
        await save({ userId, minutes: IDLE_TIMEOUT_MINUTES.default, lastActiveMs: now });
      } else if (stored === 'bad' || stored.userId !== userId || idleExpired(stored.lastActiveMs, stored.minutes, now)) {
        return expire();
      } else {
        await save({ ...stored, lastActiveMs: now });
      }
      await refreshMinutes();
      return 'active';
    },

    /** The person touched the app. Signs out if the set minutes passed without a check. */
    async touched(): Promise<IdleCheck> {
      if (!current) return 'active';
      const now = deps.now();
      if (idleExpired(current.lastActiveMs, current.minutes, now)) return expire();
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
      return idleExpired(current.lastActiveMs, current.minutes, deps.now()) ? expire() : 'active';
    },

    /** Milliseconds until the set minutes pass, for the timer; null when nobody is signed in. */
    msUntilExpiry(): number | null {
      if (!current) return null;
      return Math.max(0, current.lastActiveMs + current.minutes * 60_000 - deps.now());
    },

    /** The person changed their setting on this device. */
    async minutesChanged(minutes: number): Promise<void> {
      if (current && isIdleMinutes(minutes)) await save({ ...current, minutes, lastActiveMs: deps.now() });
    },

    /** The person signed out: forget the record. */
    async signedOut(): Promise<void> {
      current = null;
      await deps.storage.removeItem(IDLE_STATE_KEY).catch(() => undefined);
    },
  };
}

export type IdleGuard = ReturnType<typeof createIdleGuard>;
