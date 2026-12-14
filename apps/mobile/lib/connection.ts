// The connection check behind the "couldn't load" panel (DIP-STEW-139 D-3). One real round-trip to
// Supabase's auth server, which says both whether the phone can reach it and whether the session is
// still good. Nothing is stored, and nothing is ever signed out here: Sign out is only ever the
// person's own tap (coordinator build note 2).
import { isAuthApiError, isAuthRetryableFetchError, isAuthSessionMissingError } from '@supabase/supabase-js';

export type CheckKind = 'offline' | 'refused' | 'reached';

/** What came back from the check: the auth call's error (null when it answered), or a timeout. */
export type CheckOutcome = { timedOut: true } | { timedOut?: false; error: unknown };

/** How long the check waits before it counts the phone as offline. */
export const CHECK_TIMEOUT_MS = 8000;

const REFUSED_STATUS = new Set([401, 403]);

export function classifyCheck(outcome: CheckOutcome): CheckKind {
  if (outcome.timedOut) return 'offline';
  const { error } = outcome;
  if (error === null || error === undefined) return 'reached';
  if (isAuthRetryableFetchError(error)) return 'offline';
  // fetch itself throws a TypeError when there is no network at all.
  if (error instanceof TypeError) return 'offline';
  if (isAuthSessionMissingError(error)) return 'refused';
  if (isAuthApiError(error) && REFUSED_STATUS.has(error.status)) return 'refused';
  return 'reached';
}

/** The one call the check needs, so tests can pass a fake. */
export interface CheckAuth {
  getUser(): Promise<{ error: unknown }>;
}

export async function checkConnection(auth: CheckAuth, timeoutMs: number = CHECK_TIMEOUT_MS): Promise<CheckKind> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<CheckOutcome>((resolve) => {
    timer = setTimeout(() => resolve({ timedOut: true }), timeoutMs);
  });
  const call = auth.getUser().then(
    (result): CheckOutcome => ({ error: result.error }),
    (error: unknown): CheckOutcome => ({ error }),
  );
  try {
    return classifyCheck(await Promise.race([call, timeout]));
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
