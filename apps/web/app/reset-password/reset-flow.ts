// What the reset page does with the link and the new password, apart from React so it
// can be tested (DIP-S3.1 §3). The auth client is passed in.
import {
  AUTH_MESSAGES,
  type AuthErrorLike,
  type AuthMessage,
  checkNewPassword,
  newPasswordMessage,
  parseRecoveryFragment,
} from '@ohh/shared';

export interface RecoveryAuth {
  setSession(tokens: { access_token: string; refresh_token: string }): Promise<{ error: AuthErrorLike | null }>;
  updateUser(attributes: { password: string }): Promise<{ error: AuthErrorLike | null }>;
  signOut(options: { scope: 'global' }): Promise<{ error: AuthErrorLike | null }>;
}

// DIP-STEW-139 D-7: a dropped connection while opening the link is its own answer, so the page can offer
// Try again with the tokens it still holds in memory. An expired or invalid link keeps its message.
export type LinkResult = { ready: true } | { ready: false; message: AuthMessage } | { ready: false; offline: true };

/** No answer from the server: auth-js's retryable fetch error (status 0) or fetch's own TypeError. */
function droppedConnection(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  if (typeof error !== 'object' || error === null) return false;
  const { name, status } = error as { name?: unknown; status?: unknown };
  return name === 'AuthRetryableFetchError' || status === 0;
}

// Reads the link once. The caller clears the fragment from the address bar first.
export async function openRecoveryLink(auth: RecoveryAuth, hash: string): Promise<LinkResult> {
  const link = parseRecoveryFragment(hash);
  if (link.kind === 'expired') return { ready: false, message: AUTH_MESSAGES.linkExpired };
  if (link.kind === 'invalid') return { ready: false, message: AUTH_MESSAGES.linkInvalid };
  try {
    const { error } = await auth.setSession({ access_token: link.accessToken, refresh_token: link.refreshToken });
    if (error && droppedConnection(error)) return { ready: false, offline: true };
    return error ? { ready: false, message: AUTH_MESSAGES.linkExpired } : { ready: true };
  } catch (thrown) {
    if (droppedConnection(thrown)) return { ready: false, offline: true };
    return { ready: false, message: AUTH_MESSAGES.changeFailed };
  }
}

export type ChangeResult = { changed: boolean; message: AuthMessage };

export async function changePassword(auth: RecoveryAuth, password: string, repeat: string): Promise<ChangeResult> {
  const problem = checkNewPassword(password, repeat);
  if (problem) return { changed: false, message: problem };
  try {
    const { error } = await auth.updateUser({ password });
    if (error) return { changed: false, message: newPasswordMessage(error) };
  } catch {
    return { changed: false, message: AUTH_MESSAGES.changeFailed };
  }
  // Sign out every device: someone else may know the old password (D-6). The page keeps no session.
  // If that fails, the password is still changed, and the message says the other devices may be signed in.
  let signedOutEverywhere = false;
  try {
    const { error } = await auth.signOut({ scope: 'global' });
    signedOutEverywhere = !error;
  } catch {
    signedOutEverywhere = false;
  }
  return {
    changed: true,
    message: signedOutEverywhere ? AUTH_MESSAGES.passwordChanged : AUTH_MESSAGES.passwordChangedNotSignedOut,
  };
}
