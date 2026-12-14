import { WEB_BASE_URL } from './auth';
import type { AppEnv } from './env';

// Deleting your own account (DIP-S3.4 D-3). Shared by the phone and the web route.

export const ACCOUNT_DELETE_PATH = '/api/account/delete';

export interface AccountDeleteBody {
  /** Only for the owner: the active parent who becomes the owner first. Lower-cased. */
  handOffTo: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The request body, checked: {} or { handOffTo: <uuid> } and nothing else. Any other field, a
 * person id included, makes the whole body invalid: whose account goes is never in the body; the
 * server takes it from the caller's own sign-in (AC5).
 */
export function parseAccountDeleteBody(raw: unknown): AccountDeleteBody | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const keys = Object.keys(raw);
  if (keys.length === 0) return { handOffTo: null };
  if (keys.length !== 1 || keys[0] !== 'handOffTo') return null;
  const value = (raw as { handOffTo: unknown }).handOffTo;
  if (typeof value !== 'string') return null;
  const handOffTo = value.toLowerCase();
  return UUID.test(handOffTo) ? { handOffTo } : null;
}

/**
 * The route's error codes. hand_off_required: the owner named no new owner (the last parent can't
 * leave until the whole household can be deleted). sign_in_not_deleted: the account's data is
 * deleted but its sign-in is not yet; a retry finishes it.
 */
export type AccountDeleteError =
  | 'invalid_input'
  | 'not_signed_in'
  | 'not_allowed'
  | 'hand_off_required'
  | 'sign_in_not_deleted'
  | 'not_configured'
  | 'unavailable';

export function accountDeleteUrl(appEnv: AppEnv): string {
  return `${WEB_BASE_URL[appEnv]}${ACCOUNT_DELETE_PATH}`;
}
