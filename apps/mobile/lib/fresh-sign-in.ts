// A new password sign-in on this phone (STEW-141, DIP-STEW-141 D-2, D-3). Only a session that arrives
// while Sign in is showing counts: supabase-js also sends SIGNED_IN when it restores a stored session,
// and a Face ID unlock refreshes the session while the app is locked, so neither the event name alone
// nor a refresh may start a fresh record or switch Face ID off.
import type { AuthChangeEvent } from '@supabase/supabase-js';
import { forgetFace } from './face-unlock';
import type { AuthStorage } from './secure-storage';

/** True only for a sign-in made from the Sign in screen: the app was signed out, and it isn't the start-up event. */
export function isFreshSignIn(before: string, event: AuthChangeEvent): boolean {
  return before === 'signed-out' && event !== 'INITIAL_SESSION';
}

export interface FreshSignInDeps {
  idle: { startFresh(userId: string): Promise<void> };
  faceStorage: AuthStorage;
}

/**
 * D-2: this person's own idle record replaces whatever is stored. D-3: Face ID starts off for them,
 * as every sign-out already turns it off (DIP-S11.10 B-4 (a)). Never throws.
 */
export async function beginFreshSignIn(deps: FreshSignInDeps, userId: string): Promise<void> {
  await deps.idle.startFresh(userId).catch(() => undefined);
  await forgetFace(deps.faceStorage, userId).catch(() => undefined);
}
