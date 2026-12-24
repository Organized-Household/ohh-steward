// STEW-193 (DIP-STEW-193): someone who already has an OHh login (for example from OHh Keeper) starts a
// Steward household by signing in, instead of signing up again. The route trusts only the user id in the
// access token, refuses a login whose email isn't confirmed or that any Steward person already uses, and
// is rate limited by address and by user id. Created households go on to Stripe Checkout as sign-up does.
import { ageAttestationFor } from '@ohh/shared';
import { jsonResponse, readSmallJson } from './kid-sign-in';
import { callerAddress, MAX_REGISTER_BODY_BYTES, RegisterLimiter, type HouseholdOutcome, type PaymentStart, type StartPayment } from './register';
import { checkExistingRegisterForm, type ExistingFields, type RegisterInput } from './register-form';

export { checkExistingRegisterForm, type ExistingFields };
import { createClient } from './supabase-client';
import type { ServerSupabaseSettings } from './server-env';

export interface ExistingLogin {
  id: string;
  email: string;
  emailConfirmed: boolean;
}

export interface RegisterExistingDeps {
  /** The login behind an access token; null when Auth doesn't accept it. Throws when Auth can't be reached. */
  getLogin(accessToken: string): Promise<ExistingLogin | null>;
  /** Whether any Steward person row, in any status, uses this login (kid and owner-made logins included). May throw. */
  signInHasPerson(authUserId: string): Promise<boolean>;
  createHousehold(authUserId: string, input: RegisterInput, ageWordingVersion: string): Promise<HouseholdOutcome>;
}

const BEARER = /^Bearer ([A-Za-z0-9._~+/-]{1,4096}=*)$/;
const sharedByAddress = new RegisterLimiter();
const sharedByUser = new RegisterLimiter();

export async function handleRegisterExisting(
  request: Request,
  deps: RegisterExistingDeps | null,
  options: { byAddress?: RegisterLimiter; byUser?: RegisterLimiter; now?: () => number; checkout?: StartPayment | null } = {},
): Promise<Response> {
  const now = (options.now ?? Date.now)();
  if (!(options.byAddress ?? sharedByAddress).allow(callerAddress(request), now)) {
    return jsonResponse(429, { error: 'too_many_tries' });
  }
  const token = BEARER.exec(request.headers.get('authorization') ?? '')?.[1];
  if (token === undefined) return jsonResponse(401, { error: 'not_signed_in' });

  const body = await readSmallJson(request, MAX_REGISTER_BODY_BYTES);
  const check = checkExistingRegisterForm(body.ok ? body.value : null);
  if (!check.ok) return jsonResponse(400, { error: 'invalid_input', fields: check.errors });
  if (deps === null) return jsonResponse(503, { error: 'not_configured' });

  let login: ExistingLogin | null;
  try {
    login = await deps.getLogin(token);
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }
  if (login === null) return jsonResponse(401, { error: 'not_signed_in' });
  if (!(options.byUser ?? sharedByUser).allow(login.id, now)) return jsonResponse(429, { error: 'too_many_tries' });
  // Condition 1: only a confirmed email may start a household.
  if (!login.emailConfirmed) return jsonResponse(403, { error: 'email_not_confirmed' });

  // Condition 2: a login any Steward person uses (a household's, a kid's, an owner-made member's) never
  // starts a new household.
  let hasPerson: boolean;
  try {
    hasPerson = await deps.signInHasPerson(login.id);
  } catch {
    return jsonResponse(503, { error: 'unavailable' });
  }
  if (hasPerson) return jsonResponse(409, { error: 'already_registered' });

  const input: RegisterInput = { ...check.value, email: login.email, password: '' };
  let outcome: HouseholdOutcome;
  try {
    outcome = await deps.createHousehold(login.id, input, ageAttestationFor(input.plan).version);
  } catch {
    outcome = 'failed';
  }
  if (outcome === 'already_registered') return jsonResponse(409, { error: 'already_registered' });
  if (outcome !== 'created') return jsonResponse(503, { error: 'unavailable' });

  if (options.checkout) {
    let payment: PaymentStart;
    try {
      payment = await options.checkout(login.id, login.email);
    } catch {
      payment = { ok: false };
    }
    if (payment.ok) return jsonResponse(200, { status: 'pay', url: payment.url, sessionId: payment.sessionId });
    return jsonResponse(200, { status: 'created', payment: 'not_started' });
  }
  return jsonResponse(200, { status: 'created' });
}

const NO_SESSION = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

/** The real deps: the token with the publishable key; the person check with the secret key. */
export function supabaseRegisterExistingDeps(
  settings: ServerSupabaseSettings,
  createHousehold: RegisterExistingDeps['createHousehold'],
): RegisterExistingDeps {
  const server = createClient(settings.url, settings.secretKey, NO_SESSION);
  const publicClient = createClient(settings.url, settings.publishableKey, NO_SESSION);
  return {
    async getLogin(accessToken) {
      const { data, error } = await publicClient.auth.getUser(accessToken);
      if (error) {
        if (error.status !== undefined && error.status >= 400 && error.status < 500) return null;
        throw new Error('getUser failed');
      }
      const user = data.user;
      if (!user || !user.email) return null;
      return { id: user.id, email: user.email, emailConfirmed: Boolean(user.email_confirmed_at) };
    },
    async signInHasPerson(authUserId) {
      const { data, error } = await server.rpc('sign_in_has_person', { p_auth_user_id: authUserId });
      if (error || typeof data !== 'boolean') throw new Error('sign-in check failed');
      return data;
    },
    createHousehold,
  };
}
