import {
  MAX_CHANGE_PASSWORD_BODY_BYTES,
  newSecretFits,
  parseChangePasswordBody,
  passwordBreaksRule,
} from '@ohh/shared';
import { createClient } from '@supabase/supabase-js';
import { jsonResponse, readSmallJson } from './kid-sign-in';
import type { AuthSignInOutcome } from './member-logins';
import type { ServerSupabaseSettings } from './server-env';

// POST /api/auth/change-password (STEW-164, DIP-STEW-164 D-1 to D-5). A signed-in person changes
// their own password, or a child their own PIN (B-1), from Preferences. Every try at the current
// secret is counted by password_change_begin under a row lock before Auth is asked. The current
// secret is checked on a fresh session that is ended at once (local scope, so this phone stays
// signed in); the new one is set as the caller, so Auth's own rules (strength, two-step) apply;
// then every other session of the person ends. No password or PIN is ever logged, sent back or
// written to history. Every answer is a fixed code.

export interface ChangeBeginRow {
  personId: string;
  /** The Auth address; null when the try is refused. Never leaves the server. */
  email: string | null;
  signInType: 'email' | 'username_pin' | 'username_password';
  allowed: boolean;
  pausedUntil: string | null;
}

export type UpdateOutcome = { ok: true } | { ok: false; status?: number; code?: string };

export interface ChangePasswordDeps {
  /** The Auth user and session of an access token; null when Auth does not accept it. Throws when Auth can't be reached. */
  getCaller(accessToken: string): Promise<{ userId: string; sessionId: string | null } | null>;
  /** my_two_step_ok with the caller's token. Throws on failure. */
  twoStepOk(accessToken: string): Promise<boolean>;
  /** my_person with the caller's token: their person id, or null when this session may not act. Throws on failure. */
  callerPersonId(accessToken: string): Promise<string | null>;
  /** password_change_begin with the secret key: null when nobody may change. Throws on failure. */
  begin(authUserId: string): Promise<ChangeBeginRow | null>;
  /** Supabase Auth password sign-in on a fresh client, to check the current secret. */
  checkCurrent(email: string, secret: string): Promise<AuthSignInOutcome>;
  /** Ends only the session of this access token. Throws on failure. */
  endSession(accessToken: string): Promise<void>;
  /** username_sign_in_succeeded with the secret key: clears the tries. Throws on failure. */
  succeeded(personId: string): Promise<void>;
  /** Auth's own password change, as the caller (PUT /auth/v1/user). */
  updateAsCaller(accessToken: string, newSecret: string): Promise<UpdateOutcome>;
  /** password_change_finish with the secret key. Throws on failure. */
  finish(personId: string, keepSessionId: string): Promise<void>;
  /** Logs a line that holds no secret and no address. */
  log(line: string): void;
}

const BEARER = /^Bearer ([A-Za-z0-9._~+/-]{1,4096}=*)$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function isoOrNull(value: string | null): string | null {
  if (value === null) return null;
  const time = new Date(value);
  return Number.isNaN(time.getTime()) ? null : time.toISOString();
}

function rateLimited(outcome: { status?: number; code?: string }): boolean {
  return outcome.status === 429 || outcome.code === 'over_request_rate_limit';
}

/** The session id inside an access token Auth has already accepted; null when there is none. */
export function sessionIdOf(accessToken: string): string | null {
  const part = accessToken.split('.')[1];
  if (part === undefined) return null;
  try {
    const claims: unknown = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    const id = typeof claims === 'object' && claims !== null ? (claims as Record<string, unknown>).session_id : undefined;
    return typeof id === 'string' && UUID.test(id) ? id : null;
  } catch {
    return null;
  }
}

function updateRefusal(changed: { status?: number; code?: string }): Response {
  switch (changed.code) {
    case 'weak_password':
      return jsonResponse(400, { error: 'weak_password' });
    case 'same_password':
      return jsonResponse(400, { error: 'same_password' });
    case 'reauthentication_needed':
    case 'reauthentication_not_valid':
      return jsonResponse(403, { error: 'sign_in_again' });
    case 'insufficient_aal':
      return jsonResponse(403, { error: 'two_step_needed' });
    case 'session_not_found':
    case 'bad_jwt':
      return jsonResponse(401, { error: 'not_signed_in' });
    default:
      return rateLimited(changed) ? jsonResponse(429, { error: 'too_many_tries' }) : jsonResponse(503, { error: 'unavailable' });
  }
}

export async function handleChangePassword(request: Request, deps: ChangePasswordDeps | null): Promise<Response> {
  const body = await readSmallJson(request, MAX_CHANGE_PASSWORD_BODY_BYTES);
  const input = body.ok ? parseChangePasswordBody(body.value) : null;
  if (input === null) return jsonResponse(400, { error: 'invalid_input' });
  if (input.newSecret === input.currentSecret) return jsonResponse(400, { error: 'same_password' });
  if (deps === null) return jsonResponse(503, { error: 'not_configured' });

  const token = BEARER.exec(request.headers.get('authorization') ?? '')?.[1];
  if (token === undefined) return jsonResponse(401, { error: 'not_signed_in' });

  let caller: { userId: string; sessionId: string | null } | null;
  let personId: string | null;
  let row: ChangeBeginRow | null;
  try {
    caller = await deps.getCaller(token);
    if (caller === null || caller.sessionId === null) return jsonResponse(401, { error: 'not_signed_in' });
    if (!(await deps.twoStepOk(token))) return jsonResponse(403, { error: 'two_step_needed' });
    personId = await deps.callerPersonId(token);
    if (personId === null) return jsonResponse(401, { error: 'not_signed_in' });
    // The try is counted here, before Auth is asked about the current secret.
    row = await deps.begin(caller.userId);
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }
  if (row === null || row.personId !== personId) return jsonResponse(403, { error: 'not_allowed' });
  if (!row.allowed) {
    const pausedUntil = isoOrNull(row.pausedUntil);
    return pausedUntil === null ? jsonResponse(503, { error: 'unavailable' }) : jsonResponse(429, { error: 'paused', pausedUntil });
  }
  if (row.email === null) return jsonResponse(503, { error: 'unavailable' });
  if (!newSecretFits(row.signInType === 'username_pin' ? 'pin' : 'password', input.newSecret)) {
    return jsonResponse(400, { error: 'invalid_input' });
  }

  // STEW-181: a new password (not a PIN) meets the rule on the server too.
  if (row.signInType !== 'username_pin' && passwordBreaksRule(input.newSecret)) {
    return jsonResponse(400, { error: 'weak_password' });
  }

  // The current secret must be right; Auth checks it on a session the phone never sees.
  let check: AuthSignInOutcome;
  try {
    check = await deps.checkCurrent(row.email, input.currentSecret);
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }
  if (!check.ok) {
    if (check.code === 'invalid_credentials') {
      const pausedUntil = isoOrNull(row.pausedUntil);
      return pausedUntil === null
        ? jsonResponse(401, { error: 'wrong_current' })
        : jsonResponse(429, { error: 'paused', pausedUntil });
    }
    return rateLimited(check) ? jsonResponse(429, { error: 'too_many_tries' }) : jsonResponse(503, { error: 'unavailable' });
  }
  try {
    await deps.endSession(check.accessToken);
  } catch {
    // password_change_finish ends it too.
  }
  if (check.userId !== caller.userId) return jsonResponse(503, { error: 'unavailable' });
  try {
    await deps.succeeded(row.personId);
  } catch {
    // A count left behind ends with its 15-minute window.
  }

  let changed: UpdateOutcome;
  try {
    changed = await deps.updateAsCaller(token, input.newSecret);
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }
  if (!changed.ok) return updateRefusal(changed);

  try {
    await deps.finish(row.personId, caller.sessionId);
  } catch {
    deps.log(`change-password: changed, but other sessions were not ended (person ${row.personId})`);
    return jsonResponse(500, { error: 'not_finished' });
  }
  return jsonResponse(200, { ok: true });
}

// The real deps -------------------------------------------------------------------------------

const NO_SESSION = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

const SIGN_IN_TYPES = ['email', 'username_pin', 'username_password'] as const;

/** The real deps over the local or hosted Supabase project. */
export function supabaseChangePasswordDeps(
  settings: ServerSupabaseSettings,
  fetchFn: typeof fetch = fetch,
): ChangePasswordDeps {
  const server = createClient(settings.url, settings.secretKey, NO_SESSION);
  const publicClient = createClient(settings.url, settings.publishableKey, NO_SESSION);
  const asCaller = (accessToken: string) =>
    createClient(settings.url, settings.publishableKey, {
      ...NO_SESSION,
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    });
  return {
    async getCaller(accessToken) {
      const { data, error } = await publicClient.auth.getUser(accessToken);
      if (error) {
        if (error.status !== undefined && error.status >= 400 && error.status < 500) return null;
        throw new Error('getUser failed');
      }
      return data.user ? { userId: data.user.id, sessionId: sessionIdOf(accessToken) } : null;
    },
    async twoStepOk(accessToken) {
      const { data, error } = await asCaller(accessToken).rpc('my_two_step_ok');
      if (error || typeof data !== 'boolean') throw new Error('my_two_step_ok failed');
      return data;
    },
    async callerPersonId(accessToken) {
      const { data, error } = await asCaller(accessToken).rpc('my_person');
      if (error) throw new Error('my_person failed');
      const first: unknown = Array.isArray(data) ? data[0] : undefined;
      return typeof first === 'object' && first !== null ? text((first as Record<string, unknown>).person_id) : null;
    },
    async begin(authUserId) {
      const { data, error } = await server.rpc('password_change_begin', { p_auth_user_id: authUserId });
      if (error) throw new Error('password_change_begin failed');
      const first: unknown = Array.isArray(data) ? data[0] : undefined;
      if (typeof first !== 'object' || first === null) return null;
      const row = first as Record<string, unknown>;
      const personId = text(row.person_id);
      const signInType = SIGN_IN_TYPES.find((t) => t === row.sign_in_type);
      if (personId === null || signInType === undefined || typeof row.allowed !== 'boolean') {
        throw new Error('password_change_begin returned an unexpected row');
      }
      return { personId, email: text(row.email), signInType, allowed: row.allowed, pausedUntil: text(row.paused_until) };
    },
    async checkCurrent(email, secret) {
      const client = createClient(settings.url, settings.publishableKey, NO_SESSION);
      const { data, error } = await client.auth.signInWithPassword({ email, password: secret });
      if (error || !data.session || !data.user) return { ok: false, status: error?.status, code: error?.code };
      const session = data.session;
      return {
        ok: true,
        userId: data.user.id,
        accessToken: session.access_token,
        refreshToken: session.refresh_token,
        expiresAt: session.expires_at ?? Math.floor(Date.now() / 1000) + session.expires_in,
      };
    },
    async endSession(accessToken) {
      const { error } = await server.auth.admin.signOut(accessToken, 'local');
      if (error) throw new Error('signOut failed');
    },
    async succeeded(personId) {
      const { error } = await server.rpc('username_sign_in_succeeded', { p_person_id: personId });
      if (error) throw new Error('username_sign_in_succeeded failed');
    },
    async updateAsCaller(accessToken, newSecret) {
      const response = await fetchFn(`${settings.url}/auth/v1/user`, {
        method: 'PUT',
        headers: {
          apikey: settings.publishableKey,
          authorization: `Bearer ${accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ password: newSecret }),
      });
      if (response.ok) return { ok: true };
      let code: string | undefined;
      try {
        const body = (await response.json()) as Record<string, unknown>;
        code = text(body.error_code) ?? (typeof body.code === 'string' ? body.code : undefined) ?? undefined;
      } catch {
        code = undefined;
      }
      return { ok: false, status: response.status, code };
    },
    async finish(personId, keepSessionId) {
      const { error } = await server.rpc('password_change_finish', { p_person_id: personId, p_keep_session: keepSessionId });
      if (error) throw new Error('password_change_finish failed');
    },
    log(line) {
      console.error(line);
    },
  };
}
