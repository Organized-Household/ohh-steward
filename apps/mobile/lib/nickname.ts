// Setting the family nickname from Settings (DIP-UX2 D-3, D-6). The database function is the
// real gate: parents only, 1 to 40 characters, trimmed, empty clears. The phone checks the
// length first so a long value is answered without a call, and maps the database's refusals
// to the same plain messages.
import type { RpcClient } from './idle-settings';
import type { MeResult } from './me';
import { NICKNAME_MAX } from './household';

export const NICKNAME_MESSAGES = {
  saved: 'Family nickname saved.',
  cleared: 'Family nickname cleared.',
  tooLong: `Use ${NICKNAME_MAX} characters or fewer.`,
  notAllowed: 'Only parents can change the family nickname.',
  failed: "Couldn't save. Check your connection and try again.",
} as const;

export type NicknameResult = { ok: true; nickname: string | null; message: string } | { ok: false; message: string };

/** The section shows for parents (the owner included) only; hidden while loading or on error. */
export function canEditNickname(me: MeResult | null): boolean {
  return me?.status === 'ok' && me.me.role === 'parent';
}

function messageFor(code: string | undefined): string {
  if (code === '22023') return NICKNAME_MESSAGES.tooLong;
  if (code === '42501') return NICKNAME_MESSAGES.notAllowed;
  return NICKNAME_MESSAGES.failed;
}

function isStoredNickname(value: unknown): value is string | null {
  return value === null || (typeof value === 'string' && value.trim() !== '' && Array.from(value).length <= NICKNAME_MAX);
}

/** Saves what was typed; empty (after trimming) clears the nickname. */
export async function saveNickname(client: RpcClient, typed: string): Promise<NicknameResult> {
  const trimmed = typed.trim();
  if (Array.from(trimmed).length > NICKNAME_MAX) return { ok: false, message: NICKNAME_MESSAGES.tooLong };
  try {
    const { data, error } = await client.rpc('set_household_nickname', { p_nickname: trimmed === '' ? null : trimmed });
    if (error) return { ok: false, message: messageFor(error.code) };
    if (!isStoredNickname(data)) return { ok: false, message: NICKNAME_MESSAGES.failed };
    return { ok: true, nickname: data, message: data === null ? NICKNAME_MESSAGES.cleared : NICKNAME_MESSAGES.saved };
  } catch {
    return { ok: false, message: NICKNAME_MESSAGES.failed };
  }
}
