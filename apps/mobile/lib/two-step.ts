// Two-step sign-in on the phone (S3.6; DIP-S3.6 D-3, D-4, D-5). Every decision the screens make is
// here, so it can be tested without a phone. The database is the real gate: a sign-in that still
// owes its code gets no person and sees nothing (D-1); this file only decides what to show.
// Build note 3: the set-up key, the QR picture and the otpauth link are never logged, saved or put in
// a message from here; they live in the set-up page's state only and are dropped when it ends.
import { TWO_STEP_CODE_TEXT, TWO_STEP_ISSUER, MAX_AUTHENTICATORS, twoStepCode, twoStepCodeMessage, verifyTwoStepCode, type TwoStepCodeClient } from '@ohh/shared';
import type { RpcClient } from './idle-settings';
import type { FetchLike } from './kid-sign-in';
import type { MeResult } from './me';

export const TWO_STEP_SCREEN_PATH = '/two-step';
export const TWO_STEP_SETUP_PATH = '/two-step-setup';

export const TWO_STEP_TEXT = {
  section: 'Two-step sign-in',
  hint: 'After your password, Steward also asks for a 6-digit code from an authenticator app on your phone.',
  off: 'Two-step sign-in: Off',
  on: 'Two-step sign-in: On',
  turnOn: 'Turn on',
  addBackup: 'Add a backup authenticator',
  remove: 'Remove',
  turnOff: 'Turn off',
  turnOffConfirm: 'Turn off two-step sign-in? Your password alone will sign you in again.',
  turnOffYes: 'Turn off two-step sign-in',
  removeConfirm: (name: string) => `Remove ${name}? Its codes will stop working.`,
  removeYes: (name: string) => `Remove ${name}`,
  cancel: 'Cancel',
  working: 'Saving…',
  loadFailed: 'Couldn’t load your two-step sign-in. Check your connection and try again.',
  tryAgain: 'Try again',
  turnedOff: 'Two-step sign-in is off.',
  removed: (name: string) => `${name} is removed.`,
  changeFailed: 'Couldn’t change two-step sign-in. Check your connection and try again.',
  needsCodeFirst: 'Sign out and sign in again with your code, then try again.',
  // The set-up page (D-4).
  setupTitle: 'Set up two-step sign-in',
  backupTitle: 'Add a backup authenticator',
  step1: 'Add Steward to an authenticator app, such as Google Authenticator, Microsoft Authenticator or 1Password.',
  openApp: 'Open in authenticator app',
  openFailed: 'No authenticator app opened. Scan the code from another device, or type the setup key.',
  qrHint: 'On another device? Scan this code with its authenticator app.',
  keyLabel: 'Setup key (to type in by hand)',
  step2: 'Enter the 6-digit code it shows.',
  confirm: 'Confirm',
  starting: 'Getting ready…',
  startFailed: 'Couldn’t start set-up. Check your connection and try again.',
  full: 'You already have two authenticators. Remove one first.',
  doneTitle: 'Two-step sign-in is on',
  doneBackupTitle: 'Your backup authenticator is ready',
  doneBody: 'Next time you sign in, Steward asks for a code from your authenticator app.',
  backupOffer: 'If you lose this phone, a backup lets you sign in. Add one on another phone or in a second app.',
  addBackupNow: 'Add a backup now',
  skip: 'Skip',
  done: 'Done',
  // B-4 (a): nobody else can turn it off for the only parent.
  onlyParent: 'You’re the only parent, so nobody else in the family can turn this off for you. A backup authenticator keeps you from being locked out.',
  // D-5: a parent turns it off for someone else.
  personAction: 'Turn off two-step sign-in',
  personConfirm: (name: string) =>
    `Turn off two-step sign-in for ${name}? ${name} will be signed out everywhere and can sign in with their password alone. They can turn it on again in Preferences.`,
  personYes: (name: string) => `Turn off for ${name}`,
  personDone: (name: string) => `Two-step sign-in is off for ${name}. They’re signed out everywhere.`,
  personNotAllowed: 'You can’t do this for this person.',
  personNotFinished: 'It’s turned off, but the change wasn’t saved in full. Ask the Steward team to finish it.',
  personNothingToRemove: (name: string) => `Two-step sign-in is already off for ${name}.`,
  personNotConfigured: 'Turning off two-step sign-in is not set up yet.',
  personFailed: 'Couldn’t reach Steward. Check your connection and try again.',
} as const;

export { TWO_STEP_CODE_TEXT };

/** The adults who see the Settings section (B-1 (a)): parents and other adults, never children. */
export function canUseTwoStep(me: MeResult | null): boolean {
  return me !== null && me.status === 'ok' && me.me.role !== 'child';
}

// --- Whether a session still owes its code (D-3) ----------------------------------------------

function base64UrlDecode(text: string): string | null {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let bits = 0;
  let value = 0;
  let out = '';
  for (const letter of text.replace(/=+$/, '')) {
    const index = alphabet.indexOf(letter === '+' ? '-' : letter === '/' ? '_' : letter);
    if (index < 0) return null;
    value = (value << 6) | index;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((value >> bits) & 0xff);
    }
  }
  return out;
}

/** The access token's `aal` claim ("aal1" or "aal2"), or null when it can't be read. */
export function tokenLevel(accessToken: string): string | null {
  const payload = accessToken.split('.')[1];
  if (!payload) return null;
  const decoded = base64UrlDecode(payload);
  if (decoded === null) return null;
  try {
    const claims: unknown = JSON.parse(decoded);
    const aal = typeof claims === 'object' && claims !== null ? (claims as Record<string, unknown>).aal : null;
    return typeof aal === 'string' ? aal : null;
  } catch {
    return null;
  }
}

export interface SessionLike {
  access_token: string;
  user: { factors?: { status: string }[] | null };
}

/**
 * True when the person has a confirmed authenticator and this sign-in hasn't passed its code: the
 * same rule as Supabase's getAuthenticatorAssuranceLevel (current aal1, next aal2), read from the
 * session itself so the session code can use it without waiting on Supabase. A token with no
 * `aal` claim counts as aal1, as the database does.
 */
export function sessionNeedsCode(session: SessionLike): boolean {
  const hasFactor = (session.user.factors ?? []).some((factor) => factor.status === 'verified');
  if (!hasFactor) return false;
  return (tokenLevel(session.access_token) ?? 'aal1') !== 'aal2';
}

/** The database's own answer (my_two_step_ok, DIP-S3.6 D-1, D-6), or 'unknown' when it can't be read. */
export type ServerTwoStep = 'ok' | 'needs-code' | 'unknown';

/** How long the app waits for the database's answer before going on (DIP-S3.6-F1 D-2). */
export const SERVER_TWO_STEP_TIMEOUT_MS = 5000;

export async function serverTwoStep(client: RpcClient, timeoutMs: number = SERVER_TWO_STEP_TIMEOUT_MS): Promise<ServerTwoStep> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const late = new Promise<ServerTwoStep>((resolve) => {
    timer = setTimeout(() => resolve('unknown'), timeoutMs);
  });
  const asked = (async (): Promise<ServerTwoStep> => {
    try {
      const { data, error } = await client.rpc('my_two_step_ok');
      if (error || typeof data !== 'boolean') return 'unknown';
      return data ? 'ok' : 'needs-code';
    } catch {
      return 'unknown';
    }
  })();
  try {
    return await Promise.race([asked, late]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * DIP-S3.6-F1 D-3: an answer worked out for `answered` is used only while that same session is
 * still the current one, has passed the idle check, and the app isn't locked.
 */
export function answerStillCurrent<S extends { user: { id: string } }>(
  answered: S,
  current: S | null,
  verifiedUserId: string | null,
  status: string,
): boolean {
  return current === answered && verifiedUserId === answered.user.id && status !== 'locked';
}

/**
 * DIP-S3.6-F1 D-1, D-2: whether this sign-in shows the code screen. The session's own copy of the
 * account first (no network), then aal2 (no network), then the database itself, because the copy in
 * the sign-in response can miss a verified authenticator. When the database can't be asked, go on
 * as signed in: the database still refuses a session that owes its code.
 */
export async function resolveSessionKind(client: RpcClient | null, session: SessionLike): Promise<'needs-code' | 'signed-in'> {
  if (sessionNeedsCode(session)) return 'needs-code';
  if (tokenLevel(session.access_token) === 'aal2' || client === null) return 'signed-in';
  return (await serverTwoStep(client)) === 'needs-code' ? 'needs-code' : 'signed-in';
}

// --- The code screen (D-3) --------------------------------------------------------------------

export { verifyTwoStepCode };

// --- Settings: the person's own authenticators (D-4) -----------------------------------------

/** The part of supabase-js's `auth.mfa` that Settings and set-up use. */
export interface TwoStepMfa extends TwoStepCodeClient {
  listFactors(): Promise<{
    data: { all: { id: string; status: string; factor_type: string; friendly_name?: string | null }[]; totp: { id: string; status: string }[] } | null;
    error: unknown;
  }>;
  enroll(params: { factorType: 'totp'; friendlyName: string; issuer: string }): Promise<{
    data: { id: string; type: string; totp?: { qr_code: string; secret: string; uri: string } } | null;
    error: { status?: number; code?: string } | null;
  }>;
  unenroll(params: { factorId: string }): Promise<{ data: unknown; error: { status?: number; code?: string } | null }>;
}

export interface Authenticator {
  id: string;
  name: string;
}

export type AuthenticatorsResult = { status: 'ok'; authenticators: Authenticator[] } | { status: 'error' };

/** The person's confirmed authenticators, oldest name first ("Authenticator 1", then 2). */
export async function loadAuthenticators(mfa: TwoStepMfa): Promise<AuthenticatorsResult> {
  try {
    const { data, error } = await mfa.listFactors();
    if (error || !data) return { status: 'error' };
    const authenticators = data.all
      .filter((factor) => factor.factor_type === 'totp' && factor.status === 'verified')
      .map((factor) => ({ id: factor.id, name: factor.friendly_name?.trim() || 'Authenticator' }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { status: 'ok', authenticators };
  } catch {
    return { status: 'error' };
  }
}

/** "Authenticator 1" or "Authenticator 2": the first name not already used (friendly names are unique per sign-in). */
export function nextAuthenticatorName(used: readonly string[]): string {
  for (let number = 1; number <= MAX_AUTHENTICATORS + 1; number += 1) {
    const name = `Authenticator ${number}`;
    if (!used.includes(name)) return name;
  }
  return `Authenticator ${used.length + 1}`;
}

/** What the set-up page shows while it waits for the first code. Kept in the page's state only. */
export interface PendingSetup {
  factorId: string;
  name: string;
  /** The QR picture as SVG text, without the data: prefix. */
  qrSvg: string;
  secret: string;
  uri: string;
}

export type StartSetupResult = { ok: true; setup: PendingSetup } | { ok: false; message: string };

/** The SVG text of Supabase's QR picture (it comes as a data: address). */
export function qrSvgFrom(qrCode: string): string | null {
  const start = qrCode.indexOf('<svg');
  if (start < 0) return null;
  const svg = qrCode.slice(start);
  return svg.includes('</svg>') ? svg : null;
}

/**
 * D-4 steps 1 and 2: removes any half-set-up authenticator left from an earlier try (no code needed
 * for those), then starts a new one, unless two are already confirmed.
 */
export async function startSetup(mfa: TwoStepMfa): Promise<StartSetupResult> {
  try {
    const listed = await mfa.listFactors();
    if (listed.error || !listed.data) return { ok: false, message: TWO_STEP_TEXT.startFailed };
    const totp = listed.data.all.filter((factor) => factor.factor_type === 'totp');
    const verified = totp.filter((factor) => factor.status === 'verified');
    if (verified.length >= MAX_AUTHENTICATORS) return { ok: false, message: TWO_STEP_TEXT.full };
    for (const factor of totp.filter((item) => item.status !== 'verified')) {
      const gone = await mfa.unenroll({ factorId: factor.id });
      if (gone.error) return { ok: false, message: TWO_STEP_TEXT.startFailed };
    }
    const name = nextAuthenticatorName(verified.map((factor) => factor.friendly_name?.trim() ?? ''));
    const { data, error } = await mfa.enroll({ factorType: 'totp', friendlyName: name, issuer: TWO_STEP_ISSUER });
    if (error || !data || !data.totp) return { ok: false, message: TWO_STEP_TEXT.startFailed };
    const qrSvg = qrSvgFrom(data.totp.qr_code);
    if (qrSvg === null || !data.totp.uri.startsWith('otpauth://totp/')) {
      await mfa.unenroll({ factorId: data.id }).catch(() => undefined);
      return { ok: false, message: TWO_STEP_TEXT.startFailed };
    }
    return { ok: true, setup: { factorId: data.id, name, qrSvg, secret: data.totp.secret, uri: data.totp.uri } };
  } catch {
    return { ok: false, message: TWO_STEP_TEXT.startFailed };
  }
}

export type ConfirmSetupResult = { ok: true } | { ok: false; message: string };

/** D-4 step 4: the first code confirms the new authenticator; the session becomes aal2. */
export async function confirmSetup(mfa: TwoStepMfa, factorId: string, typed: string): Promise<ConfirmSetupResult> {
  const code = twoStepCode(typed);
  if (code === null) return { ok: false, message: TWO_STEP_CODE_TEXT.codeShape };
  try {
    const { data, error } = await mfa.challengeAndVerify({ factorId, code });
    if (error || !data) return { ok: false, message: twoStepCodeMessage(error) };
    return { ok: true };
  } catch {
    return { ok: false, message: TWO_STEP_CODE_TEXT.failed };
  }
}

/** D-4 step 5: leaving before confirming removes the half-set-up authenticator (build note 3). */
export async function cancelSetup(mfa: TwoStepMfa, factorId: string): Promise<void> {
  try {
    await mfa.unenroll({ factorId });
  } catch {
    // The next set-up removes any that are left (step 1).
  }
}

export type ChangeResult = { ok: true; message: string } | { ok: false; message: string };

function changeFailed(error: { status?: number; code?: string } | null): string {
  // Supabase asks for an aal2 session before a confirmed authenticator can go.
  return error?.code === 'insufficient_aal' || error?.status === 403 ? TWO_STEP_TEXT.needsCodeFirst : TWO_STEP_TEXT.changeFailed;
}

/** Removes one confirmed authenticator (the other keeps working). */
export async function removeAuthenticator(mfa: TwoStepMfa, authenticator: Authenticator): Promise<ChangeResult> {
  try {
    const { error } = await mfa.unenroll({ factorId: authenticator.id });
    if (error) return { ok: false, message: changeFailed(error) };
    return { ok: true, message: TWO_STEP_TEXT.removed(authenticator.name) };
  } catch {
    return { ok: false, message: TWO_STEP_TEXT.changeFailed };
  }
}

/** "Turn off": removes every confirmed authenticator. Stops at the first failure. */
export async function turnOffTwoStep(mfa: TwoStepMfa, authenticators: readonly Authenticator[]): Promise<ChangeResult> {
  for (const authenticator of authenticators) {
    try {
      const { error } = await mfa.unenroll({ factorId: authenticator.id });
      if (error) return { ok: false, message: changeFailed(error) };
    } catch {
      return { ok: false, message: TWO_STEP_TEXT.changeFailed };
    }
  }
  return { ok: true, message: TWO_STEP_TEXT.turnedOff };
}

/** B-4 (a): true when the viewer is a parent and no other active parent is in the household. */
export function isOnlyParent(me: MeResult | null, people: readonly { role: string }[] | null): boolean {
  if (me === null || me.status !== 'ok' || me.me.role !== 'parent' || people === null) return false;
  return people.filter((person) => person.role === 'parent').length <= 1;
}

// --- People: a parent turns it off for someone else (D-5) ------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The ids of people in the household with two-step on; parents only (anyone else gets an empty list). */
export async function loadPeopleWithTwoStep(client: RpcClient): Promise<ReadonlySet<string>> {
  try {
    const { data, error } = await client.rpc('people_with_two_step');
    if (error || !Array.isArray(data)) return new Set();
    const ids = new Set<string>();
    for (const row of data) {
      const id = typeof row === 'object' && row !== null ? (row as Record<string, unknown>).person_id : null;
      if (typeof id === 'string' && UUID.test(id)) ids.add(id.toLowerCase());
    }
    return ids;
  } catch {
    return new Set();
  }
}

/**
 * Shows the People action for a parent where it does something. The database's list leaves out the
 * viewer (they turn their own off in Settings) and anyone without two-step on.
 */
export function canTurnOffFor(viewerRole: string | null, personId: string, withTwoStep: ReadonlySet<string>): boolean {
  return viewerRole === 'parent' && withTwoStep.has(personId.toLowerCase());
}

/** Sends the turn-off to the web route with the parent's own token. Only the person's id goes. */
export async function turnOffTwoStepFor(
  fetchFn: FetchLike,
  url: string,
  token: string,
  person: { id: string; displayName: string },
): Promise<ChangeResult> {
  let status: number;
  let error: unknown = null;
  try {
    const response = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ personId: person.id }),
    });
    status = response.status;
    const text = await response.text();
    try {
      const body: unknown = text ? JSON.parse(text) : null;
      error = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).error : null;
    } catch {
      error = null;
    }
  } catch {
    return { ok: false, message: TWO_STEP_TEXT.personFailed };
  }
  if (status === 204) return { ok: true, message: TWO_STEP_TEXT.personDone(person.displayName) };
  if (error === 'not_allowed') return { ok: false, message: TWO_STEP_TEXT.personNotAllowed };
  if (error === 'not_finished') return { ok: false, message: TWO_STEP_TEXT.personNotFinished };
  if (error === 'nothing_to_remove') return { ok: false, message: TWO_STEP_TEXT.personNothingToRemove(person.displayName) };
  if (error === 'not_configured') return { ok: false, message: TWO_STEP_TEXT.personNotConfigured };
  return { ok: false, message: TWO_STEP_TEXT.personFailed };
}
