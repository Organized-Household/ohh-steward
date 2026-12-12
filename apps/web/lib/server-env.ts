import { webConfig } from './env';

// Server-only Supabase settings for the child sign-in and PIN reset routes (DIP-S3.2 D-2).
// SUPABASE_SECRET_KEY is read at request time from the server environment (set by the owner
// on Vercel); it never has a NEXT_PUBLIC_ name, so it is never sent to a browser.
export interface ServerSupabaseSettings {
  url: string;
  publishableKey: string;
  secretKey: string;
}

const SECRET_KEY = /^sb_secret_[A-Za-z0-9_-]{8,}$/;

/** The settings, or null when the public settings are wrong or no secret key is set. */
export function serverSupabase(): ServerSupabaseSettings | null {
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!secretKey || !SECRET_KEY.test(secretKey)) return null;
  try {
    const { supabaseUrl, publishableKey } = webConfig();
    return { url: supabaseUrl, publishableKey, secretKey };
  } catch {
    return null;
  }
}
