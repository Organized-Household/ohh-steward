// Setting the family nickname from Settings (DIP-UX2 D-3, D-6). The database function is the
// real gate: parents only, 1 to 40 characters, trimmed, empty clears. The phone checks the
// length first so a long value is answered without a call, and maps the database's refusals
// to the same plain messages.
import type { RpcClient } from './idle-settings';
import type { MeResult } from './me';
import { NICKNAME_MAX, type HouseholdPlan } from './household';

export const NICKNAME_MESSAGES = {
  saved: 'Family nickname saved.',
  cleared: 'Family nickname cleared.',
  tooLong: `Use ${NICKNAME_MAX} characters or fewer.`,
  notAllowed: 'Only parents can change the family nickname.',
  failed: "Couldn't save. Check your connection and try again.",
} as const;

/** DIP-STEW-143 D-5: the same messages on an Individual plan, saying "account" (DIP-STEW-142 D-1). */
export const INDIVIDUAL_NICKNAME_MESSAGES = {
  ...NICKNAME_MESSAGES,
  saved: 'Account nickname saved.',
  cleared: 'Account nickname cleared.',
  notAllowed: 'Only parents can change the account nickname.',
} as const;

/** DIP-STEW-143 D-5: the Settings section's heading and field label for each plan. */
export const NICKNAME_TEXT = {
  family: { heading: 'Family nickname', label: 'Family nickname (shown at the top of the app)' },
  individual: { heading: 'Account nickname', label: 'Account nickname (shown at the top of the app)' },
} as const;

/** The words for this plan; an unread or unknown plan (null) keeps the Family words (D-2). */
export function nicknameWordsFor(plan: HouseholdPlan | null) {
  return plan === 'individual'
    ? { text: NICKNAME_TEXT.individual, messages: INDIVIDUAL_NICKNAME_MESSAGES }
    : { text: NICKNAME_TEXT.family, messages: NICKNAME_MESSAGES };
}

export type NicknameResult = { ok: true; nickname: string | null; message: string } | { ok: false; message: string };

/** The section shows for parents (the owner included) only; hidden while loading or on error. */
export function canEditNickname(me: MeResult | null): boolean {
  return me?.status === 'ok' && me.me.role === 'parent';
}

type NicknameMessages = typeof NICKNAME_MESSAGES | typeof INDIVIDUAL_NICKNAME_MESSAGES;

function messageFor(code: string | undefined, messages: NicknameMessages): string {
  if (code === '22023') return messages.tooLong;
  if (code === '42501') return messages.notAllowed;
  return messages.failed;
}

function isStoredNickname(value: unknown): value is string | null {
  return value === null || (typeof value === 'string' && value.trim() !== '' && Array.from(value).length <= NICKNAME_MAX);
}

/** Saves what was typed; empty (after trimming) clears the nickname. The plan only picks the words (D-5). */
export async function saveNickname(client: RpcClient, typed: string, plan: HouseholdPlan | null = null): Promise<NicknameResult> {
  const { messages } = nicknameWordsFor(plan);
  const trimmed = typed.trim();
  if (Array.from(trimmed).length > NICKNAME_MAX) return { ok: false, message: messages.tooLong };
  try {
    const { data, error } = await client.rpc('set_household_nickname', { p_nickname: trimmed === '' ? null : trimmed });
    if (error) return { ok: false, message: messageFor(error.code, messages) };
    if (!isStoredNickname(data)) return { ok: false, message: messages.failed };
    return { ok: true, nickname: data, message: data === null ? messages.cleared : messages.saved };
  } catch {
    return { ok: false, message: messages.failed };
  }
}
