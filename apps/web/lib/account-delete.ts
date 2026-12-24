import { parseAccountDeleteBody } from '@ohh/shared';
import { createClient } from './supabase-client';
import { emptyResponse, jsonResponse, readSmallJson } from './kid-sign-in';
import type { ServerSupabaseSettings } from './server-env';

// POST /api/account/delete (DIP-S3.4 D-3): a person deletes their own account.
// 1. The database step runs with the caller's own token: delete_my_account() deletes the caller's
//    person row and personal budget (the owner first hands the owner role to another parent).
//    Nothing in the body says whose account goes; the database takes it from the token.
// 2. Then the caller's Auth user is deleted with the secret key. Its id comes only from the
//    caller's verified token, never from the body.
// If step 2 fails after step 1, the answer is sign_in_not_deleted. A retry (B-2 a) finds no person
// for the token, asks whether any person row at all still uses that sign-in, and deletes it only
// when none does: a removed person's sign-in is never deleted here. Nothing secret is logged.

export type DeleteOutcome =
  | { ok: true; authUserId: string | null }
  | { ok: false; error: 'not_allowed' | 'hand_off_required' };

export interface AccountDeleteDeps {
  /** The Auth user id for an access token; null when Auth does not accept it. Throws when Auth can't be reached. */
  getUserId(accessToken: string): Promise<string | null>;
  /** The database step with the caller's token. Throws on any failure other than a refusal. */
  deleteMine(accessToken: string, handOffTo: string | null): Promise<DeleteOutcome>;
  /** With the secret key: whether any person row, in any status, uses this sign-in. May throw. */
  signInHasPerson(authUserId: string): Promise<boolean>;
  /** With the secret key: whether a Steward person or another OHh app (Keeper) still uses this sign-in (STEW-190). May throw. */
  signInInUse(authUserId: string): Promise<boolean>;
  /** With the secret key; true when done (already gone counts). May throw. */
  deleteSignIn(authUserId: string): Promise<boolean>;
  log(line: string): void;
}

const BEARER = /^Bearer ([A-Za-z0-9._~+/-]{1,4096}=*)$/;

async function deleteSignIn(deps: AccountDeleteDeps, authUserId: string): Promise<boolean> {
  try {
    return await deps.deleteSignIn(authUserId);
  } catch {
    return false;
  }
}

/** True when the sign-in stays because another OHh app uses it (logged), false to delete it, null when unknown. */
async function keptForOtherApp(deps: AccountDeleteDeps, authUserId: string): Promise<boolean | null> {
  try {
    const inUse = await deps.signInInUse(authUserId);
    if (inUse) deps.log(`account-delete: Auth user ${authUserId} kept: still used by another app`);
    return inUse;
  } catch {
    return null;
  }
}

export async function handleAccountDelete(request: Request, deps: AccountDeleteDeps | null): Promise<Response> {
  const body = await readSmallJson(request);
  const input = body.ok ? parseAccountDeleteBody(body.value) : null;
  if (input === null) return jsonResponse(400, { error: 'invalid_input' });
  if (deps === null) return jsonResponse(503, { error: 'not_configured' });

  const token = BEARER.exec(request.headers.get('authorization') ?? '')?.[1];
  if (token === undefined) return jsonResponse(401, { error: 'not_signed_in' });

  let userId: string | null;
  let outcome: DeleteOutcome;
  try {
    userId = await deps.getUserId(token);
    if (userId === null) return jsonResponse(401, { error: 'not_signed_in' });
    outcome = await deps.deleteMine(token, input.handOffTo);
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }

  if (!outcome.ok) {
    if (outcome.error === 'hand_off_required') return jsonResponse(409, { error: 'hand_off_required' });
    // B-2 (a): no person for this sign-in. Finish an earlier delete only when no person row at all
    // still uses it; a removed person keeps their (blocked) sign-in and is refused.
    let hasPerson: boolean;
    try {
      hasPerson = await deps.signInHasPerson(userId);
    } catch {
      return jsonResponse(503, { error: 'unavailable' });
    }
    if (hasPerson) return jsonResponse(403, { error: 'not_allowed' });
    const kept = await keptForOtherApp(deps, userId);
    if (kept === null) return jsonResponse(503, { error: 'unavailable' });
    if (kept) return emptyResponse(204);
    if (!(await deleteSignIn(deps, userId))) {
      deps.log(`account-delete: retry could not delete leftover Auth user ${userId}`);
      return jsonResponse(500, { error: 'sign_in_not_deleted' });
    }
    deps.log(`account-delete: retry deleted leftover Auth user ${userId}`);
    return emptyResponse(204);
  }

  if (outcome.authUserId !== userId) {
    // delete_my_account answers the caller's own sign-in, so this can't happen; delete nothing else.
    deps.log(`account-delete: the database answered a different sign-in than the token's (${userId}); the sign-in was not deleted`);
    return jsonResponse(500, { error: 'sign_in_not_deleted' });
  }
  // STEW-190: the Steward account is gone; keep the shared login when another OHh app still uses it.
  const kept = await keptForOtherApp(deps, userId);
  if (kept === null) {
    deps.log(`account-delete: account deleted, but could not tell whether Auth user ${userId} is still used; a retry finishes it`);
    return jsonResponse(500, { error: 'sign_in_not_deleted' });
  }
  if (kept) return emptyResponse(204);
  if (!(await deleteSignIn(deps, userId))) {
    deps.log(`account-delete: account deleted, but Auth user ${userId} was not; a retry finishes it`);
    return jsonResponse(500, { error: 'sign_in_not_deleted' });
  }
  return emptyResponse(204);
}

const NO_SESSION = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The database's answer to delete_my_account, as the route needs it. */
export function deleteOutcome(data: unknown, error: { code?: string; message?: string } | null): DeleteOutcome {
  if (error) {
    if (error.code === '42501') return { ok: false, error: 'not_allowed' };
    if (error.code === 'P0001' && error.message === 'hand_off_required') return { ok: false, error: 'hand_off_required' };
    throw new Error('account delete failed');
  }
  if (data === null) return { ok: true, authUserId: null };
  if (typeof data === 'string' && UUID.test(data)) return { ok: true, authUserId: data.toLowerCase() };
  throw new Error('account delete answered something unexpected');
}

/** The real deps over the local or hosted Supabase project. */
export function supabaseAccountDeleteDeps(settings: ServerSupabaseSettings): AccountDeleteDeps {
  const server = createClient(settings.url, settings.secretKey, NO_SESSION);
  const publicClient = createClient(settings.url, settings.publishableKey, NO_SESSION);
  return {
    async getUserId(accessToken) {
      const { data, error } = await publicClient.auth.getUser(accessToken);
      if (error) {
        if (error.status !== undefined && error.status >= 400 && error.status < 500) return null;
        throw new Error('getUser failed');
      }
      return data.user?.id?.toLowerCase() ?? null;
    },
    async deleteMine(accessToken, handOffTo) {
      const asCaller = createClient(settings.url, settings.publishableKey, {
        ...NO_SESSION,
        global: { headers: { Authorization: `Bearer ${accessToken}` } },
      });
      const { data, error } = await asCaller.rpc('delete_my_account', handOffTo === null ? {} : { p_hand_off_to: handOffTo });
      return deleteOutcome(data, error);
    },
    async signInHasPerson(authUserId) {
      const { data, error } = await server.rpc('sign_in_has_person', { p_auth_user_id: authUserId });
      if (error || typeof data !== 'boolean') throw new Error('sign-in check failed');
      return data;
    },
    async signInInUse(authUserId) {
      const { data, error } = await server.rpc('sign_in_in_use', { p_auth_user_id: authUserId });
      if (error || typeof data !== 'boolean') throw new Error('sign-in use check failed');
      return data;
    },
    async deleteSignIn(authUserId) {
      const { error } = await server.auth.admin.deleteUser(authUserId);
      return !error || error.status === 404;
    },
    log(line) {
      console.error(line);
    },
  };
}
