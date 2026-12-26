import { createClient } from './supabase-client';
import { ageAttestationFor } from '@ohh/shared';
import { jsonResponse, readSmallJson } from './kid-sign-in';
import { checkRegisterForm, type RegisterInput } from './register-form';
import type { ServerSupabaseSettings } from './server-env';

// POST /api/register (DIP-S4.2 B-3 (a), R-1, R-2, R-5; DIP-S4.6 D-2: no 18+ tick, no Auth call). Every answer is one of the fixed codes
// below; no Auth or database text reaches the response, and nothing is logged.
//
//   200 { status: 'check_email' }   a new email, an email that already has an account, or a
//                                   sign-in that already has a household: the same answer (R-1).
//                                   STEW-186: in the "already" cases, options.onExistingAccount is
//                                   told the email (the route schedules the reset email after the
//                                   answer, so the timing is the same).
//   400 { error: 'invalid_input', fields } | { error: 'weak_password' }
//   429 { error: 'too_many_tries' }
//   503 { error: 'not_configured' | 'unavailable' }

export const MAX_REGISTER_BODY_BYTES = 4096;

export interface NewAuthUser {
  id: string;
  /** Auth's created_at for the user, as given. */
  createdAt: string | null;
  /** Identities on the user. Auth returns none when the email already has an account (R-1). */
  identityCount: number;
}

export type SignUpOutcome = { ok: true; user: NewAuthUser | null } | { ok: false; status?: number; code?: string };

export type HouseholdOutcome = 'created' | 'already_registered' | 'failed';

export interface RegisterDeps {
  /** Auth sign-up on a fresh client with the publishable key. Sends the confirmation email. */
  /** STEW-196: emailRedirectTo is the sign-up site's /email-confirmed page (Supabase follows it only if allow-listed). */
  signUp(input: RegisterInput, emailRedirectTo: string): Promise<SignUpOutcome>;
  /**
   * register_household with the secret key, for the user id that signUp returned. The 18+ wording
   * version is the server's own, picked from the plan (ageAttestationFor), never one from the request
   * (DIP-S4.6 D-2; DIP-STEW-142 D-3).
   */
  createHousehold(userId: string, input: RegisterInput, ageWordingVersion: string): Promise<HouseholdOutcome>;
  /** Removes an Auth user this request made, after the household could not be made. */
  deleteUser(userId: string): Promise<void>;
}

// A simple per-address limit, kept in this server's memory (R-5). Each server instance counts on
// its own, so this slows a script down; a limit shared by all instances is noted for later.
/** STEW-87: starts Checkout for the household the new user owns. */
export type PaymentStart = { ok: true; url: string; sessionId: string } | { ok: false };
export type StartPayment = (authUserId: string, email: string) => Promise<PaymentStart>;

export const REGISTER_LIMIT = { tries: 5, windowMs: 10 * 60 * 1000, maxAddresses: 10_000 } as const;

export class RegisterLimiter {
  private readonly tries = new Map<string, number[]>();

  constructor(private readonly limit: { tries: number; windowMs: number; maxAddresses: number } = REGISTER_LIMIT) {}

  /** Counts a try from this address; false when it is over the limit. */
  allow(address: string, now: number): boolean {
    const recent = (this.tries.get(address) ?? []).filter((time) => now - time < this.limit.windowMs);
    if (recent.length >= this.limit.tries) {
      this.tries.set(address, recent);
      return false;
    }
    recent.push(now);
    this.tries.delete(address);
    if (this.tries.size >= this.limit.maxAddresses) {
      const oldest = this.tries.keys().next();
      if (!oldest.done) this.tries.delete(oldest.value);
    }
    this.tries.set(address, recent);
    return true;
  }
}

const sharedLimiter = new RegisterLimiter();

/** The caller's address as the host gives it (Vercel sets these headers itself). */
export function callerAddress(request: Request): string {
  const real = request.headers.get('x-real-ip')?.trim();
  if (real) return real;
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || 'unknown';
}

const CHECK_EMAIL = { status: 'check_email' } as const;

/** STEW-186: the same answer as a new sign-up; the email is passed on for the already-registered mail. */
function existingAccount(email: string, notify: ((email: string) => void) | undefined): Response {
  try {
    notify?.(email);
  } catch {
    // The answer never depends on the mail.
  }
  return jsonResponse(200, CHECK_EMAIL);
}
// A user made more than this long before the request began was not made by it.
const CREATED_HERE_MS = 30_000;

function rateLimited(outcome: { status?: number; code?: string }): boolean {
  return (
    outcome.status === 429 || outcome.code === 'over_request_rate_limit' || outcome.code === 'over_email_send_rate_limit'
  );
}

function alreadyHasAccount(outcome: { code?: string }): boolean {
  return outcome.code === 'user_already_exists' || outcome.code === 'email_exists';
}

/** STEW-196 (DIP-STEW-196 D-1): where the confirm link opens, on the site the person signed up on. */
export const EMAIL_CONFIRMED_PATH = '/email-confirmed';
export function emailConfirmedUrl(origin: string): string {
  return `${origin}${EMAIL_CONFIRMED_PATH}`;
}

export async function handleRegister(
  request: Request,
  deps: RegisterDeps | null,
  options: {
    limiter?: RegisterLimiter;
    now?: () => number;
    checkout?: StartPayment | null;
    onExistingAccount?: (email: string) => void;
  } = {},
): Promise<Response> {
  const limiter = options.limiter ?? sharedLimiter;
  const now = options.now ?? Date.now;
  const startedAt = now();

  if (!limiter.allow(callerAddress(request), startedAt)) return jsonResponse(429, { error: 'too_many_tries' });

  const body = await readSmallJson(request, MAX_REGISTER_BODY_BYTES);
  const check = checkRegisterForm(body.ok ? body.value : null);
  if (!check.ok) return jsonResponse(400, { error: 'invalid_input', fields: check.errors });
  if (deps === null) return jsonResponse(503, { error: 'not_configured' });
  const input = check.value;

  let signUp: SignUpOutcome;
  try {
    signUp = await deps.signUp(input, emailConfirmedUrl(new URL(request.url).origin));
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }
  if (!signUp.ok) {
    if (alreadyHasAccount(signUp)) return existingAccount(input.email, options.onExistingAccount);
    if (signUp.code === 'weak_password') return jsonResponse(400, { error: 'weak_password' });
    if (rateLimited(signUp)) return jsonResponse(429, { error: 'too_many_tries' });
    return jsonResponse(503, { error: 'unavailable' });
  }

  // No identities: the email already has an account. Same answer, no household, nothing deleted (R-1).
  const user = signUp.user;
  if (user === null || user.identityCount === 0) return existingAccount(input.email, options.onExistingAccount);

  let outcome: HouseholdOutcome;
  try {
    outcome = await deps.createHousehold(user.id, input, ageAttestationFor(input.plan).version);
  } catch {
    outcome = 'failed';
  }
  if (outcome === 'created' && options.checkout) {
    // STEW-87 D-4: payments are on (only the stories/stripe preview while the free test is on
    // elsewhere). A household made by this request goes straight to Stripe's payment page.
    let payment: PaymentStart;
    try {
      payment = await options.checkout(user.id, input.email);
    } catch {
      payment = { ok: false };
    }
    if (payment.ok) return jsonResponse(200, { status: 'pay', url: payment.url, sessionId: payment.sessionId });
    return jsonResponse(200, { ...CHECK_EMAIL, payment: 'not_started' });
  }
  if (outcome === 'already_registered') return existingAccount(input.email, options.onExistingAccount);
  if (outcome === 'created') return jsonResponse(200, CHECK_EMAIL);

  // Remove the sign-in only when this request made it (R-2), so the person can try again.
  const created = user.createdAt === null ? Number.NaN : Date.parse(user.createdAt);
  if (Number.isFinite(created) && created >= startedAt - CREATED_HERE_MS) {
    try {
      await deps.deleteUser(user.id);
    } catch {
      // Left behind: a later try with this email finds no household and makes one.
    }
  }
  return jsonResponse(503, { error: 'unavailable' });
}

const NO_SESSION = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

/** The real deps: Auth sign-up with the publishable key; the database and user removal with the secret key. */
export function supabaseRegisterDeps(settings: ServerSupabaseSettings): RegisterDeps {
  const server = createClient(settings.url, settings.secretKey, NO_SESSION);
  return {
    async signUp(input, emailRedirectTo) {
      const client = createClient(settings.url, settings.publishableKey, NO_SESSION);
      const { data, error } = await client.auth.signUp({
        email: input.email,
        password: input.password,
        options: { data: { first_name: input.firstName, last_name: input.lastName }, emailRedirectTo },
      });
      if (error) return { ok: false, status: error.status, code: error.code };
      const user = data.user;
      if (!user) return { ok: true, user: null };
      return {
        ok: true,
        user: { id: user.id, createdAt: user.created_at ?? null, identityCount: user.identities?.length ?? 0 },
      };
    },
    async createHousehold(userId, input, ageWordingVersion) {
      const { error } = await server.rpc('register_household', {
        p_auth_user_id: userId,
        p_first_name: input.firstName,
        p_last_name: input.lastName,
        p_plan: input.plan,
        p_billing_period: input.period,
        p_time_zone: input.timeZone,
        p_age_wording_version: ageWordingVersion,
        p_currency: input.currency,
      });
      if (!error) return 'created';
      return error.message === 'already_registered' ? 'already_registered' : 'failed';
    },
    async deleteUser(userId) {
      const { error } = await server.auth.admin.deleteUser(userId);
      if (error) throw new Error('deleteUser failed');
    },
  };
}
