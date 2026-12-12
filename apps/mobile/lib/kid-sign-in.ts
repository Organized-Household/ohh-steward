// Child sign-in on the phone (DIP-S3.2 D-2, D-8): checks the three fields, calls the web route
// and reads its fixed answers. Kept apart from the screen so it can be tested without a phone.
// The phone never holds the secret key or the child's hidden address.
import { isValidPin, normalizeHouseholdCode, normalizeUsername, type KidSignInResult } from '@ohh/shared';
import type { AuthStorage } from './secure-storage';

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type PhoneKidSignInResult = KidSignInResult | { kind: 'invalid_code' } | { kind: 'invalid_username' } | { kind: 'invalid_pin' };

export interface KidSignInInput {
  householdCode: string;
  username: string;
  pin: string;
}

function field(body: unknown, name: string): unknown {
  return typeof body === 'object' && body !== null ? (body as Record<string, unknown>)[name] : undefined;
}

export async function signInWithUsername(fetchFn: FetchLike, url: string, input: KidSignInInput): Promise<PhoneKidSignInResult> {
  const householdCode = normalizeHouseholdCode(input.householdCode);
  if (householdCode === null) return { kind: 'invalid_code' };
  const username = normalizeUsername(input.username);
  if (username === null) return { kind: 'invalid_username' };
  if (!isValidPin(input.pin)) return { kind: 'invalid_pin' };

  let response: Response;
  let body: unknown = null;
  try {
    response = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ householdCode, username, pin: input.pin }),
    });
    const text = await response.text();
    body = text ? (JSON.parse(text) as unknown) : null;
  } catch {
    return { kind: 'failed' };
  }

  const error = field(body, 'error');
  if (response.status === 200) {
    const accessToken = field(body, 'accessToken');
    const refreshToken = field(body, 'refreshToken');
    const expiresAt = field(body, 'expiresAt');
    if (typeof accessToken === 'string' && typeof refreshToken === 'string' && typeof expiresAt === 'number') {
      return { kind: 'signed_in', accessToken, refreshToken, expiresAt };
    }
    return { kind: 'failed' };
  }
  if (response.status === 401 && error === 'wrong_credentials') return { kind: 'wrong_credentials' };
  if (response.status === 400 && error === 'invalid_input') return { kind: 'invalid_input' };
  if (response.status === 429 && error === 'paused') {
    const pausedUntil = field(body, 'pausedUntil');
    return typeof pausedUntil === 'string' ? { kind: 'paused', pausedUntil } : { kind: 'too_many_tries' };
  }
  if (response.status === 429) return { kind: 'too_many_tries' };
  if (response.status === 503 && error === 'not_configured') return { kind: 'not_configured' };
  return { kind: 'failed' };
}

/** Secure-store key of the remembered household code (D-8). Username and PIN are never saved. */
export const HOUSEHOLD_CODE_KEY = 'ohh.householdCode';

export async function rememberHouseholdCode(storage: AuthStorage, code: string): Promise<void> {
  const normalized = normalizeHouseholdCode(code);
  if (normalized === null) return;
  try {
    await storage.setItem(HOUSEHOLD_CODE_KEY, normalized);
  } catch {
    // Not remembering the code only means typing it again next time.
  }
}

export async function readHouseholdCode(storage: AuthStorage): Promise<string | null> {
  try {
    return normalizeHouseholdCode(await storage.getItem(HOUSEHOLD_CODE_KEY));
  } catch {
    return null;
  }
}
