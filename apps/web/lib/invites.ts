import {
  checkInvitePassword,
  inviteLink,
  inviteShareText,
  isInviteRole,
  isInviteToken,
  isUuid,
  type AppEnv,
  type InviteRole,
} from '@ohh/shared';
import { createClient } from '@supabase/supabase-js';
import { jsonResponse, readSmallJson } from './kid-sign-in';
import { RegisterLimiter, callerAddress } from './register';
import type { ServerSupabaseSettings } from './server-env';

// The invite routes (DIP-S5.1 D-2, R-2, R-3, R-5). Every answer is one of the fixed codes below.
// No token, password, email body or Auth or database text is logged or sent back.
//
// POST /api/people/send-invite  Bearer (parent)  { inviteId }
//   200 { sent: true, expiresAt }  401 not_signed_in  403 not_allowed  410 invite_closed
//   503 not_configured (no email settings)  502 send_failed (the new link stays valid)  503 unavailable
// POST /api/invites/lookup  { token }
//   200 { householdName, inviterName, displayName, email, role, expiresAt }  410 invite_closed
// POST /api/invites/accept  { token, password }  or  Bearer (the person's own sign-in)  { token }
//   200 { email }  400 weak_password | password_missing | password_too_long  409 email_exists
//   409 already_in_household  409 limit_reached { hint }  403 wrong_account  410 invite_closed
// Lookup and accept: 400 invalid_input, 429 too_many_tries, 503 not_configured | unavailable.

export const MAX_INVITE_BODY_BYTES = 1024;
const BEARER = /^Bearer ([A-Za-z0-9._~+/-]{1,4096}=*)$/;

export interface InviteDetails {
  inviteId: string;
  householdName: string;
  inviterName: string;
  displayName: string;
  email: string;
  role: InviteRole;
  expiresAt: string;
}

export type AcceptRefusal =
  | 'invite_closed'
  | 'not_allowed'
  | 'unknown_user'
  | 'already_in_household'
  | 'limit_reached';

export type AcceptOutcome = { ok: true; personId: string } | { ok: false; error: AcceptRefusal; hint?: string | null };

export interface InviteDeps {
  /** invite_lookup with the secret key for the token's SHA-256; null when no open invite has it. Throws on failure. */
  lookup(tokenHash: string): Promise<InviteDetails | null>;
  /** The signed-in Auth user for an access token; null when Auth does not accept it. Throws when Auth can't be reached. */
  getUser(accessToken: string): Promise<{ id: string; email: string | null } | null>;
  /** The admin API makes a confirmed sign-in for the invite's email (B-5). */
  createLogin(email: string, password: string): Promise<{ ok: true; userId: string } | { ok: false; code?: string }>;
  /**
   * my_two_step_ok with the caller's own token: false while the account has two-step sign-in on and
   * this token has not passed the code (DIP-S3.6 D-6). Throws on failure.
   */
  twoStepOk(accessToken: string): Promise<boolean>;
  /** accept_invite with the secret key. Throws on any failure that is not a refusal. */
  accept(tokenHash: string, authUserId: string): Promise<AcceptOutcome>;
  /** Deletes the sign-in this request made. Throws on failure. */
  deleteLogin(userId: string): Promise<void>;
  /** renew_invite_token with the parent's own token. */
  renew(
    accessToken: string,
    inviteId: string,
  ): Promise<{ ok: true; token: string; expiresAt: string } | { ok: false; error: 'not_allowed' | 'invite_closed' }>;
  log(line: string): void;
}

export interface EmailSender {
  /** Sends one email; the provider's message id, or null when it refused. Throws when it can't be reached. */
  send(message: { to: string; subject: string; text: string }): Promise<string | null>;
}

const sharedLimiter = new RegisterLimiter();

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function bearer(request: Request): string | null {
  const header = request.headers.get('authorization');
  if (header === null) return null;
  return BEARER.exec(header)?.[1] ?? '';
}

function closed(): Response {
  return jsonResponse(410, { error: 'invite_closed' });
}

/** POST /api/invites/lookup: what the accept page shows (R-6). */
export async function handleInviteLookup(
  request: Request,
  deps: InviteDeps | null,
  options: { limiter?: RegisterLimiter; now?: () => number } = {},
): Promise<Response> {
  const limiter = options.limiter ?? sharedLimiter;
  if (!limiter.allow(callerAddress(request), (options.now ?? Date.now)())) return jsonResponse(429, { error: 'too_many_tries' });
  const body = await readSmallJson(request, MAX_INVITE_BODY_BYTES);
  const token = body.ok && typeof body.value === 'object' && body.value !== null ? (body.value as Record<string, unknown>).token : null;
  if (!isInviteToken(token)) return jsonResponse(400, { error: 'invalid_input' });
  if (deps === null) return jsonResponse(503, { error: 'not_configured' });

  let details: InviteDetails | null;
  try {
    details = await deps.lookup(await sha256Hex(token));
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }
  if (details === null) return closed();
  return jsonResponse(200, {
    householdName: details.householdName,
    inviterName: details.inviterName,
    displayName: details.displayName,
    email: details.email,
    role: details.role,
    expiresAt: details.expiresAt,
  });
}

function acceptRefusal(outcome: { error: AcceptRefusal; hint?: string | null }): Response {
  switch (outcome.error) {
    case 'already_in_household':
      return jsonResponse(409, { error: 'already_in_household' });
    case 'limit_reached':
      return jsonResponse(409, { error: 'limit_reached', hint: outcome.hint ?? null });
    case 'unknown_user':
      return jsonResponse(403, { error: 'wrong_account' });
    default:
      // A used, cancelled or ended invite, or one from someone who is no longer a parent.
      return closed();
  }
}

/** POST /api/invites/accept: a new password for the invited email, or the person's own existing sign-in (R-3). */
export async function handleInviteAccept(
  request: Request,
  deps: InviteDeps | null,
  options: { limiter?: RegisterLimiter; now?: () => number } = {},
): Promise<Response> {
  const limiter = options.limiter ?? sharedLimiter;
  if (!limiter.allow(callerAddress(request), (options.now ?? Date.now)())) return jsonResponse(429, { error: 'too_many_tries' });
  const body = await readSmallJson(request, MAX_INVITE_BODY_BYTES);
  const raw = body.ok && typeof body.value === 'object' && body.value !== null ? (body.value as Record<string, unknown>) : {};
  if (!isInviteToken(raw.token)) return jsonResponse(400, { error: 'invalid_input' });
  const token = raw.token;
  const accessToken = bearer(request);
  if (accessToken === '') return jsonResponse(401, { error: 'not_signed_in' });
  if (accessToken === null) {
    const problem = checkInvitePassword(raw.password);
    if (problem !== null) {
      const error = problem === 'missing' ? 'password_missing' : problem === 'too_long' ? 'password_too_long' : 'weak_password';
      return jsonResponse(400, { error });
    }
  }
  if (deps === null) return jsonResponse(503, { error: 'not_configured' });

  let tokenHash: string;
  let invite: InviteDetails | null;
  try {
    tokenHash = await sha256Hex(token);
    invite = await deps.lookup(tokenHash);
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }
  if (invite === null) return closed();

  // An existing account: signed in with its own password; nothing about the account changes (R-3).
  if (accessToken !== null) {
    let user: { id: string; email: string | null } | null;
    try {
      user = await deps.getUser(accessToken);
    } catch {
      return jsonResponse(503, { error: 'unavailable' });
    }
    if (user === null) return jsonResponse(401, { error: 'not_signed_in' });
    if ((user.email ?? '').trim().toLowerCase() !== invite.email) return jsonResponse(403, { error: 'wrong_account' });
    // accept_invite runs with the secret key, outside the database's session rule, so a password
    // alone must not get past an account's two-step sign-in here (DIP-S3.6 B-3 (a), D-6).
    let outcome: AcceptOutcome;
    try {
      if (!(await deps.twoStepOk(accessToken))) return jsonResponse(403, { error: 'two_step_needed' });
      outcome = await deps.accept(tokenHash, user.id);
    } catch {
      return jsonResponse(503, { error: 'unavailable' });
    }
    return outcome.ok ? jsonResponse(200, { email: invite.email }) : acceptRefusal(outcome);
  }

  // A new sign-in for the invited email, confirmed (B-5).
  let made: Awaited<ReturnType<InviteDeps['createLogin']>>;
  try {
    made = await deps.createLogin(invite.email, raw.password as string);
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }
  if (!made.ok) {
    if (made.code === 'email_exists' || made.code === 'user_already_exists') return jsonResponse(409, { error: 'email_exists' });
    if (made.code === 'weak_password') return jsonResponse(400, { error: 'weak_password' });
    return jsonResponse(503, { error: 'unavailable' });
  }

  let outcome: AcceptOutcome | null;
  try {
    outcome = await deps.accept(tokenHash, made.userId);
  } catch {
    outcome = null;
  }
  if (outcome !== null && outcome.ok) return jsonResponse(200, { email: invite.email });

  // Nothing was made: take back the sign-in this request made, and only that one (R-1).
  try {
    await deps.deleteLogin(made.userId);
  } catch {
    deps.log(`invite accept: a sign-in made by this request could not be deleted (${made.userId})`);
  }
  return outcome === null ? jsonResponse(503, { error: 'unavailable' }) : acceptRefusal(outcome);
}

export function inviteEmail(details: InviteDetails, link: string, expiresAt: string): { subject: string; text: string } {
  return {
    subject: `${details.inviterName} invited you to ${details.householdName} on Steward`,
    text:
      `Hi ${details.displayName},\n\n` +
      inviteShareText({ inviterName: details.inviterName, householdName: details.householdName, link, expiresAt }) +
      '\n\nIf you were not expecting this, you can ignore this email.\n',
  };
}

/** POST /api/people/send-invite: a new link for an open invite, sent by email (B-3, R-5). */
export async function handleSendInvite(
  request: Request,
  deps: InviteDeps | null,
  sender: EmailSender | null,
  appEnv: AppEnv,
): Promise<Response> {
  const body = await readSmallJson(request, MAX_INVITE_BODY_BYTES);
  const inviteId = body.ok && typeof body.value === 'object' && body.value !== null ? (body.value as Record<string, unknown>).inviteId : null;
  if (!isUuid(inviteId)) return jsonResponse(400, { error: 'invalid_input' });
  // Checked before the link is renewed, so a link the parent already shared keeps working.
  if (deps === null || sender === null) return jsonResponse(503, { error: 'not_configured' });
  const accessToken = bearer(request);
  if (accessToken === null || accessToken === '') return jsonResponse(401, { error: 'not_signed_in' });

  let renewed: Awaited<ReturnType<InviteDeps['renew']>>;
  let details: InviteDetails | null;
  try {
    if ((await deps.getUser(accessToken)) === null) return jsonResponse(401, { error: 'not_signed_in' });
    renewed = await deps.renew(accessToken, inviteId);
    if (!renewed.ok) return renewed.error === 'not_allowed' ? jsonResponse(403, { error: 'not_allowed' }) : closed();
    details = await deps.lookup(await sha256Hex(renewed.token));
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }
  if (details === null) return closed();

  const email = inviteEmail(details, inviteLink(appEnv, renewed.token), renewed.expiresAt);
  let id: string | null;
  try {
    id = await sender.send({ to: details.email, ...email });
  } catch {
    id = null;
  }
  // "Sent" only when the provider gave a message id (R-5).
  if (id === null) return jsonResponse(502, { error: 'send_failed' });
  return jsonResponse(200, { sent: true, expiresAt: renewed.expiresAt });
}

const NO_SESSION = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

function firstRow(data: unknown): Record<string, unknown> | null {
  const row = Array.isArray(data) ? data[0] : data;
  return typeof row === 'object' && row !== null ? (row as Record<string, unknown>) : null;
}

const ACCEPT_REFUSALS: readonly string[] = ['invite_closed', 'not_allowed', 'unknown_user', 'already_in_household', 'limit_reached'];

/** The real deps over the local or hosted Supabase project. */
export function supabaseInviteDeps(settings: ServerSupabaseSettings): InviteDeps {
  const server = createClient(settings.url, settings.secretKey, NO_SESSION);
  const publicClient = createClient(settings.url, settings.publishableKey, NO_SESSION);
  return {
    async lookup(tokenHash) {
      const { data, error } = await server.rpc('invite_lookup', { p_token_hash: tokenHash });
      if (error) throw new Error('invite_lookup failed');
      const row = firstRow(data);
      if (row === null) return null;
      const role = row.role;
      if (typeof row.invite_id !== 'string' || typeof row.email !== 'string' || !isInviteRole(role)) {
        throw new Error('invite_lookup gave an odd row');
      }
      return {
        inviteId: row.invite_id,
        householdName: String(row.household_name ?? ''),
        inviterName: String(row.inviter_name ?? ''),
        displayName: String(row.display_name ?? ''),
        email: row.email,
        role,
        expiresAt: String(row.expires_at ?? ''),
      };
    },
    async getUser(accessToken) {
      const { data, error } = await publicClient.auth.getUser(accessToken);
      if (error) {
        if (error.status !== undefined && error.status >= 400 && error.status < 500) return null;
        throw new Error('getUser failed');
      }
      return data.user ? { id: data.user.id, email: data.user.email ?? null } : null;
    },
    async createLogin(email, password) {
      const { data, error } = await server.auth.admin.createUser({ email, password, email_confirm: true });
      if (error || !data.user) return { ok: false, code: error?.code };
      return { ok: true, userId: data.user.id };
    },
    async twoStepOk(accessToken) {
      const asCaller = createClient(settings.url, settings.publishableKey, {
        ...NO_SESSION,
        global: { headers: { Authorization: `Bearer ${accessToken}` } },
      });
      const { data, error } = await asCaller.rpc('my_two_step_ok');
      if (error || typeof data !== 'boolean') throw new Error('my_two_step_ok failed');
      return data;
    },
    async accept(tokenHash, authUserId) {
      const { data, error } = await server.rpc('accept_invite', { p_token_hash: tokenHash, p_auth_user_id: authUserId });
      if (error) {
        if (error.message !== undefined && ACCEPT_REFUSALS.includes(error.message)) {
          return { ok: false, error: error.message as AcceptRefusal, hint: error.hint ?? null };
        }
        throw new Error('accept_invite failed');
      }
      if (typeof data !== 'string') throw new Error('accept_invite gave no person');
      return { ok: true, personId: data };
    },
    async deleteLogin(userId) {
      const { error } = await server.auth.admin.deleteUser(userId);
      if (error) throw new Error('deleteUser failed');
    },
    async renew(accessToken, inviteId) {
      const asCaller = createClient(settings.url, settings.publishableKey, {
        ...NO_SESSION,
        global: { headers: { Authorization: `Bearer ${accessToken}` } },
      });
      const { data, error } = await asCaller.rpc('renew_invite_token', { p_invite_id: inviteId });
      if (error) {
        if (error.message === 'not_allowed') return { ok: false, error: 'not_allowed' };
        if (error.message === 'invite_closed') return { ok: false, error: 'invite_closed' };
        throw new Error('renew_invite_token failed');
      }
      const row = firstRow(data);
      if (row === null || !isInviteToken(row.token) || typeof row.expires_at !== 'string') throw new Error('renew gave no token');
      return { ok: true, token: row.token, expiresAt: row.expires_at };
    },
    log(line) {
      console.error(line);
    },
  };
}

const FROM = /^[^\r\n<>]{0,80}<?[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>?$/;

/**
 * The Resend sender, when RESEND_API_KEY and INVITE_FROM are set on the server (B-3). Both are set
 * by the owner; the key is never sent to a browser or logged.
 */
export function resendSender(fetchImpl: typeof fetch = fetch): EmailSender | null {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.INVITE_FROM;
  if (!key || !from || !FROM.test(from)) return null;
  return {
    async send(message) {
      const response = await fetchImpl('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from, to: [message.to], subject: message.subject, text: message.text }),
      });
      if (!response.ok) return null;
      const body: unknown = await response.json().catch(() => null);
      const id = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).id : null;
      return typeof id === 'string' && id.length > 0 ? id : null;
    },
  };
}

