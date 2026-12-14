import { randomInt, randomUUID } from 'node:crypto';
import {
  HIDDEN_MEMBER_EMAIL_DOMAIN,
  MAX_MEMBER_BODY_BYTES,
  checkAddAdult,
  makeTemporaryPassword,
  parseFirstPasswordBody,
  parseResetMemberPasswordBody,
  parseUsernameSignInBody,
  type AddAdultError,
  type AddAdultInput,
  type MemberLogin,
} from '@ohh/shared';
import { createClient } from '@supabase/supabase-js';
import { jsonResponse, readSmallJson } from './kid-sign-in';
import type { ServerSupabaseSettings } from './server-env';

// Owner-made logins for every member (DIP-S3.7 D-4). Four routes:
//   POST /api/people/add-adult       a parent makes an adult's login (parent's token)
//   POST /api/auth/username-sign-in  household code, username and PIN or password
//   POST /api/auth/first-password    the adult replaces the temporary password with their own
//   POST /api/people/reset-password  the owner gives an adult a new temporary password
// Every answer is a fixed code. No password, PIN, temporary password or hidden sign-in address
// is ever logged, sent back in an error, or written to history (build note 4). Every try at a
// secret is counted by username_sign_in_begin under a row lock before Auth is asked (note 3).

export type DatabaseRefusal = { ok: false; error: AddAdultError; hint?: string | null };

export type AuthSignInOutcome =
  | { ok: true; userId: string; accessToken: string; refreshToken: string; expiresAt: number }
  | { ok: false; status?: number; code?: string };

export interface BeginRow {
  personId: string;
  /** The Auth address; null when the try is refused. Never leaves the server. */
  email: string | null;
  signInType: 'username_pin' | 'username_password';
  mustSetPassword: boolean;
  allowed: boolean;
  pausedUntil: string | null;
}

export interface MemberLoginDeps {
  /** The Auth user id for an access token; null when Auth does not accept it. Throws when Auth can't be reached. */
  getUserId(accessToken: string): Promise<string | null>;
  /** prepare_add_adult with the parent's token. Throws on any failure that is not a refusal. */
  prepareAdd(accessToken: string, input: AddAdultInput): Promise<{ ok: true; actorPersonId: string } | DatabaseRefusal>;
  /** The admin API makes the hidden sign-in with the temporary password. */
  createLogin(email: string, password: string): Promise<{ ok: true; userId: string } | { ok: false; code?: string }>;
  /** create_adult with the secret key. Throws on any failure that is not a refusal. */
  create(actorPersonId: string, input: AddAdultInput, authUserId: string): Promise<{ ok: true; personId: string } | DatabaseRefusal>;
  /** Deletes the sign-in this request made. Throws on failure. */
  deleteLogin(userId: string): Promise<void>;
  /** The person's username and their household's code. Throws on failure. */
  loginNames(personId: string): Promise<{ householdCode: string; username: string }>;
  /** username_sign_in_begin with the secret key: null when nobody matches. Throws on failure. */
  begin(householdCode: string, username: string): Promise<BeginRow | null>;
  /** Supabase Auth password sign-in on a fresh client. */
  signIn(email: string, secret: string): Promise<AuthSignInOutcome>;
  /** Ends the session of this access token and every other session of its user. Throws on failure. */
  revoke(accessToken: string): Promise<void>;
  /** username_sign_in_succeeded with the secret key. Throws on failure. */
  succeeded(personId: string): Promise<void>;
  /** The admin API's password change (and email, confirmed, when given). */
  setPassword(authUserId: string, password: string, email: string | null): Promise<{ ok: true } | { ok: false; status?: number; code?: string }>;
  /** finish_temporary_password with the secret key. Throws on failure. */
  finish(personId: string): Promise<void>;
  /** prepare_password_reset with the owner's token; null when refused. Throws on any other failure. */
  prepareReset(accessToken: string, personId: string): Promise<{ actorPersonId: string; memberAuthUserId: string } | null>;
  /** record_password_reset with the secret key. Throws on failure. */
  recordReset(actorPersonId: string, personId: string): Promise<void>;
  /** Logs a line that holds no secret and no address. */
  log(line: string): void;
}

export interface MemberLoginTools {
  /** A random integer from 0 to max - 1 (crypto.randomInt). */
  randomInt(max: number): number;
  /** A random UUID for the hidden address. */
  randomId(): string;
}

export const NODE_TOOLS: MemberLoginTools = { randomInt: (max) => randomInt(max), randomId: () => randomUUID() };

const BEARER = /^Bearer ([A-Za-z0-9._~+/-]{1,4096}=*)$/;

export function hiddenMemberEmail(randomId: () => string): string {
  return `${randomId()}@${HIDDEN_MEMBER_EMAIL_DOMAIN}`;
}

function bearer(request: Request): string | undefined {
  return BEARER.exec(request.headers.get('authorization') ?? '')?.[1];
}

function isoOrNull(value: string | null): string | null {
  if (value === null) return null;
  const time = new Date(value);
  return Number.isNaN(time.getTime()) ? null : time.toISOString();
}

function rateLimited(outcome: { status?: number; code?: string }): boolean {
  return outcome.status === 429 || outcome.code === 'over_request_rate_limit';
}

function refusalResponse(refusal: DatabaseRefusal): Response {
  switch (refusal.error) {
    case 'not_allowed':
      return jsonResponse(403, { error: 'not_allowed' });
    case 'limit_reached':
      return jsonResponse(409, { error: 'limit_reached', hint: refusal.hint ?? null });
    case 'username_taken':
      return jsonResponse(409, { error: 'username_taken' });
    case 'invalid_input':
      return jsonResponse(400, { error: 'invalid_input' });
    default:
      return jsonResponse(503, { error: 'unavailable' });
  }
}

function loginResponse(login: MemberLogin): Response {
  return jsonResponse(200, { ...login });
}

/** The answer to a wrong secret: 401, or 429 when this try started the pause. */
function wrongSecretResponse(row: BeginRow, outcome: { status?: number; code?: string }): Response {
  if (outcome.code === 'invalid_credentials') {
    const pausedUntil = isoOrNull(row.pausedUntil);
    return pausedUntil === null
      ? jsonResponse(401, { error: 'wrong_credentials' })
      : jsonResponse(429, { error: 'paused', pausedUntil });
  }
  if (rateLimited(outcome)) return jsonResponse(429, { error: 'too_many_tries' });
  return jsonResponse(503, { error: 'unavailable' });
}

/**
 * Looks the person up and counts the try. Returns the row when the secret may be checked, or the
 * answer to send: one 401 for an unknown household or username (never told apart from a wrong
 * secret), 429 while paused.
 */
async function beginTry(deps: MemberLoginDeps, householdCode: string, username: string): Promise<BeginRow | Response> {
  let row: BeginRow | null;
  try {
    row = await deps.begin(householdCode, username);
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }
  if (row === null) return jsonResponse(401, { error: 'wrong_credentials' });
  if (!row.allowed) {
    const pausedUntil = isoOrNull(row.pausedUntil);
    return pausedUntil === null
      ? jsonResponse(503, { error: 'unavailable' })
      : jsonResponse(429, { error: 'paused', pausedUntil });
  }
  if (row.email === null) return jsonResponse(503, { error: 'unavailable' });
  return row;
}

// POST /api/people/add-adult ----------------------------------------------------------------
export async function handleAddAdult(
  request: Request,
  deps: MemberLoginDeps | null,
  tools: MemberLoginTools = NODE_TOOLS,
): Promise<Response> {
  const body = await readSmallJson(request, MAX_MEMBER_BODY_BYTES);
  const checked = body.ok ? checkAddAdult(body.value) : { ok: false as const, fields: [] };
  if (!checked.ok) return jsonResponse(400, { error: 'invalid_input', fields: checked.fields });
  const input = checked.value;
  if (deps === null) return jsonResponse(503, { error: 'not_configured' });

  const token = bearer(request);
  if (token === undefined) return jsonResponse(401, { error: 'not_signed_in' });

  let actorPersonId: string;
  try {
    if ((await deps.getUserId(token)) === null) return jsonResponse(401, { error: 'not_signed_in' });
    const prepared = await deps.prepareAdd(token, input);
    if (!prepared.ok) return refusalResponse(prepared);
    actorPersonId = prepared.actorPersonId;
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }

  const temporaryPassword = makeTemporaryPassword(tools.randomInt);
  let made: Awaited<ReturnType<MemberLoginDeps['createLogin']>>;
  try {
    made = await deps.createLogin(hiddenMemberEmail(tools.randomId), temporaryPassword);
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }
  if (!made.ok) return jsonResponse(503, { error: 'unavailable' });

  let created: Awaited<ReturnType<MemberLoginDeps['create']>> | null = null;
  try {
    created = await deps.create(actorPersonId, input, made.userId);
  } catch {
    created = null;
  }
  if (created === null || !created.ok) {
    // Nothing was added: take back the sign-in this request made, and only that one.
    try {
      await deps.deleteLogin(made.userId);
    } catch {
      deps.log(`add-adult: a sign-in made by this request could not be deleted (Auth user ${made.userId})`);
    }
    return created === null ? jsonResponse(503, { error: 'unavailable' }) : refusalResponse(created);
  }

  try {
    const names = await deps.loginNames(created.personId);
    return loginResponse({ householdCode: names.householdCode, username: names.username, temporaryPassword });
  } catch {
    // The adult is added; the owner can give them a new temporary password with Reset password.
    deps.log(`add-adult: person ${created.personId} added, but their login details could not be read back`);
    return jsonResponse(500, { error: 'added_without_details' });
  }
}

// POST /api/auth/username-sign-in -------------------------------------------------------------
export async function handleUsernameSignIn(request: Request, deps: MemberLoginDeps | null): Promise<Response> {
  const body = await readSmallJson(request, MAX_MEMBER_BODY_BYTES);
  const input = body.ok ? parseUsernameSignInBody(body.value) : null;
  if (input === null) return jsonResponse(400, { error: 'invalid_input' });
  if (deps === null) return jsonResponse(503, { error: 'not_configured' });

  const row = await beginTry(deps, input.householdCode, input.username);
  if (row instanceof Response) return row;

  let outcome: AuthSignInOutcome;
  try {
    outcome = await deps.signIn(row.email as string, input.secret);
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }
  if (!outcome.ok) return wrongSecretResponse(row, outcome);

  try {
    await deps.succeeded(row.personId);
  } catch {
    // A count left behind ends with its 15-minute window.
  }

  if (row.mustSetPassword) {
    // D-2.1: no session is handed out with a temporary password.
    try {
      await deps.revoke(outcome.accessToken);
    } catch {
      deps.log(`username-sign-in: a temporary-password session could not be ended (person ${row.personId})`);
    }
    return jsonResponse(409, { error: 'password_change_required' });
  }
  return jsonResponse(200, {
    accessToken: outcome.accessToken,
    refreshToken: outcome.refreshToken,
    expiresAt: outcome.expiresAt,
  });
}

// POST /api/auth/first-password ---------------------------------------------------------------
export async function handleFirstPassword(request: Request, deps: MemberLoginDeps | null): Promise<Response> {
  const body = await readSmallJson(request, MAX_MEMBER_BODY_BYTES);
  const input = body.ok ? parseFirstPasswordBody(body.value) : null;
  if (input === null) return jsonResponse(400, { error: 'invalid_input' });
  if (input.newPassword.toUpperCase() === input.temporaryPassword) return jsonResponse(400, { error: 'same_password' });
  if (deps === null) return jsonResponse(503, { error: 'not_configured' });

  const row = await beginTry(deps, input.householdCode, input.username);
  if (row instanceof Response) return row;
  if (row.signInType !== 'username_password') return jsonResponse(401, { error: 'wrong_credentials' });

  // The temporary password must be right; Auth checks it, on a session the phone never sees.
  let check: AuthSignInOutcome;
  try {
    check = await deps.signIn(row.email as string, input.temporaryPassword);
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }
  if (!check.ok) return wrongSecretResponse(row, check);
  try {
    await deps.revoke(check.accessToken);
  } catch {
    // finish_temporary_password ends it too, and until then it reads nothing (D-2.2).
  }
  if (!row.mustSetPassword) {
    try {
      await deps.succeeded(row.personId);
    } catch {
      // A count left behind ends with its 15-minute window.
    }
    return jsonResponse(409, { error: 'not_needed' });
  }

  let changed: Awaited<ReturnType<MemberLoginDeps['setPassword']>>;
  try {
    changed = await deps.setPassword(check.userId, input.newPassword, input.email);
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }
  if (!changed.ok) {
    if (changed.code === 'weak_password') return jsonResponse(400, { error: 'weak_password' });
    if (changed.code === 'same_password') return jsonResponse(400, { error: 'same_password' });
    if (changed.code === 'email_exists') return jsonResponse(409, { error: 'email_exists' });
    if (rateLimited(changed)) return jsonResponse(429, { error: 'too_many_tries' });
    return jsonResponse(503, { error: 'unavailable' });
  }

  // The temporary password no longer works; now lift the lock and end every earlier session.
  try {
    await deps.finish(row.personId);
  } catch {
    deps.log(`first-password: password set but the temporary-password lock was not lifted (person ${row.personId})`);
    return jsonResponse(500, { error: 'not_finished' });
  }

  let fresh: AuthSignInOutcome;
  try {
    fresh = await deps.signIn(input.email ?? (row.email as string), input.newPassword);
  } catch {
    return jsonResponse(409, { error: 'not_needed' });
  }
  if (!fresh.ok) return jsonResponse(409, { error: 'not_needed' });
  return jsonResponse(200, {
    accessToken: fresh.accessToken,
    refreshToken: fresh.refreshToken,
    expiresAt: fresh.expiresAt,
  });
}

// POST /api/people/reset-password -------------------------------------------------------------
export async function handleResetMemberPassword(
  request: Request,
  deps: MemberLoginDeps | null,
  tools: MemberLoginTools = NODE_TOOLS,
): Promise<Response> {
  const body = await readSmallJson(request, MAX_MEMBER_BODY_BYTES);
  const input = body.ok ? parseResetMemberPasswordBody(body.value) : null;
  if (input === null) return jsonResponse(400, { error: 'invalid_input' });
  if (deps === null) return jsonResponse(503, { error: 'not_configured' });

  const token = bearer(request);
  if (token === undefined) return jsonResponse(401, { error: 'not_signed_in' });

  let target: { actorPersonId: string; memberAuthUserId: string } | null;
  try {
    if ((await deps.getUserId(token)) === null) return jsonResponse(401, { error: 'not_signed_in' });
    target = await deps.prepareReset(token, input.personId);
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }
  if (target === null) return jsonResponse(403, { error: 'not_allowed' });

  // The lock first: whatever happens next, no session of theirs reads anything until they set
  // a new password, and the owner never holds a password that works without that step.
  try {
    await deps.recordReset(target.actorPersonId, input.personId);
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }

  const temporaryPassword = makeTemporaryPassword(tools.randomInt);
  let changed: Awaited<ReturnType<MemberLoginDeps['setPassword']>>;
  try {
    changed = await deps.setPassword(target.memberAuthUserId, temporaryPassword, null);
  } catch {
    changed = { ok: false };
  }
  if (!changed.ok) return jsonResponse(503, { error: 'unavailable' });

  try {
    const names = await deps.loginNames(input.personId);
    return loginResponse({ householdCode: names.householdCode, username: names.username, temporaryPassword });
  } catch {
    deps.log(`reset-password: password reset for person ${input.personId}, but the details could not be read back`);
    return jsonResponse(500, { error: 'reset_without_details' });
  }
}

// The real deps -------------------------------------------------------------------------------

const NO_SESSION = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

const PASSED_ON: Readonly<Record<string, AddAdultError>> = {
  not_allowed: 'not_allowed',
  limit_reached: 'limit_reached',
  username_taken: 'username_taken',
  details_missing: 'invalid_input',
  name_out_of_range: 'invalid_input',
  role_not_allowed: 'invalid_input',
  username_invalid: 'invalid_input',
};

/** A database error as a refusal the route passes on, or null for anything else. */
export function asRefusal(error: { message?: string; hint?: string | null }): DatabaseRefusal | null {
  const code = error.message === undefined ? undefined : PASSED_ON[error.message];
  return code === undefined ? null : { ok: false, error: code, hint: error.hint ?? null };
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** The real deps over the local or hosted Supabase project. */
export function supabaseMemberLoginDeps(settings: ServerSupabaseSettings): MemberLoginDeps {
  const server = createClient(settings.url, settings.secretKey, NO_SESSION);
  const publicClient = createClient(settings.url, settings.publishableKey, NO_SESSION);
  const asCaller = (accessToken: string) =>
    createClient(settings.url, settings.publishableKey, {
      ...NO_SESSION,
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    });
  return {
    async getUserId(accessToken) {
      const { data, error } = await publicClient.auth.getUser(accessToken);
      if (error) {
        if (error.status !== undefined && error.status >= 400 && error.status < 500) return null;
        throw new Error('getUser failed');
      }
      return data.user?.id ?? null;
    },
    async prepareAdd(accessToken, input) {
      const { data, error } = await asCaller(accessToken).rpc('prepare_add_adult', {
        p_display_name: input.displayName,
        p_role: input.role,
        p_username: input.username,
      });
      if (error) {
        const refusal = asRefusal(error);
        if (refusal !== null) return refusal;
        throw new Error('prepare_add_adult failed');
      }
      if (typeof data !== 'string') throw new Error('prepare_add_adult gave no person');
      return { ok: true, actorPersonId: data };
    },
    async createLogin(email, password) {
      const { data, error } = await server.auth.admin.createUser({ email, password, email_confirm: true });
      if (error || !data.user) return { ok: false, code: error?.code };
      return { ok: true, userId: data.user.id };
    },
    async create(actorPersonId, input, authUserId) {
      const { data, error } = await server.rpc('create_adult', {
        p_actor: actorPersonId,
        p_display_name: input.displayName,
        p_role: input.role,
        p_username: input.username,
        p_auth_user_id: authUserId,
      });
      if (error) {
        const refusal = asRefusal(error);
        if (refusal !== null) return refusal;
        throw new Error('create_adult failed');
      }
      if (typeof data !== 'string') throw new Error('create_adult gave no person');
      return { ok: true, personId: data };
    },
    async deleteLogin(userId) {
      const { error } = await server.auth.admin.deleteUser(userId);
      if (error) throw new Error('deleteUser failed');
    },
    async loginNames(personId) {
      const person = await server.from('people').select('username, household_id').eq('id', personId).single();
      const username = text(person.data?.username);
      const householdId = text(person.data?.household_id);
      if (person.error || username === null || householdId === null) throw new Error('people read failed');
      const household = await server.from('households').select('login_code').eq('id', householdId).single();
      const householdCode = text(household.data?.login_code);
      if (household.error || householdCode === null) throw new Error('households read failed');
      return { householdCode, username };
    },
    async begin(householdCode, username) {
      const { data, error } = await server.rpc('username_sign_in_begin', { p_login_code: householdCode, p_username: username });
      if (error) throw new Error('username_sign_in_begin failed');
      const first: unknown = Array.isArray(data) ? data[0] : undefined;
      if (typeof first !== 'object' || first === null) return null;
      const row = first as Record<string, unknown>;
      const personId = text(row.person_id);
      const signInType = row.sign_in_type;
      if (personId === null || typeof row.allowed !== 'boolean' ||
          (signInType !== 'username_pin' && signInType !== 'username_password')) {
        throw new Error('username_sign_in_begin returned an unexpected row');
      }
      return {
        personId,
        email: text(row.email),
        signInType,
        mustSetPassword: row.must_set_password === true,
        allowed: row.allowed,
        pausedUntil: text(row.paused_until),
      };
    },
    async signIn(email, secret) {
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
    async revoke(accessToken) {
      const { error } = await server.auth.admin.signOut(accessToken, 'global');
      if (error) throw new Error('signOut failed');
    },
    async succeeded(personId) {
      const { error } = await server.rpc('username_sign_in_succeeded', { p_person_id: personId });
      if (error) throw new Error('username_sign_in_succeeded failed');
    },
    async setPassword(authUserId, password, email) {
      const { error } = await server.auth.admin.updateUserById(
        authUserId,
        email === null ? { password } : { password, email, email_confirm: true },
      );
      return error ? { ok: false, status: error.status, code: error.code } : { ok: true };
    },
    async finish(personId) {
      const { error } = await server.rpc('finish_temporary_password', { p_person_id: personId });
      if (error) throw new Error('finish_temporary_password failed');
    },
    async prepareReset(accessToken, personId) {
      const { data, error } = await asCaller(accessToken).rpc('prepare_password_reset', { p_person_id: personId });
      if (error) {
        if (error.code === '42501') return null;
        throw new Error('prepare_password_reset failed');
      }
      const first: unknown = Array.isArray(data) ? data[0] : undefined;
      if (typeof first !== 'object' || first === null) return null;
      const row = first as Record<string, unknown>;
      if (typeof row.actor_person_id !== 'string' || typeof row.member_auth_user_id !== 'string') return null;
      return { actorPersonId: row.actor_person_id, memberAuthUserId: row.member_auth_user_id };
    },
    async recordReset(actorPersonId, personId) {
      const { error } = await server.rpc('record_password_reset', { p_actor: actorPersonId, p_person_id: personId });
      if (error) throw new Error('record_password_reset failed');
    },
    log(line) {
      console.error(line);
    },
  };
}

