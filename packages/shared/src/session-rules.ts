// Session rules (S3.3, DIP-S3.3 D-2, D-5): the idle timeout's limits, the one check used by
// the Settings screen, and its plain messages. The database CHECK and set_my_idle_timeout()
// are the authority (ATD §3.6); this copy only answers before a call.

// STEW-183 (owner, Dec 20-21): 0 means never sign me out; anyone may pick it, children included.
export const IDLE_TIMEOUT_MINUTES = { never: 0, min: 5, max: 240, default: 30 } as const;

export const IDLE_MESSAGES = {
  outOfRange: `Choose 0 (never) or a whole number of minutes from ${IDLE_TIMEOUT_MINUTES.min} to ${IDLE_TIMEOUT_MINUTES.max}.`,
  /** Under the field (STEW-183 D-4). */
  neverHelp: '0 means Steward never signs you out on this phone. Anyone who picks up your phone while it’s unlocked can open your Steward.',
  saved: 'Saved. The new time applies to your sign-ins.',
  failed: "Couldn't save. Check your connection and try again.",
  notAllowed: "Your account isn't part of a household yet, so this can't be saved.",
} as const;

/** True for 0 (never) or a whole number of minutes inside the limits. */
export function isIdleMinutes(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    (value === IDLE_TIMEOUT_MINUTES.never || (value >= IDLE_TIMEOUT_MINUTES.min && value <= IDLE_TIMEOUT_MINUTES.max))
  );
}

/** Reads what the person typed: digits only (spaces around allowed), inside the limits; else null. */
export function parseIdleMinutes(input: string): number | null {
  const text = input.trim();
  if (!/^[0-9]{1,3}$/.test(text)) return null;
  const minutes = Number(text);
  return isIdleMinutes(minutes) ? minutes : null;
}

/** True when more than `minutes` have passed since `lastActiveMs` (or the clock went backwards). 0 never expires. */
export function idleExpired(lastActiveMs: number, minutes: number, nowMs: number): boolean {
  if (minutes === IDLE_TIMEOUT_MINUTES.never) return false;
  if (!Number.isFinite(lastActiveMs) || nowMs < lastActiveMs) return true;
  return nowMs - lastActiveMs >= minutes * 60_000;
}
