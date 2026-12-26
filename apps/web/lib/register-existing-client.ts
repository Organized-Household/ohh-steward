// STEW-193 (DIP-STEW-193 D-1): the browser side of "Sign in to start Steward". It signs in with the
// person's existing OHh login (asking for their two-step code when the login has one), then sends the
// short sign-up form with the access token. Nothing is stored in the browser.
import { AUTH_MESSAGES } from '@ohh/shared';
import { payAnswer, REGISTER_MESSAGES, type ExistingFields, type RegisterField } from './register-form';

export const EXISTING_TEXT = {
  link: 'Already have an OHh login from another OHh app?',
  linkAction: 'Sign in to start Steward',
  title: 'Start Steward with your OHh login',
  lead: 'Sign in with the email and password you already use, then choose your plan.',
  aboutStep: '2. Your OHh login',
  code: 'Two-step code',
  codeHint: 'The 6-digit code from your authenticator app.',
  continue: 'Continue',
  wrongLogin: "That email and password don't match an OHh login.",
  wrongCode: "That code didn't work. Check your authenticator app and try again.",
  notConfirmed: 'Confirm your email first: open the confirmation link we sent when you made this login, then try again.',
  alreadyHas: 'This login already has a Steward household. Sign in on the Steward app with it.',
  signInAgain: 'Your sign-in ran out. Sign in again.',
  // STEW-194 (DIP-STEW-194 D-1, D-2): step 1 is a plain sign-in screen, step 2 the plan.
  signInTitle: 'Sign in with your OHh login',
  signInLead: 'Use the email and password from your other OHh app, like OHh Keeper.',
  signIn: 'Sign in',
  signingIn: 'Signing in…',
  newToOhh: 'New to OHh?',
  signUpInstead: 'Sign up instead',
  planLead: 'Choose your plan to start Steward with this login.',
  signedInAs: (email: string) => `Signed in as ${email}`,
  notYou: 'Not you? Sign in again',
  doneTitle: 'Your household is ready',
  doneLead: 'Get the app on your phone and sign in with this same email and password.',
} as const;

type AuthError = { code?: string; message?: string; status?: number } | null;

export interface ExistingAuth {
  signInWithPassword(input: { email: string; password: string }): PromiseLike<{
    data: { session: { access_token: string } | null } | null;
    error: AuthError;
  }>;
  getSession(): PromiseLike<{ data: { session: { access_token: string } | null } }>;
  mfa: {
    getAuthenticatorAssuranceLevel(): PromiseLike<{ data: { currentLevel: string | null; nextLevel: string | null } | null; error: AuthError }>;
    listFactors(): PromiseLike<{ data: { totp: { id: string; status: string }[] } | null; error: AuthError }>;
    challengeAndVerify(input: { factorId: string; code: string }): PromiseLike<{ data: unknown; error: AuthError }>;
  };
}

export type SignInStep = { kind: 'token'; token: string } | { kind: 'code' } | { kind: 'message'; message: string };

async function tokenOrCode(auth: ExistingAuth, token: string): Promise<SignInStep> {
  const level = await auth.mfa.getAuthenticatorAssuranceLevel();
  if (!level.error && level.data && level.data.nextLevel === 'aal2' && level.data.currentLevel !== 'aal2') return { kind: 'code' };
  return { kind: 'token', token };
}

/** Signs in with the existing login: the access token, a request for the two-step code, or a message. */
export async function signInExisting(email: string, password: string, auth: ExistingAuth): Promise<SignInStep> {
  try {
    const { data, error } = await auth.signInWithPassword({ email: email.trim(), password });
    if (error) {
      if (error.status === 429 || error.code === 'over_request_rate_limit') return { kind: 'message', message: AUTH_MESSAGES.tooManyTries };
      if (error.code === 'email_not_confirmed') return { kind: 'message', message: EXISTING_TEXT.notConfirmed };
      return { kind: 'message', message: EXISTING_TEXT.wrongLogin };
    }
    const token = data?.session?.access_token;
    if (!token) return { kind: 'message', message: REGISTER_MESSAGES.offline };
    return await tokenOrCode(auth, token);
  } catch {
    return { kind: 'message', message: REGISTER_MESSAGES.offline };
  }
}

/** Checks the two-step code and answers the stronger token. */
export async function verifyExistingCode(code: string, auth: ExistingAuth): Promise<SignInStep> {
  try {
    const factors = await auth.mfa.listFactors();
    const factor = factors.data?.totp.find((f) => f.status === 'verified');
    if (factors.error || !factor) return { kind: 'message', message: EXISTING_TEXT.wrongCode };
    const verified = await auth.mfa.challengeAndVerify({ factorId: factor.id, code: code.trim() });
    if (verified.error) return { kind: 'message', message: EXISTING_TEXT.wrongCode };
    const { data } = await auth.getSession();
    const token = data.session?.access_token;
    return token ? { kind: 'token', token } : { kind: 'message', message: EXISTING_TEXT.signInAgain };
  } catch {
    return { kind: 'message', message: REGISTER_MESSAGES.offline };
  }
}

export type ExistingOutcome =
  | { kind: 'pay'; url: string; sessionId: string }
  | { kind: 'created'; paymentNotStarted?: true }
  | { kind: 'fields'; errors: Partial<Record<RegisterField, string>> }
  | { kind: 'message'; message: string }
  /** STEW-194 D-3: the sign-in ran out; the page goes back to step 1 with the message. */
  | { kind: 'signed_out'; message: string };

const OWN_MESSAGES: ReadonlySet<string> = new Set(Object.values(REGISTER_MESSAGES));

/** Sends the short form with the token and turns the answer into what the page shows. */
export async function sendExisting(
  fields: ExistingFields,
  token: string,
  fetchImpl: (url: string, init: RequestInit) => Promise<Response>,
): Promise<ExistingOutcome> {
  let response: Response;
  let body: Record<string, unknown> = {};
  try {
    response = await fetchImpl('/api/register/existing', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(fields),
    });
    const parsed: unknown = await response.json().catch(() => ({}));
    if (typeof parsed === 'object' && parsed !== null) body = parsed as Record<string, unknown>;
  } catch {
    return { kind: 'message', message: REGISTER_MESSAGES.offline };
  }
  // Only a Stripe-hosted page is followed (same rule as sign-up).
  const pay = payAnswer(response.status, body);
  if (pay) return pay;
  if (response.status === 200 && body.status === 'created') {
    return body.payment === 'not_started' ? { kind: 'created', paymentNotStarted: true } : { kind: 'created' };
  }
  if (response.status === 400 && typeof body.fields === 'object' && body.fields !== null) {
    // Only the page's own messages are shown, never text from elsewhere.
    const errors: Partial<Record<RegisterField, string>> = {};
    for (const [field, message] of Object.entries(body.fields as Record<string, unknown>)) {
      if (typeof message === 'string' && OWN_MESSAGES.has(message)) errors[field as RegisterField] = message;
    }
    return { kind: 'fields', errors };
  }
  if (response.status === 409) return { kind: 'message', message: EXISTING_TEXT.alreadyHas };
  if (response.status === 403 && body.error === 'email_not_confirmed') return { kind: 'message', message: EXISTING_TEXT.notConfirmed };
  if (response.status === 401) return { kind: 'signed_out', message: EXISTING_TEXT.signInAgain };
  if (response.status === 429) return { kind: 'message', message: REGISTER_MESSAGES.tooManyTries };
  if (response.status === 503 && body.error === 'not_configured') return { kind: 'message', message: REGISTER_MESSAGES.notConfigured };
  return { kind: 'message', message: REGISTER_MESSAGES.failed };
}
