// Change password from Preferences (STEW-164; DIP-STEW-164 D-6, D-7). Calls the web route with the
// caller's own token and reads its fixed answers, kept apart from the screen so it can be tested
// without a phone. A child changes their PIN the same way (B-1). Nothing typed is kept after a save.
import {
  isHiddenChildEmail,
  type ChangePasswordResult,
  type SecretKind,
} from '@ohh/shared';
import type { FetchLike } from './kid-sign-in';

/** A child signs in with a PIN; everyone else with a password. The server checks again (D-6). */
export function secretKindFor(email: string | null | undefined): SecretKind {
  return isHiddenChildEmail(email) ? 'pin' : 'password';
}

export const CHANGE_PASSWORD_TEXT = {
  password: {
    heading: 'Password',
    hint: 'Change the password you sign in with. Your other devices are signed out.',
    button: 'Change password',
    current: 'Current password',
    next: 'New password',
    repeat: 'Type the new password again',
    save: 'Save new password',
  },
  pin: {
    heading: 'PIN',
    hint: 'Change the PIN you sign in with. Your other devices are signed out.',
    button: 'Change PIN',
    current: 'Current PIN',
    next: 'New 6-digit PIN',
    repeat: 'Type the new PIN again',
    save: 'Save new PIN',
  },
  saving: 'Saving…',
  cancel: 'Cancel',
} as const;

function field(body: unknown, name: string): unknown {
  return typeof body === 'object' && body !== null ? (body as Record<string, unknown>)[name] : undefined;
}

/** Sends the change and reads the answer. Never throws. */
export async function changePassword(
  fetchFn: FetchLike,
  url: string,
  token: string,
  input: { currentSecret: string; newSecret: string },
): Promise<ChangePasswordResult> {
  let status: number;
  let body: unknown = null;
  try {
    const response = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ currentSecret: input.currentSecret, newSecret: input.newSecret }),
    });
    status = response.status;
    const text = await response.text();
    body = text ? (JSON.parse(text) as unknown) : null;
  } catch {
    return { kind: 'failed' };
  }
  const error = field(body, 'error');
  if (status === 200 && field(body, 'ok') === true) return { kind: 'changed' };
  if (status === 500 && error === 'not_finished') return { kind: 'changed_not_signed_out' };
  if (status === 401 && error === 'wrong_current') return { kind: 'wrong_current' };
  if (status === 429 && error === 'paused') {
    const pausedUntil = field(body, 'pausedUntil');
    return typeof pausedUntil === 'string' ? { kind: 'paused', pausedUntil } : { kind: 'too_many_tries' };
  }
  if (status === 429) return { kind: 'too_many_tries' };
  if (status === 400 && error === 'same_password') return { kind: 'same_password' };
  if (status === 400 && error === 'weak_password') return { kind: 'weak_password' };
  if (status === 400 && error === 'invalid_input') return { kind: 'invalid_input' };
  if (status === 403 && error === 'two_step_needed') return { kind: 'two_step_needed' };
  if ((status === 403 && error === 'sign_in_again') || (status === 401 && error === 'not_signed_in')) {
    return { kind: 'sign_in_again' };
  }
  return { kind: 'failed' };
}
