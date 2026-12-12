// Session rules (S3.3, DIP-S3.3 D-2, D-5): the idle timeout's limits, the one check used by
// the Settings screen, and its plain messages. The database CHECK and set_my_idle_timeout()
// are the authority (ATD §3.6); this copy only answers before a call.

export const IDLE_TIMEOUT_MINUTES = { min: 5, max: 240, default: 30 } as const;

export const IDLE_MESSAGES = {
  outOfRange: `Choose a whole number of minutes from ${IDLE_TIMEOUT_MINUTES.min} to ${IDLE_TIMEOUT_MINUTES.max}.`,
  saved: 'Saved. The new time applies to your sign-ins.',
  failed: "Couldn't save. Check your connection and try again.",
  notAllowed: "Your account isn't part of a household yet, so this can't be saved.",
} as const;

/** True for a whole number of minutes inside the limits. */
export function isIdleMinutes(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= IDLE_TIMEOUT_MINUTES.min &&
    value <= IDLE_TIMEOUT_MINUTES.max
  );
}

/** Reads what the person typed: digits only (spaces around allowed), inside the limits; else null. */
export function parseIdleMinutes(input: string): number | null {
  const text = input.trim();
  if (!/^[0-9]{1,3}$/.test(text)) return null;
  const minutes = Number(text);
  return isIdleMinutes(minutes) ? minutes : null;
}

/** True when more than `minutes` have passed since `lastActiveMs` (or the clock went backwards). */
export function idleExpired(lastActiveMs: number, minutes: number, nowMs: number): boolean {
  if (!Number.isFinite(lastActiveMs) || nowMs < lastActiveMs) return true;
  return nowMs - lastActiveMs >= minutes * 60_000;
}
