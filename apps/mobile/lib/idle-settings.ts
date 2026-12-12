// Reading and saving the person's own idle timeout (S3.3 AC3, AC4; DIP-S3.3 D-2, D-5).
// The database functions act on the caller's own row only; the phone checks the limits first
// so a wrong value is answered without a call, and maps the database's refusal to the same
// plain message. An account with no household (not_allowed, 42501) gets its own message, so it
// isn't mistaken for a network failure.
import { IDLE_MESSAGES, isIdleMinutes, parseIdleMinutes } from '@ohh/shared';

export interface RpcClient {
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>;
}

export type SaveResult = { ok: true; minutes: number; message: string } | { ok: false; message: string };

export async function loadIdleMinutes(client: RpcClient): Promise<number | null> {
  try {
    const { data, error } = await client.rpc('my_idle_timeout');
    return !error && isIdleMinutes(data) ? data : null;
  } catch {
    return null;
  }
}

function messageFor(code: string | undefined): string {
  if (code === '22023') return IDLE_MESSAGES.outOfRange;
  if (code === '42501') return IDLE_MESSAGES.notAllowed;
  return IDLE_MESSAGES.failed;
}

export async function saveIdleMinutes(client: RpcClient, typed: string): Promise<SaveResult> {
  const minutes = parseIdleMinutes(typed);
  if (minutes === null) return { ok: false, message: IDLE_MESSAGES.outOfRange };
  try {
    const { data, error } = await client.rpc('set_my_idle_timeout', { p_minutes: minutes });
    if (error) return { ok: false, message: messageFor(error.code) };
    if (!isIdleMinutes(data)) return { ok: false, message: IDLE_MESSAGES.failed };
    return { ok: true, minutes: data, message: IDLE_MESSAGES.saved };
  } catch {
    return { ok: false, message: IDLE_MESSAGES.failed };
  }
}
