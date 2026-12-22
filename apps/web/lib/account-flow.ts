// STEW-89 (S4.5, DIP-STEW-89 D-2): the /account page's steps, kept here so they can be tested
// without a browser. Sign in on a client that keeps nothing; ask for the two-step code when the
// account has it; ask the server for Stripe's page; then sign that client out. The page only
// follows an https://billing.stripe.com/ address.
import {
  AUTH_MESSAGES,
  needsTwoStepCode,
  normalizeEmail,
  signInMessage,
  verifyTwoStepCode,
  type AuthErrorLike,
  type TwoStepCodeClient,
} from '@ohh/shared';

export const BILLING_PORTAL_PATH = '/api/billing/portal';

export const ACCOUNT_TEXT = {
  title: 'Manage your subscription',
  lead: 'Sign in with the account owner’s email and password.',
  email: 'Email',
  password: 'Password',
  signIn: 'Sign in',
  signingIn: 'Signing in…',
  manage: 'Manage payment or cancel',
  manageLead: 'Stripe’s page opens, where you can update your card or cancel. Steward never sees your card.',
  notOwner: 'Only the account owner can manage the subscription.',
  noSubscription: 'Your payment isn’t finished, so there’s nothing to manage yet.',
  failed: 'We couldn’t open the subscription page. Check your connection and try again.',
  signOut: 'Sign out',
  back: 'Back',
} as const;

export type PortalAnswer =
  | { kind: 'owner'; url: string }
  | { kind: 'not_owner' }
  | { kind: 'no_subscription' }
  | { kind: 'retry'; message: string };

export type AccountResult = PortalAnswer | { kind: 'code' };

export type FetchLike = (
  input: string,
  init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<{ status: number; json(): Promise<unknown> }>;

export interface AccountAuth {
  signInWithPassword(credentials: { email: string; password: string }): Promise<{
    data: { session: { access_token: string } | null };
    error: AuthErrorLike | null;
  }>;
  signOut(options: { scope: 'local' }): Promise<unknown>;
  mfa: TwoStepCodeClient & {
    getAuthenticatorAssuranceLevel(): Promise<{
      data: { currentLevel: string | null; nextLevel: string | null } | null;
      error: unknown;
    }>;
  };
}

const PORTAL_URL = /^https:\/\/billing\.stripe\.com\/[A-Za-z0-9/_\-?=&.%]+$/;

/** Only Stripe's portal address is followed. */
export function portalUrlFrom(value: unknown): string | null {
  return typeof value === 'string' && PORTAL_URL.test(value) ? value : null;
}

async function signOutQuietly(auth: AccountAuth): Promise<void> {
  await Promise.resolve(auth.signOut({ scope: 'local' })).catch(() => undefined);
}

/** Asks the server for Stripe's page with the access token. */
export async function askPortal(accessToken: string, fetchImpl: FetchLike): Promise<PortalAnswer> {
  try {
    const response = await fetchImpl(BILLING_PORTAL_PATH, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      body: '{}',
    });
    if (response.status === 403) return { kind: 'not_owner' };
    if (response.status === 409) return { kind: 'no_subscription' };
    if (response.status !== 200) return { kind: 'retry', message: ACCOUNT_TEXT.failed };
    const body = (await response.json()) as { url?: unknown } | null;
    const url = portalUrlFrom(body?.url);
    return url ? { kind: 'owner', url } : { kind: 'retry', message: ACCOUNT_TEXT.failed };
  } catch {
    return { kind: 'retry', message: ACCOUNT_TEXT.failed };
  }
}

/** Sign in, then either ask for the two-step code or ask for Stripe's page and sign out. */
export async function signInForAccount(
  email: string,
  password: string,
  auth: AccountAuth,
  fetchImpl: FetchLike,
): Promise<AccountResult> {
  const address = normalizeEmail(email);
  if (address === null) return { kind: 'retry', message: AUTH_MESSAGES.emailInvalid };
  if (password === '') return { kind: 'retry', message: AUTH_MESSAGES.passwordMissing };
  let accessToken: string;
  try {
    const { data, error } = await auth.signInWithPassword({ email: address, password });
    if (error || !data.session) return { kind: 'retry', message: signInMessage(error ?? {}) };
    accessToken = data.session.access_token;
  } catch {
    return { kind: 'retry', message: AUTH_MESSAGES.failed };
  }
  try {
    const { data, error } = await auth.mfa.getAuthenticatorAssuranceLevel();
    if (error || !data) {
      await signOutQuietly(auth);
      return { kind: 'retry', message: AUTH_MESSAGES.failed };
    }
    if (needsTwoStepCode(data)) return { kind: 'code' };
  } catch {
    await signOutQuietly(auth);
    return { kind: 'retry', message: AUTH_MESSAGES.failed };
  }
  try {
    return await askPortal(accessToken, fetchImpl);
  } finally {
    await signOutQuietly(auth);
  }
}

/** The code step: a wrong code keeps the sign-in for another try; anything else signs out. */
export async function accountWithCode(typedCode: string, auth: AccountAuth, fetchImpl: FetchLike): Promise<AccountResult> {
  const verified = await verifyTwoStepCode(auth.mfa, typedCode);
  if (!verified.ok) return { kind: 'retry', message: verified.message };
  try {
    return await askPortal(verified.accessToken, fetchImpl);
  } finally {
    await signOutQuietly(auth);
  }
}

/** "Back" from the code step drops the half-finished sign-in. */
export async function leaveAccountCode(auth: AccountAuth): Promise<void> {
  await signOutQuietly(auth);
}
