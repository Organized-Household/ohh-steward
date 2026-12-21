// STEW-182 (owner, Dec 20): "Remember me" on Sign in keeps the email, or the username, on this phone
// so the person doesn't retype it. It never keeps a password or PIN. The household code is already
// remembered after every username sign-in (DIP-S3.2 D-8). Kept in the phone's secure storage, on
// this phone only; unticking Remember me and signing in again forgets it.
import { normalizeUsername } from '@ohh/shared';
import type { AuthStorage } from './secure-storage';

export const REMEMBER_ME_KEY = 'ohh.rememberedSignIn';
const EMAIL_MAX = 254;

export type RememberedSignIn = { mode: 'email'; email: string } | { mode: 'username'; username: string };

export const REMEMBER_ME_TEXT = {
  label: 'Remember me',
  on: 'Remember me, on',
  off: 'Remember me, off',
} as const;

/** The remembered email or username, or null when there is none or it can't be read. */
export function parseRemembered(text: string | null): RememberedSignIn | null {
  if (!text) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (v.mode === 'email' && typeof v.email === 'string') {
    const email = v.email.trim();
    return email.length > 0 && email.length <= EMAIL_MAX && email.includes('@') ? { mode: 'email', email } : null;
  }
  if (v.mode === 'username' && typeof v.username === 'string') {
    const username = normalizeUsername(v.username);
    return username ? { mode: 'username', username } : null;
  }
  return null;
}

/** What to keep after a sign-in: only the email or username, never a password or PIN. */
export function toRemembered(input: RememberedSignIn): RememberedSignIn | null {
  return parseRemembered(JSON.stringify(input.mode === 'email' ? { mode: 'email', email: input.email } : { mode: 'username', username: input.username }));
}

export async function readRemembered(storage: AuthStorage): Promise<RememberedSignIn | null> {
  try {
    return parseRemembered(await storage.getItem(REMEMBER_ME_KEY));
  } catch {
    return null;
  }
}

/** After a sign-in: keep the email or username when Remember me is on, else forget any kept one. */
export async function afterSignIn(storage: AuthStorage, remember: boolean, input: RememberedSignIn): Promise<void> {
  try {
    const kept = remember ? toRemembered(input) : null;
    if (kept) await storage.setItem(REMEMBER_ME_KEY, JSON.stringify(kept));
    else await storage.removeItem(REMEMBER_ME_KEY);
  } catch {
    // Not remembering only means typing it again next time.
  }
}
