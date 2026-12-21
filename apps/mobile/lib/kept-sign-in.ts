// STEW-184 (DIP-STEW-184 D-3, D-10): ending a sign-in that was kept after Sign out with Face ID on.
// "Sign out completely" and every other ending do what today's full sign-out does: the server
// sign-out with scope local, which removes the stored session from secure storage before it asks
// the server to revoke the refresh token, then this person's idle record and Face ID record go.
import { forgetFace } from './face-unlock';
import type { AuthStorage } from './secure-storage';

export interface EndKeptDeps {
  /** client.auth.signOut({ scope: 'local' }). */
  signOut: () => Promise<unknown>;
  idle: { signedOut(): Promise<void> };
  faceStorage: AuthStorage;
}

/** Never throws: a failed server call still leaves nothing kept on this phone. */
export async function endKeptSignIn(deps: EndKeptDeps, userId: string | null): Promise<void> {
  await deps.signOut().catch(() => undefined);
  await deps.idle.signedOut().catch(() => undefined);
  if (userId) await forgetFace(deps.faceStorage, userId).catch(() => undefined);
}
