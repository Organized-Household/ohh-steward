import { createHash } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { resetRedirectUrl } from '@ohh/shared';
import { webAppEnv } from './env';
import type { ServerSupabaseSettings } from './server-env';

// STEW-186 (DIP-STEW-186, Joseph Dec 22: "Say it by email"): when someone signs up with an email that
// already has an account, the screen stays "Check your email" and that address gets Supabase's
// reset-password email, worded (in the Supabase template) for both cases: "this email already has a
// Steward account ... forgot your password? Use this link". It goes through the SMTP Supabase Auth
// already uses; no new secret. Never to a hidden member login (*.invalid, no real inbox). At most one
// per address per 15 minutes from this server (Supabase adds its own 60-second limit). The address
// is never logged.

export const EXISTING_MAIL_WINDOW_MS = 15 * 60 * 1000;
const MAX_TRACKED = 10_000;

export interface ExistingAccountMailDeps {
  /** Supabase Auth's reset-password email. Throws when Auth can't be reached. */
  sendReset(email: string, redirectTo: string): Promise<{ ok: boolean }>;
  log(line: string): void;
}

export class ExistingMailLimiter {
  private readonly sent = new Map<string, number>();

  /** True (and remembered) when this address hasn't had one in the window. */
  allow(email: string, now: number): boolean {
    const key = createHash('sha256').update(email.toLowerCase()).digest('hex');
    const last = this.sent.get(key);
    if (last !== undefined && now - last < EXISTING_MAIL_WINDOW_MS) return false;
    if (this.sent.size >= MAX_TRACKED) {
      for (const [k, time] of this.sent) if (now - time >= EXISTING_MAIL_WINDOW_MS) this.sent.delete(k);
      if (this.sent.size >= MAX_TRACKED) this.sent.clear();
    }
    this.sent.set(key, now);
    return true;
  }
}

const sharedLimiter = new ExistingMailLimiter();

/** Sends the already-registered email once; never throws. */
export async function sendExistingAccountMail(
  email: string,
  deps: ExistingAccountMailDeps,
  options: { limiter?: ExistingMailLimiter; now?: () => number; redirectTo?: string } = {},
): Promise<'sent' | 'skipped' | 'failed'> {
  const address = email.trim();
  if (address === '' || address.toLowerCase().endsWith('.invalid')) return 'skipped';
  const limiter = options.limiter ?? sharedLimiter;
  if (!limiter.allow(address, (options.now ?? Date.now)())) return 'skipped';
  try {
    const result = await deps.sendReset(address, options.redirectTo ?? resetRedirectUrl(webAppEnv()));
    if (result.ok) return 'sent';
  } catch {
    // fall through
  }
  deps.log('[register] existing-account mail not sent');
  return 'failed';
}

const NO_SESSION = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

export function supabaseExistingAccountMailDeps(settings: ServerSupabaseSettings): ExistingAccountMailDeps {
  return {
    async sendReset(email, redirectTo) {
      const client = createClient(settings.url, settings.publishableKey, NO_SESSION);
      const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo });
      return { ok: !error };
    },
    log(line) {
      console.warn(line);
    },
  };
}
