// Change password from Preferences (STEW-164, DIP-STEW-164 D-1, D-4, D-7). Shared by the phone's
// form and the web route. A child changes their PIN the same way (B-1). The current password or
// PIN is checked by Supabase Auth on the server; the database counts every try (D-2).
import { AUTH_MESSAGES, WEB_BASE_URL, passwordBreaksRule, passwordTooLong } from './auth';
import type { AppEnv } from './env';
import { isValidPin } from './kid-auth';

export const CHANGE_PASSWORD_PATH = '/api/auth/change-password';

/** Largest request body the route reads (D-1). */
export const MAX_CHANGE_PASSWORD_BODY_BYTES = 1024;

/** Whether the person signs in with a password or, for a child, a 6-digit PIN. */
export type SecretKind = 'password' | 'pin';

export interface ChangePasswordBody {
  /** As typed; nothing is trimmed. */
  currentSecret: string;
  newSecret: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Not empty and within Supabase Auth's 72 bytes. */
function isSecret(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !passwordTooLong(value);
}

/** The request body; null for anything else. Only these two fields are read. */
export function parseChangePasswordBody(raw: unknown): ChangePasswordBody | null {
  if (!isPlainObject(raw) || !isSecret(raw.currentSecret) || !isSecret(raw.newSecret)) return null;
  return { currentSecret: raw.currentSecret, newSecret: raw.newSecret };
}

/** True when the new secret has the shape its kind needs: a PIN is exactly 6 digits (D-4). */
export function newSecretFits(kind: SecretKind, secret: string): boolean {
  return kind === 'pin' ? isValidPin(secret) : isSecret(secret);
}

/** What a change came to, on the phone. */
export type ChangePasswordResult =
  | { kind: 'changed' }
  | { kind: 'changed_not_signed_out' }
  | { kind: 'wrong_current' }
  | { kind: 'paused'; pausedUntil: string }
  | { kind: 'same_password' }
  | { kind: 'weak_password' }
  | { kind: 'invalid_input' }
  | { kind: 'sign_in_again' }
  | { kind: 'two_step_needed' }
  | { kind: 'too_many_tries' }
  | { kind: 'failed' };

export const CHANGE_PASSWORD_MESSAGES = {
  password: {
    currentMissing: 'Enter your current password.',
    newMissing: 'Enter a new password.',
    wrongCurrent: 'Your current password is wrong.',
    same: AUTH_MESSAGES.passwordSame,
    differ: AUTH_MESSAGES.passwordsDiffer,
    tooLong: AUTH_MESSAGES.passwordTooLong,
    weak: AUTH_MESSAGES.passwordWeak,
    invalid: 'Enter your current password and a new one.',
    signInAgain: 'For your safety, sign out, sign in again, then change your password.',
    notSignedOut: 'Your password is changed, but we could not sign you out on your other devices. Sign out on them yourself.',
    failed: 'We could not change your password. Check your connection and try again.',
    done: 'Your password is changed. Your other devices are signed out.',
  },
  pin: {
    currentMissing: 'Enter your current PIN.',
    newMissing: 'Choose a new 6-digit PIN.',
    wrongCurrent: 'Your current PIN is wrong.',
    same: 'Choose a PIN different from the old one.',
    differ: 'The two PINs are not the same.',
    tooLong: 'Choose a new 6-digit PIN.',
    weak: 'Choose a different PIN.',
    invalid: 'Enter your current PIN and a new 6-digit PIN.',
    signInAgain: 'For your safety, sign out, sign in again, then change your PIN.',
    notSignedOut: 'Your PIN is changed, but we could not sign you out on your other devices. Sign out on them yourself.',
    failed: 'We could not change your PIN. Check your connection and try again.',
    done: 'Your PIN is changed. Your other devices are signed out.',
  },
  twoStepNeeded: 'Enter your two-step sign-in code first, then try again.',
} as const;

export function changePausedMessage(kind: SecretKind, time: string): string {
  const thing = kind === 'pin' ? 'PIN' : 'password';
  return `Too many wrong tries. Changing your ${thing} is paused until ${time}. Try again then.`;
}

/** The form's own checks before anything is sent (D-4); null when it may be sent. */
export function checkChangePasswordForm(
  kind: SecretKind,
  form: { current: string; next: string; repeat: string },
): string | null {
  const m = CHANGE_PASSWORD_MESSAGES[kind];
  if (form.current === '') return m.currentMissing;
  if (form.next === '') return m.newMissing;
  if (kind === 'pin' ? !isValidPin(form.next) : passwordTooLong(form.next)) return m.tooLong;
  if (kind === 'password' && passwordBreaksRule(form.next)) return AUTH_MESSAGES.passwordRule;
  if (form.next !== form.repeat) return m.differ;
  if (form.next === form.current) return m.same;
  return null;
}

/** The message for a result: the done banner on success, the error otherwise. */
export function changePasswordMessage(
  kind: SecretKind,
  result: ChangePasswordResult,
  formatTime: (date: Date) => string,
): string {
  const m = CHANGE_PASSWORD_MESSAGES[kind];
  switch (result.kind) {
    case 'changed':
      return m.done;
    case 'changed_not_signed_out':
      return m.notSignedOut;
    case 'wrong_current':
      return m.wrongCurrent;
    case 'paused': {
      const until = new Date(result.pausedUntil);
      return Number.isNaN(until.getTime()) ? AUTH_MESSAGES.tooManyTries : changePausedMessage(kind, formatTime(until));
    }
    case 'same_password':
      return m.same;
    case 'weak_password':
      return m.weak;
    case 'invalid_input':
      return m.invalid;
    case 'sign_in_again':
      return m.signInAgain;
    case 'two_step_needed':
      return CHANGE_PASSWORD_MESSAGES.twoStepNeeded;
    case 'too_many_tries':
      return AUTH_MESSAGES.tooManyTries;
    case 'failed':
      return m.failed;
  }
}

export function changePasswordUrl(appEnv: AppEnv): string {
  return `${WEB_BASE_URL[appEnv]}${CHANGE_PASSWORD_PATH}`;
}
