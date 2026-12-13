import { MAX_KID_BODY_BYTES, parseKidSignInBody } from '@ohh/shared';
import { createClient } from '@supabase/supabase-js';
import type { ServerSupabaseSettings } from './server-env';

// POST /api/auth/kid-sign-in (DIP-S3.2 D-2, D-3, D-4). Every answer is one of the fixed codes
// in §5; no Auth or database text reaches the response, and nothing is logged.

export interface BeginRow {
  personId: string;
  /** The child's hidden Auth address; null when the try is refused. */
  email: string | null;
  allowed: boolean;
  pausedUntil: string | null;
}

export type AuthSignInOutcome =
  | { ok: true; accessToken: string; refreshToken: string; expiresAt: number }
  | { ok: false; status?: number; code?: string };

export interface KidSignInDeps {
  /** kid_sign_in_begin with the secret key: null when nobody matches. Throws on failure. */
  begin(householdCode: string, username: string): Promise<BeginRow | null>;
  /** Supabase Auth password sign-in on a fresh client. */
  signIn(email: string, pin: string): Promise<AuthSignInOutcome>;
  /** kid_sign_in_succeeded with the secret key. Throws on failure. */
  succeeded(personId: string): Promise<void>;
}

const HEADERS = { 'Cache-Control': 'no-store' };

export function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, { status, headers: HEADERS });
}

export function emptyResponse(status: number): Response {
  return new Response(null, { status, headers: HEADERS });
}

/** Reads a JSON body of at most maxBytes (MAX_KID_BODY_BYTES unless given); ok false for anything else. */
export async function readSmallJson(
  request: Request,
  maxBytes: number = MAX_KID_BODY_BYTES,
): Promise<{ ok: true; value: unknown } | { ok: false }> {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > maxBytes) return { ok: false };
  let text: string;
  try {
    text = await request.text();
  } catch {
    return { ok: false };
  }
  if (new TextEncoder().encode(text).length > maxBytes) return { ok: false };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

function isoOrNull(value: string | null): string | null {
  if (value === null) return null;
  const time = new Date(value);
  return Number.isNaN(time.getTime()) ? null : time.toISOString();
}

function rateLimited(outcome: { status?: number; code?: string }): boolean {
  return outcome.status === 429 || outcome.code === 'over_request_rate_limit';
}

export async function handleKidSignIn(request: Request, deps: KidSignInDeps | null): Promise<Response> {
  const body = await readSmallJson(request);
  const input = body.ok ? parseKidSignInBody(body.value) : null;
  if (input === null) return jsonResponse(400, { error: 'invalid_input' });
  if (deps === null) return jsonResponse(503, { error: 'not_configured' });

  let row: BeginRow | null;
  try {
    row = await deps.begin(input.householdCode, input.username);
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }
  if (row === null) return jsonResponse(401, { error: 'wrong_credentials' });

  const pausedUntil = isoOrNull(row.pausedUntil);
  if (!row.allowed) {
    return pausedUntil === null
      ? jsonResponse(503, { error: 'unavailable' })
      : jsonResponse(429, { error: 'paused', pausedUntil });
  }
  if (row.email === null) return jsonResponse(503, { error: 'unavailable' });

  let outcome: AuthSignInOutcome;
  try {
    outcome = await deps.signIn(row.email, input.pin);
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }

  if (outcome.ok) {
    try {
      await deps.succeeded(row.personId);
    } catch {
      // The child is signed in; a count left behind ends with its 15-minute window.
    }
    return jsonResponse(200, {
      accessToken: outcome.accessToken,
      refreshToken: outcome.refreshToken,
      expiresAt: outcome.expiresAt,
    });
  }
  if (outcome.code === 'invalid_credentials') {
    return pausedUntil === null
      ? jsonResponse(401, { error: 'wrong_credentials' })
      : jsonResponse(429, { error: 'paused', pausedUntil });
  }
  if (rateLimited(outcome)) return jsonResponse(429, { error: 'too_many_tries' });
  return jsonResponse(503, { error: 'unavailable' });
}

const NO_SESSION = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** The real deps: database functions with the secret key, Auth with the publishable key. */
export function supabaseKidSignInDeps(settings: ServerSupabaseSettings): KidSignInDeps {
  const server = createClient(settings.url, settings.secretKey, NO_SESSION);
  return {
    async begin(householdCode, username) {
      const { data, error } = await server.rpc('kid_sign_in_begin', { p_login_code: householdCode, p_username: username });
      if (error) throw new Error('kid_sign_in_begin failed');
      const first: unknown = Array.isArray(data) ? data[0] : undefined;
      if (typeof first !== 'object' || first === null) return null;
      const row = first as Record<string, unknown>;
      const personId = text(row.person_id);
      if (personId === null || typeof row.allowed !== 'boolean') throw new Error('kid_sign_in_begin returned an unexpected row');
      return { personId, email: text(row.email), allowed: row.allowed, pausedUntil: text(row.paused_until) };
    },
    async signIn(email, pin) {
      const client = createClient(settings.url, settings.publishableKey, NO_SESSION);
      const { data, error } = await client.auth.signInWithPassword({ email, password: pin });
      if (error || !data.session) return { ok: false, status: error?.status, code: error?.code };
      const session = data.session;
      return {
        ok: true,
        accessToken: session.access_token,
        refreshToken: session.refresh_token,
        expiresAt: session.expires_at ?? Math.floor(Date.now() / 1000) + session.expires_in,
      };
    },
    async succeeded(personId) {
      const { error } = await server.rpc('kid_sign_in_succeeded', { p_person_id: personId });
      if (error) throw new Error('kid_sign_in_succeeded failed');
    },
  };
}
