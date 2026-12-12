import { parseResetPinBody } from '@ohh/shared';
import { createClient } from '@supabase/supabase-js';
import { emptyResponse, jsonResponse, readSmallJson } from './kid-sign-in';
import type { ServerSupabaseSettings } from './server-env';

// POST /api/auth/reset-pin (DIP-S3.2 D-5, D-7). The database decides who may reset whose PIN,
// with the parent's own token; any error denies. The PIN is never logged or recorded.

export type SetPinOutcome = { ok: true } | { ok: false; status?: number; code?: string };

export interface ResetPinDeps {
  /** The Auth user id for an access token; null when Auth does not accept it. Throws when Auth can't be reached. */
  getUserId(accessToken: string): Promise<string | null>;
  /** prepare_pin_reset with the parent's token; null when refused. Throws on any other failure. */
  prepare(accessToken: string, personId: string): Promise<{ actorPersonId: string; childAuthUserId: string } | null>;
  /** The admin API's password change with the secret key. */
  setPin(authUserId: string, pin: string): Promise<SetPinOutcome>;
  /** record_pin_reset with the secret key. Throws on failure. */
  record(actorPersonId: string, personId: string): Promise<void>;
  log(line: string): void;
}

const BEARER = /^Bearer ([A-Za-z0-9._~+/-]{1,4096}=*)$/;

export async function handleResetPin(request: Request, deps: ResetPinDeps | null): Promise<Response> {
  const body = await readSmallJson(request);
  const input = body.ok ? parseResetPinBody(body.value) : null;
  if (input === null) return jsonResponse(400, { error: 'invalid_input' });
  if (deps === null) return jsonResponse(503, { error: 'not_configured' });

  const token = BEARER.exec(request.headers.get('authorization') ?? '')?.[1];
  if (token === undefined) return jsonResponse(401, { error: 'not_signed_in' });

  let target: { actorPersonId: string; childAuthUserId: string } | null;
  try {
    if ((await deps.getUserId(token)) === null) return jsonResponse(401, { error: 'not_signed_in' });
    target = await deps.prepare(token, input.personId);
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }
  if (target === null) return jsonResponse(403, { error: 'not_allowed' });

  let changed: SetPinOutcome;
  try {
    changed = await deps.setPin(target.childAuthUserId, input.pin);
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }
  if (!changed.ok) {
    return changed.code === 'weak_password'
      ? jsonResponse(400, { error: 'weak_pin' })
      : jsonResponse(503, { error: 'unavailable' });
  }

  try {
    await deps.record(target.actorPersonId, input.personId);
  } catch {
    deps.log(`reset-pin: PIN changed but history not saved for person ${input.personId}`);
    return jsonResponse(500, { error: 'history_not_saved' });
  }
  return emptyResponse(204);
}

const NO_SESSION = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

/** The real deps over the local or hosted Supabase project. */
export function supabaseResetPinDeps(settings: ServerSupabaseSettings): ResetPinDeps {
  const server = createClient(settings.url, settings.secretKey, NO_SESSION);
  const publicClient = createClient(settings.url, settings.publishableKey, NO_SESSION);
  return {
    async getUserId(accessToken) {
      const { data, error } = await publicClient.auth.getUser(accessToken);
      if (error) {
        if (error.status !== undefined && error.status >= 400 && error.status < 500) return null;
        throw new Error('getUser failed');
      }
      return data.user?.id ?? null;
    },
    async prepare(accessToken, personId) {
      const asCaller = createClient(settings.url, settings.publishableKey, {
        ...NO_SESSION,
        global: { headers: { Authorization: `Bearer ${accessToken}` } },
      });
      const { data, error } = await asCaller.rpc('prepare_pin_reset', { p_person_id: personId });
      if (error) {
        if (error.code === '42501') return null;
        throw new Error('prepare_pin_reset failed');
      }
      const first: unknown = Array.isArray(data) ? data[0] : undefined;
      if (typeof first !== 'object' || first === null) return null;
      const row = first as Record<string, unknown>;
      if (typeof row.actor_person_id !== 'string' || typeof row.child_auth_user_id !== 'string') return null;
      return { actorPersonId: row.actor_person_id, childAuthUserId: row.child_auth_user_id };
    },
    async setPin(authUserId, pin) {
      const { error } = await server.auth.admin.updateUserById(authUserId, { password: pin });
      return error ? { ok: false, status: error.status, code: error.code } : { ok: true };
    },
    async record(actorPersonId, personId) {
      const { error } = await server.rpc('record_pin_reset', { p_actor: actorPersonId, p_person_id: personId });
      if (error) throw new Error('record_pin_reset failed');
    },
    log(line) {
      console.error(line);
    },
  };
}
