// What the invite page does with the link, apart from React so it can be tested (DIP-S5.1 D-2, R-3, R-6).
import {
  ACCEPT_INVITE_PATH,
  AUTH_MESSAGES,
  INVITE_MESSAGES,
  LOOKUP_INVITE_PATH,
  checkNewPassword,
  isInviteRole,
  isInviteToken,
  normalizeEmail,
  needsTwoStepCode,
  signInMessage,
  verifyTwoStepCode,
  withEmail,
  type AuthErrorLike,
  type InviteRole,
  type TwoStepCodeClient,
  TWO_STEP_CODE_TEXT,
} from '@ohh/shared';

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface InviteView {
  householdName: string;
  inviterName: string;
  displayName: string;
  email: string;
  role: InviteRole;
  expiresAt: string;
}

/** The token from the address's #, or null. The page clears the address bar before using it. */
export function tokenFromHash(hash: string): string | null {
  const token = hash.startsWith('#') ? hash.slice(1) : hash;
  return isInviteToken(token) ? token : null;
}

async function postJson(
  fetchImpl: FetchLike,
  path: string,
  body: Record<string, unknown>,
  accessToken?: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;
  const response = await fetchImpl(path, { method: 'POST', headers, body: JSON.stringify(body) });
  const parsed: unknown = await response.json().catch(() => ({}));
  return { status: response.status, body: typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {} };
}

// DIP-STEW-139 D-7: a network failure is its own answer, so the page can offer Try again with the token
// it still holds in memory. Closed and expired invites keep their own message.
export type LookupResult = { kind: 'ready'; invite: InviteView } | { kind: 'stopped'; message: string } | { kind: 'offline' };

export async function lookupInvite(token: string | null, fetchImpl: FetchLike): Promise<LookupResult> {
  if (token === null) return { kind: 'stopped', message: INVITE_MESSAGES.inviteClosed };
  try {
    const { status, body } = await postJson(fetchImpl, LOOKUP_INVITE_PATH, { token });
    if (status === 200 && typeof body.email === 'string' && isInviteRole(body.role)) {
      return {
        kind: 'ready',
        invite: {
          householdName: String(body.householdName ?? ''),
          inviterName: String(body.inviterName ?? ''),
          displayName: String(body.displayName ?? ''),
          email: body.email,
          role: body.role,
          expiresAt: String(body.expiresAt ?? ''),
        },
      };
    }
    if (status === 410 || status === 400) return { kind: 'stopped', message: INVITE_MESSAGES.inviteClosed };
    if (status === 429) return { kind: 'stopped', message: AUTH_MESSAGES.tooManyTries };
  } catch {
    // fetch threw: the request never reached the server (DIP-STEW-139 D-7).
    return { kind: 'offline' };
  }
  return { kind: 'stopped', message: INVITE_MESSAGES.failed };
}

export type AcceptResult =
  | { kind: 'joined'; email: string }
  | { kind: 'code' }
  | { kind: 'ended'; message: string }
  | { kind: 'retry'; message: string };

/** The accept route's answer as what the page shows. Only the page's own messages are shown. */
function acceptAnswer(status: number, body: Record<string, unknown>, email: string): AcceptResult {
  if (status === 200) return { kind: 'joined', email };
  switch (body.error) {
    case 'email_exists':
      return { kind: 'retry', message: INVITE_MESSAGES.emailExists };
    case 'already_in_household':
      return { kind: 'ended', message: INVITE_MESSAGES.alreadyInHousehold };
    case 'wrong_account':
      return { kind: 'retry', message: withEmail(INVITE_MESSAGES.wrongAccount, email) };
    case 'weak_password':
      return { kind: 'retry', message: AUTH_MESSAGES.passwordWeak };
    case 'password_too_long':
      return { kind: 'retry', message: AUTH_MESSAGES.passwordTooLong };
    case 'limit_reached':
      return {
        kind: 'ended',
        message: body.hint === 'This plan is for one person' ? INVITE_MESSAGES.limitIndividual : INVITE_MESSAGES.limitFamily,
      };
    case 'invite_closed':
      return { kind: 'ended', message: INVITE_MESSAGES.inviteClosed };
    case 'too_many_tries':
      return { kind: 'retry', message: AUTH_MESSAGES.tooManyTries };
    case 'two_step_needed':
      return { kind: 'retry', message: TWO_STEP_CODE_TEXT.prompt };
    default:
      return { kind: 'retry', message: INVITE_MESSAGES.failed };
  }
}

/** "Set a password": a new sign-in for the invited email. */
export async function acceptWithNewPassword(
  token: string,
  email: string,
  password: string,
  repeat: string,
  fetchImpl: FetchLike,
): Promise<AcceptResult> {
  const problem = checkNewPassword(password, repeat);
  if (problem) return { kind: 'retry', message: problem };
  try {
    const { status, body } = await postJson(fetchImpl, ACCEPT_INVITE_PATH, { token, password });
    return acceptAnswer(status, body, email);
  } catch {
    return { kind: 'retry', message: INVITE_MESSAGES.failed };
  }
}

export interface SignInAuth {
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

async function signOutQuietly(auth: SignInAuth): Promise<void> {
  await Promise.resolve(auth.signOut({ scope: 'local' })).catch(() => undefined);
}

async function postAccept(token: string, accessToken: string, address: string, fetchImpl: FetchLike): Promise<AcceptResult> {
  try {
    const { status, body } = await postJson(fetchImpl, ACCEPT_INVITE_PATH, { token }, accessToken);
    return acceptAnswer(status, body, address);
  } catch {
    return { kind: 'retry', message: INVITE_MESSAGES.failed };
  }
}

/**
 * "I already have a Steward account": sign in with their own password on a client that keeps
 * nothing, then accept with that sign-in. Their account is not changed (R-3). When the account
 * has two-step sign-in on, the sign-in is kept in memory and the page asks for the code first
 * (DIP-S3.6 D-6); every other answer signs that client out.
 */
export async function acceptWithExistingAccount(
  token: string,
  email: string,
  password: string,
  auth: SignInAuth,
  fetchImpl: FetchLike,
): Promise<AcceptResult> {
  if (password === '') return { kind: 'retry', message: AUTH_MESSAGES.passwordMissing };
  const address = normalizeEmail(email);
  if (address === null) return { kind: 'retry', message: INVITE_MESSAGES.failed };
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
      return { kind: 'retry', message: INVITE_MESSAGES.failed };
    }
    if (needsTwoStepCode(data)) return { kind: 'code' };
  } catch {
    await signOutQuietly(auth);
    return { kind: 'retry', message: INVITE_MESSAGES.failed };
  }
  try {
    return await postAccept(token, accessToken, address, fetchImpl);
  } finally {
    await signOutQuietly(auth);
  }
}

/**
 * The code step after acceptWithExistingAccount answered "code": checks the code against the
 * person's authenticators, then accepts with the access token that the check returned, which
 * carries the passed code (build note 4). A wrong code keeps the sign-in so they can try again;
 * anything else signs the client out.
 */
export async function acceptWithCode(
  token: string,
  email: string,
  typedCode: string,
  auth: SignInAuth,
  fetchImpl: FetchLike,
): Promise<AcceptResult> {
  const address = normalizeEmail(email);
  if (address === null) {
    await signOutQuietly(auth);
    return { kind: 'ended', message: INVITE_MESSAGES.failed };
  }
  const verified = await verifyTwoStepCode(auth.mfa, typedCode);
  if (!verified.ok) return { kind: 'retry', message: verified.message };
  try {
    return await postAccept(token, verified.accessToken, address, fetchImpl);
  } finally {
    await signOutQuietly(auth);
  }
}

/** "Back" from the code step: drops the half-finished sign-in. */
export async function leaveCodeStep(auth: SignInAuth): Promise<void> {
  await signOutQuietly(auth);
}
