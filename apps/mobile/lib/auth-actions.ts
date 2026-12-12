// What the SignIn and Forgot password screens do, kept apart from the screens so it can be
// tested without a phone (DIP-S3.1 §2). The auth client is passed in.
import {
  AUTH_MESSAGES,
  type AuthErrorLike,
  type AuthMessage,
  normalizeEmail,
  passwordTooLong,
  resetRequestMessage,
  signInMessage,
} from '@ohh/shared';

export interface SignInClient {
  signInWithPassword(credentials: { email: string; password: string }): Promise<{ error: AuthErrorLike | null }>;
}

export interface ResetClient {
  resetPasswordForEmail(email: string, options: { redirectTo: string }): Promise<{ error: AuthErrorLike | null }>;
}

export type ActionResult = { ok: true } | { ok: false; message: AuthMessage };

export async function signInWithEmail(client: SignInClient, emailInput: string, password: string): Promise<ActionResult> {
  const email = normalizeEmail(emailInput);
  if (email === null) return { ok: false, message: AUTH_MESSAGES.emailInvalid };
  if (password === '') return { ok: false, message: AUTH_MESSAGES.passwordMissing };
  // A longer password can never be right (Auth stores 72 bytes at most).
  if (passwordTooLong(password)) return { ok: false, message: AUTH_MESSAGES.wrongCredentials };
  try {
    const { error } = await client.signInWithPassword({ email, password });
    return error ? { ok: false, message: signInMessage(error) } : { ok: true };
  } catch {
    return { ok: false, message: AUTH_MESSAGES.failed };
  }
}

export async function requestPasswordReset(
  client: ResetClient,
  emailInput: string,
  redirectTo: string,
): Promise<{ sent: boolean; message: AuthMessage }> {
  const email = normalizeEmail(emailInput);
  if (email === null) return { sent: false, message: AUTH_MESSAGES.emailInvalid };
  try {
    const { error } = await client.resetPasswordForEmail(email, { redirectTo });
    const message = resetRequestMessage(error);
    return { sent: message === AUTH_MESSAGES.resetSent, message };
  } catch {
    return { sent: false, message: AUTH_MESSAGES.resetFailed };
  }
}
