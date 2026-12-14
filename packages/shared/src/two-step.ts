// S3.6 Optional two-step sign-in (DIP-S3.6). Shared by the web route, the web invite page and
// the phone. Nothing here handles an authenticator's secret or link; those stay on the phone,
// in one screen's state, until the authenticator is confirmed (build note 3).
import { WEB_BASE_URL } from './auth';
import type { AppEnv } from './env';

/** A parent removes another person's two-step sign-in (D-5). */
export const REMOVE_TWO_STEP_PATH = '/api/people/remove-two-step';

export function removeTwoStepUrl(appEnv: AppEnv): string {
  return `${WEB_BASE_URL[appEnv]}${REMOVE_TWO_STEP_PATH}`;
}

/** At most one authenticator and one backup (OC-4; D-4). */
export const MAX_AUTHENTICATORS = 2;

/** The name the authenticator app shows above the codes. */
export const TWO_STEP_ISSUER = 'OHh Steward';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseRemoveTwoStepBody(raw: unknown): { personId: string } | null {
  if (!isPlainObject(raw) || typeof raw.personId !== 'string') return null;
  const personId = raw.personId.toLowerCase();
  return UUID.test(personId) ? { personId } : null;
}

/**
 * The 6-digit code as typed: spaces and dashes are dropped (authenticators show "123 456");
 * null unless exactly six digits remain.
 */
export function twoStepCode(typed: string): string | null {
  const digits = typed.replace(/[\s-]/g, '');
  return /^\d{6}$/.test(digits) ? digits : null;
}

/** The words on the code step, shared by the phone and the web invite page. */
export const TWO_STEP_CODE_TEXT = {
  title: 'Two-step sign-in',
  prompt: 'Enter the 6-digit code from your authenticator app.',
  label: '6-digit code',
  submit: 'Continue',
  checking: 'Checking…',
  codeShape: 'Enter the 6 digits your authenticator app shows.',
  wrongCode: 'That code didn’t work. Check the time on your phone and try again.',
  tooManyTries: 'Too many tries. Wait a minute, then try again.',
  failed: 'Couldn’t check the code. Check your connection and try again.',
  otherAccount: 'Use a different account',
} as const;

/** Supabase's answers to a wrong code and to too many tries, worded (D-3). */
export function twoStepCodeMessage(error: { status?: number; code?: string } | null | undefined): string {
  if (!error) return TWO_STEP_CODE_TEXT.failed;
  if (error.status === 429 || error.code === 'over_request_rate_limit') return TWO_STEP_CODE_TEXT.tooManyTries;
  if (error.code === 'mfa_verification_failed' || error.code === 'mfa_challenge_expired' || error.status === 422 || error.status === 400) {
    return TWO_STEP_CODE_TEXT.wrongCode;
  }
  return TWO_STEP_CODE_TEXT.failed;
}

/** What a sign-in owes, from Supabase's assurance levels: true while the code is still to come (D-3). */
export function needsTwoStepCode(levels: { currentLevel: string | null; nextLevel: string | null } | null | undefined): boolean {
  return levels?.currentLevel === 'aal1' && levels.nextLevel === 'aal2';
}

/** The part of supabase-js's `auth.mfa` the code step uses. */
export interface TwoStepCodeClient {
  listFactors(): Promise<{ data: { totp: { id: string; status: string }[] } | null; error: unknown }>;
  challengeAndVerify(params: { factorId: string; code: string }): Promise<{
    data: { access_token: string } | null;
    error: { status?: number; code?: string } | null;
  }>;
}

export type TwoStepVerifyResult = { ok: true; accessToken: string } | { ok: false; message: string };

/**
 * Checks a typed code against each of the person's confirmed authenticators in turn, so either
 * the main one or the backup works (D-3). On success the client's session has passed the code;
 * the new access token is returned for a server call that needs it (D-6, build note 4).
 */
export async function verifyTwoStepCode(mfa: TwoStepCodeClient, typed: string): Promise<TwoStepVerifyResult> {
  const code = twoStepCode(typed);
  if (code === null) return { ok: false, message: TWO_STEP_CODE_TEXT.codeShape };
  let factorIds: string[];
  try {
    const { data, error } = await mfa.listFactors();
    if (error || !data) return { ok: false, message: TWO_STEP_CODE_TEXT.failed };
    factorIds = data.totp.filter((factor) => factor.status === 'verified').map((factor) => factor.id);
  } catch {
    return { ok: false, message: TWO_STEP_CODE_TEXT.failed };
  }
  if (factorIds.length === 0) return { ok: false, message: TWO_STEP_CODE_TEXT.failed };
  let message: string = TWO_STEP_CODE_TEXT.failed;
  for (const factorId of factorIds) {
    try {
      const { data, error } = await mfa.challengeAndVerify({ factorId, code });
      if (!error && data) return { ok: true, accessToken: data.access_token };
      message = twoStepCodeMessage(error);
      if (message === TWO_STEP_CODE_TEXT.tooManyTries) break;
    } catch {
      message = TWO_STEP_CODE_TEXT.failed;
    }
  }
  return { ok: false, message };
}
