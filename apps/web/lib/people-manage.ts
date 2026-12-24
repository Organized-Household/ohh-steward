import { parsePeopleManageBody, type PeopleManageAction } from '@ohh/shared';
import { createClient } from './supabase-client';
import { emptyResponse, jsonResponse, readSmallJson } from './kid-sign-in';
import type { ServerSupabaseSettings } from './server-env';

// POST /api/people/manage (DIP-S5.5 D-2): remove, restore or delete a person for good.
// 1. The database step runs with the parent's own token; the database decides who may act on whom
//    and records the change in history as theirs.
// 2. Then the sign-in step runs with the secret key: remove blocks the person's Auth user, restore
//    lifts the block, delete deletes the Auth user. A person with no sign-in has no Auth step.
// If step 2 fails after step 1, remove and restore answer auth_retry: both database steps are safe to
// repeat, so a retry only repeats the sign-in step. Nothing secret is logged or returned.

export type ChangeOutcome =
  | { ok: true; authUserId: string | null }
  | { ok: false; error: 'not_allowed' }
  | { ok: false; error: 'limit_reached'; hint: string | null };

export interface PeopleManageDeps {
  /** The Auth user id for an access token; null when Auth does not accept it. Throws when Auth can't be reached. */
  getUserId(accessToken: string): Promise<string | null>;
  /** The database step with the parent's token. Throws on any failure other than a refusal. */
  change(accessToken: string, action: PeopleManageAction, personId: string): Promise<ChangeOutcome>;
  /** The sign-in step with the secret key; true when done. May throw. */
  block(authUserId: string): Promise<boolean>;
  unblock(authUserId: string): Promise<boolean>;
  /** With the secret key: whether a Steward person or another OHh app (Keeper) still uses this sign-in (STEW-190). May throw. */
  signInInUse(authUserId: string): Promise<boolean>;
  /** With the secret key: whether another OHh app (Keeper) uses this sign-in, ignoring Steward (STEW-192). May throw. */
  signInUsedByOtherApp(authUserId: string): Promise<boolean>;
  deleteSignIn(authUserId: string): Promise<boolean>;
  log(line: string): void;
}

const BEARER = /^Bearer ([A-Za-z0-9._~+/-]{1,4096}=*)$/;

/** Blocked for 100 years: Auth's ban has no "for ever". */
export const BAN_DURATION = '876000h';

async function signInStep(deps: PeopleManageDeps, action: PeopleManageAction, authUserId: string): Promise<boolean> {
  try {
    if (action === 'remove') {
      // STEW-192: Steward's own data already blocks a removed person; don't ban a login another
      // OHh app uses. A failed check doesn't ban either (B-1 (a)).
      let other: boolean;
      try {
        other = await deps.signInUsedByOtherApp(authUserId);
      } catch {
        other = true;
      }
      if (other) {
        deps.log(`people-manage: Auth user ${authUserId} not blocked: still used by another app`);
        return true;
      }
      return await deps.block(authUserId);
    }
    if (action === 'restore') return await deps.unblock(authUserId);
    // STEW-190: a login another OHh app still uses is kept; Steward lifts only its own ban (set at remove).
    if (await deps.signInInUse(authUserId)) {
      const unblocked = await deps.unblock(authUserId);
      if (unblocked) deps.log(`people-manage: Auth user ${authUserId} kept: still used by another app`);
      return unblocked;
    }
    return await deps.deleteSignIn(authUserId);
  } catch {
    return false;
  }
}

export async function handlePeopleManage(request: Request, deps: PeopleManageDeps | null): Promise<Response> {
  const body = await readSmallJson(request);
  const input = body.ok ? parsePeopleManageBody(body.value) : null;
  if (input === null) return jsonResponse(400, { error: 'invalid_input' });
  if (deps === null) return jsonResponse(503, { error: 'not_configured' });

  const token = BEARER.exec(request.headers.get('authorization') ?? '')?.[1];
  if (token === undefined) return jsonResponse(401, { error: 'not_signed_in' });

  let changed: ChangeOutcome;
  try {
    if ((await deps.getUserId(token)) === null) return jsonResponse(401, { error: 'not_signed_in' });
    changed = await deps.change(token, input.action, input.personId);
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }
  if (!changed.ok) {
    return changed.error === 'limit_reached'
      ? jsonResponse(409, { error: 'limit_reached', hint: changed.hint })
      : jsonResponse(403, { error: 'not_allowed' });
  }

  if (changed.authUserId !== null && !(await signInStep(deps, input.action, changed.authUserId))) {
    if (input.action === 'delete') {
      deps.log(`people-manage: person ${input.personId} deleted, but Auth user ${changed.authUserId} was not deleted (it stays blocked)`);
      return jsonResponse(500, { error: 'sign_in_not_deleted' });
    }
    deps.log(`people-manage: ${input.action} saved for person ${input.personId}, but the sign-in step failed; a retry repeats it`);
    return jsonResponse(503, { error: 'auth_retry' });
  }
  return emptyResponse(204);
}

const NO_SESSION = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

const RPC: Readonly<Record<PeopleManageAction, 'remove_person' | 'restore_person' | 'delete_removed_person'>> = {
  remove: 'remove_person',
  restore: 'restore_person',
  delete: 'delete_removed_person',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The database's answer to one of the three calls, as the route needs it. */
export function changeOutcome(data: unknown, error: { code?: string; message?: string; hint?: string | null } | null): ChangeOutcome {
  if (error) {
    if (error.code === '42501') return { ok: false, error: 'not_allowed' };
    if (error.code === 'P0001' && error.message === 'limit_reached') return { ok: false, error: 'limit_reached', hint: error.hint ?? null };
    throw new Error('people change failed');
  }
  if (data === null) return { ok: true, authUserId: null };
  if (typeof data === 'string' && UUID.test(data)) return { ok: true, authUserId: data };
  throw new Error('people change answered something unexpected');
}

/** The real deps over the local or hosted Supabase project. */
export function supabasePeopleManageDeps(settings: ServerSupabaseSettings): PeopleManageDeps {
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
    async change(accessToken, action, personId) {
      const asCaller = createClient(settings.url, settings.publishableKey, {
        ...NO_SESSION,
        global: { headers: { Authorization: `Bearer ${accessToken}` } },
      });
      const { data, error } = await asCaller.rpc(RPC[action], { p_person_id: personId });
      return changeOutcome(data, error);
    },
    async block(authUserId) {
      const { error } = await server.auth.admin.updateUserById(authUserId, { ban_duration: BAN_DURATION });
      return !error;
    },
    async unblock(authUserId) {
      const { error } = await server.auth.admin.updateUserById(authUserId, { ban_duration: 'none' });
      return !error;
    },
    async signInInUse(authUserId) {
      const { data, error } = await server.rpc('sign_in_in_use', { p_auth_user_id: authUserId });
      if (error || typeof data !== 'boolean') throw new Error('sign-in use check failed');
      return data;
    },
    async signInUsedByOtherApp(authUserId) {
      const { data, error } = await server.rpc('sign_in_used_by_other_app', { p_auth_user_id: authUserId });
      if (error || typeof data !== 'boolean') throw new Error('other-app check failed');
      return data;
    },
    async deleteSignIn(authUserId) {
      const { error } = await server.auth.admin.deleteUser(authUserId);
      // Already gone counts as done, so a later clean-up can't fail on it.
      return !error || error.status === 404;
    },
    log(line) {
      console.error(line);
    },
  };
}
