import { HIDDEN_CHILD_EMAIL_DOMAIN, checkAddChild, type AddChildError, type AddChildInput } from '@ohh/shared';
import { createClient } from '@supabase/supabase-js';
import { jsonResponse, readSmallJson } from './kid-sign-in';
import type { ServerSupabaseSettings } from './server-env';

// POST /api/people/add-child (DIP-S5.2 B-2, R-1, R-2). The database decides who may add a
// child, with the parent's own token; the actor and the household come only from that token.
// The PIN and the hidden sign-in address are never logged or sent back.

/** A database refusal the route passes on (D-1). */
export type DatabaseRefusal = { ok: false; error: AddChildError; hint?: string | null };

export interface AddChildDeps {
  /** The Auth user id for an access token; null when Auth does not accept it. Throws when Auth can't be reached. */
  getUserId(accessToken: string): Promise<string | null>;
  /** prepare_add_child with the parent's token: the parent's person id, or the refusal. Throws on any other failure. */
  prepare(accessToken: string, input: AddChildInput): Promise<{ ok: true; actorPersonId: string } | DatabaseRefusal>;
  /** The admin API makes a hidden child sign-in with the PIN as password. */
  createLogin(email: string, pin: string): Promise<{ ok: true; userId: string } | { ok: false; code?: string }>;
  /** create_child with the secret key. Throws on any failure that is not a refusal. */
  create(actorPersonId: string, input: AddChildInput, authUserId: string | null): Promise<{ ok: true; personId: string } | DatabaseRefusal>;
  /** Deletes the sign-in this request made. Throws on failure. */
  deleteLogin(userId: string): Promise<void>;
  log(line: string): void;
}

const BEARER = /^Bearer ([A-Za-z0-9._~+/-]{1,4096}=*)$/;

/** The answer for a database refusal. */
function refusalResponse(refusal: DatabaseRefusal): Response {
  switch (refusal.error) {
    case 'not_allowed':
      return jsonResponse(403, { error: 'not_allowed' });
    case 'limit_reached':
      return jsonResponse(409, { error: 'limit_reached', hint: refusal.hint ?? null });
    case 'username_taken':
      return jsonResponse(409, { error: 'username_taken' });
    case 'birth_date_out_of_range':
      return jsonResponse(400, { error: 'birth_date_out_of_range', fields: ['birthMonth'] });
    case 'invalid_input':
      return jsonResponse(400, { error: 'invalid_input' });
    default:
      return jsonResponse(503, { error: 'unavailable' });
  }
}

export function hiddenChildEmail(randomId: () => string = () => crypto.randomUUID()): string {
  return `${randomId()}@${HIDDEN_CHILD_EMAIL_DOMAIN}`;
}

export async function handleAddChild(
  request: Request,
  deps: AddChildDeps | null,
  randomId?: () => string,
): Promise<Response> {
  const body = await readSmallJson(request);
  const checked = body.ok ? checkAddChild(body.value) : { ok: false as const, fields: [] };
  if (!checked.ok) return jsonResponse(400, { error: 'invalid_input', fields: checked.fields });
  const input = checked.value;
  if (deps === null) return jsonResponse(503, { error: 'not_configured' });

  const token = BEARER.exec(request.headers.get('authorization') ?? '')?.[1];
  if (token === undefined) return jsonResponse(401, { error: 'not_signed_in' });

  let actorPersonId: string;
  try {
    if ((await deps.getUserId(token)) === null) return jsonResponse(401, { error: 'not_signed_in' });
    const prepared = await deps.prepare(token, input);
    if (!prepared.ok) return refusalResponse(prepared);
    actorPersonId = prepared.actorPersonId;
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }

  // Username and PIN: the hidden sign-in first, so the person is linked in the same step (B-2).
  let madeUserId: string | null = null;
  if (input.signInType === 'username_pin' && input.pin !== null) {
    let made: Awaited<ReturnType<AddChildDeps['createLogin']>>;
    try {
      made = await deps.createLogin(hiddenChildEmail(randomId), input.pin);
    } catch {
      return jsonResponse(503, { error: 'unavailable' });
    }
    if (!made.ok) {
      return made.code === 'weak_password'
        ? jsonResponse(400, { error: 'weak_pin', fields: ['pin'] })
        : jsonResponse(503, { error: 'unavailable' });
    }
    madeUserId = made.userId;
  }

  let created: Awaited<ReturnType<AddChildDeps['create']>> | null = null;
  try {
    created = await deps.create(actorPersonId, input, madeUserId);
  } catch {
    created = null;
  }
  if (created !== null && created.ok) return jsonResponse(201, { personId: created.personId });

  // Nothing was added: take back the sign-in this request made, and only that one.
  if (madeUserId !== null) {
    try {
      await deps.deleteLogin(madeUserId);
    } catch {
      deps.log(`add-child: a child sign-in made by this request could not be deleted (${madeUserId})`);
    }
  }
  return created === null ? jsonResponse(503, { error: 'unavailable' }) : refusalResponse(created);
}

const NO_SESSION = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

const PASSED_ON: Readonly<Record<string, AddChildError>> = {
  not_allowed: 'not_allowed',
  limit_reached: 'limit_reached',
  username_taken: 'username_taken',
  birth_date_out_of_range: 'birth_date_out_of_range',
  details_missing: 'invalid_input',
  name_out_of_range: 'invalid_input',
  sign_in_type_not_allowed: 'invalid_input',
  username_invalid: 'invalid_input',
};

/** A database error as a refusal the route passes on, or null for anything else. */
export function asRefusal(error: { message?: string; hint?: string | null }): DatabaseRefusal | null {
  const code = error.message === undefined ? undefined : PASSED_ON[error.message];
  return code === undefined ? null : { ok: false, error: code, hint: error.hint ?? null };
}

/** The RPC arguments both calls share: the birth month and year, never a day (DIP-S5.7 D-2). */
export function addChildRpcArgs(input: AddChildInput) {
  return {
    p_display_name: input.displayName,
    p_birth_year: input.birthYear,
    p_birth_month: input.birthMonth,
    p_sign_in_type: input.signInType,
    p_username: input.username as string,
  };
}

/** The real deps over the local or hosted Supabase project. */
export function supabaseAddChildDeps(settings: ServerSupabaseSettings): AddChildDeps {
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
    async prepare(accessToken, input) {
      const asCaller = createClient(settings.url, settings.publishableKey, {
        ...NO_SESSION,
        global: { headers: { Authorization: `Bearer ${accessToken}` } },
      });
      const { data, error } = await asCaller.rpc('prepare_add_child', addChildRpcArgs(input));
      if (error) {
        const refusal = asRefusal(error);
        if (refusal !== null) return refusal;
        throw new Error('prepare_add_child failed');
      }
      if (typeof data !== 'string') throw new Error('prepare_add_child gave no person');
      return { ok: true, actorPersonId: data };
    },
    async createLogin(email, pin) {
      const { data, error } = await server.auth.admin.createUser({ email, password: pin, email_confirm: true });
      if (error || !data.user) return { ok: false, code: error?.code };
      return { ok: true, userId: data.user.id };
    },
    async create(actorPersonId, input, authUserId) {
      const { data, error } = await server.rpc('create_child', {
        ...addChildRpcArgs(input),
        p_actor: actorPersonId,
        p_auth_user_id: authUserId as string,
      });
      if (error) {
        const refusal = asRefusal(error);
        if (refusal !== null) return refusal;
        throw new Error('create_child failed');
      }
      if (typeof data !== 'string') throw new Error('create_child gave no person');
      return { ok: true, personId: data };
    },
    async deleteLogin(userId) {
      const { error } = await server.auth.admin.deleteUser(userId);
      if (error) throw new Error('deleteUser failed');
    },
    log(line) {
      console.error(line);
    },
  };
}
