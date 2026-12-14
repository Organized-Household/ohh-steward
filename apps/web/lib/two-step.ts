import { parseRemoveTwoStepBody } from '@ohh/shared';
import { createClient } from '@supabase/supabase-js';
import { emptyResponse, jsonResponse, readSmallJson } from './kid-sign-in';
import type { ServerSupabaseSettings } from './server-env';

// POST /api/people/remove-two-step (DIP-S3.6 D-5). A parent removes another person's two-step
// sign-in when a phone is lost. The database decides who may, with the parent's own token (which
// must itself have passed the code if the parent has two-step on); the admin API then deletes the
// person's authenticators; the database ends their sessions, writes history naming the parent and
// leaves them a notice. No factor id, secret or link is ever logged or sent back.

export interface RemoveTwoStepDeps {
  /** The Auth user id for an access token; null when Auth does not accept it. Throws when Auth can't be reached. */
  getUserId(accessToken: string): Promise<string | null>;
  /** prepare_two_step_removal with the parent's token; null when refused. Throws on any other failure. */
  prepare(accessToken: string, personId: string): Promise<{ actorPersonId: string; memberAuthUserId: string } | null>;
  /** The admin API's list of the member's authenticators (ids only). Throws on failure. */
  listFactorIds(authUserId: string): Promise<string[]>;
  /** The admin API's delete of one authenticator. Throws on failure. */
  deleteFactor(authUserId: string, factorId: string): Promise<void>;
  /** record_two_step_removal with the secret key. Throws on failure. */
  record(actorPersonId: string, personId: string): Promise<void>;
  log(line: string): void;
}

const BEARER = /^Bearer ([A-Za-z0-9._~+/-]{1,4096}=*)$/;

export async function handleRemoveTwoStep(request: Request, deps: RemoveTwoStepDeps | null): Promise<Response> {
  const body = await readSmallJson(request);
  const input = body.ok ? parseRemoveTwoStepBody(body.value) : null;
  if (input === null) return jsonResponse(400, { error: 'invalid_input' });
  if (deps === null) return jsonResponse(503, { error: 'not_configured' });

  const token = BEARER.exec(request.headers.get('authorization') ?? '')?.[1];
  if (token === undefined) return jsonResponse(401, { error: 'not_signed_in' });

  let target: { actorPersonId: string; memberAuthUserId: string } | null;
  try {
    if ((await deps.getUserId(token)) === null) return jsonResponse(401, { error: 'not_signed_in' });
    target = await deps.prepare(token, input.personId);
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }
  if (target === null) return jsonResponse(403, { error: 'not_allowed' });

  // Every authenticator goes, verified or half set up. With none at all there is nothing to turn
  // off, so nobody is signed out and no history or notice is written (a false "removed" would be
  // a way to sign any member out everywhere).
  let factorIds: string[];
  try {
    factorIds = await deps.listFactorIds(target.memberAuthUserId);
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }
  if (factorIds.length === 0) return jsonResponse(409, { error: 'nothing_to_remove' });

  let removed = 0;
  try {
    for (const factorId of factorIds) {
      await deps.deleteFactor(target.memberAuthUserId, factorId);
      removed += 1;
    }
  } catch {
    if (removed > 0) deps.log(`remove-two-step: some authenticators removed, not all, for person ${input.personId}`);
    return jsonResponse(503, { error: 'unavailable' });
  }

  try {
    await deps.record(target.actorPersonId, input.personId);
  } catch {
    deps.log(`remove-two-step: not_finished, authenticators removed but sessions and history not recorded for person ${input.personId}`);
    return jsonResponse(500, { error: 'not_finished' });
  }
  return emptyResponse(204);
}

const NO_SESSION = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

/** The real deps over the local or hosted Supabase project. */
export function supabaseRemoveTwoStepDeps(settings: ServerSupabaseSettings): RemoveTwoStepDeps {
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
      const { data, error } = await asCaller.rpc('prepare_two_step_removal', { p_person_id: personId });
      if (error) {
        if (error.code === '42501') return null;
        throw new Error('prepare_two_step_removal failed');
      }
      const first: unknown = Array.isArray(data) ? data[0] : undefined;
      if (typeof first !== 'object' || first === null) return null;
      const row = first as Record<string, unknown>;
      if (typeof row.actor_person_id !== 'string' || typeof row.member_auth_user_id !== 'string') return null;
      return { actorPersonId: row.actor_person_id, memberAuthUserId: row.member_auth_user_id };
    },
    async listFactorIds(authUserId) {
      const { data, error } = await server.auth.admin.mfa.listFactors({ userId: authUserId });
      if (error) throw new Error('listFactors failed');
      return (data?.factors ?? []).map((factor) => factor.id);
    },
    async deleteFactor(authUserId, factorId) {
      const { error } = await server.auth.admin.mfa.deleteFactor({ id: factorId, userId: authUserId });
      if (error) throw new Error('deleteFactor failed');
    },
    async record(actorPersonId, personId) {
      const { error } = await server.rpc('record_two_step_removal', { p_actor: actorPersonId, p_person_id: personId });
      if (error) throw new Error('record_two_step_removal failed');
    },
    log(line) {
      console.error(line);
    },
  };
}
