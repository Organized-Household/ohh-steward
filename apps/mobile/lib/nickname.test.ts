import { describe, expect, it } from 'vitest';
import type { RpcClient } from './idle-settings';
import { canEditNickname, NICKNAME_MESSAGES, saveNickname } from './nickname';

// DIP-UX2 D-3, D-6: Settings saves the family nickname through set_household_nickname.
function client(result: { data: unknown; error: { code?: string } | null } | 'throw') {
  const calls: { fn: string; args?: Record<string, unknown> }[] = [];
  const rpc: RpcClient = {
    rpc: async (fn, args) => {
      calls.push({ fn, args });
      if (result === 'throw') throw new Error('offline');
      return result;
    },
  };
  return { rpc, calls };
}

describe('saveNickname', () => {
  it('sends the trimmed nickname and reports it saved', async () => {
    const { rpc, calls } = client({ data: 'Saving Punzalans', error: null });
    expect(await saveNickname(rpc, '  Saving Punzalans  ')).toEqual({
      ok: true,
      nickname: 'Saving Punzalans',
      message: NICKNAME_MESSAGES.saved,
    });
    expect(calls).toEqual([{ fn: 'set_household_nickname', args: { p_nickname: 'Saving Punzalans' } }]);
  });

  it('sends null for an empty or blank value and reports it cleared', async () => {
    for (const typed of ['', '    ']) {
      const { rpc, calls } = client({ data: null, error: null });
      expect(await saveNickname(rpc, typed)).toEqual({ ok: true, nickname: null, message: NICKNAME_MESSAGES.cleared });
      expect(calls).toEqual([{ fn: 'set_household_nickname', args: { p_nickname: null } }]);
    }
  });

  it('refuses more than 40 characters without a call', async () => {
    const { rpc, calls } = client({ data: 'x', error: null });
    expect(await saveNickname(rpc, 'n'.repeat(41))).toEqual({ ok: false, message: 'Use 40 characters or fewer.' });
    expect(calls).toEqual([]);
  });

  it('counts an emoji as one character', async () => {
    const nickname = '🌲'.repeat(40);
    const { rpc, calls } = client({ data: nickname, error: null });
    expect(await saveNickname(rpc, nickname)).toMatchObject({ ok: true, nickname });
    expect(calls).toHaveLength(1);
  });

  it('maps the database refusals to plain messages', async () => {
    expect(await saveNickname(client({ data: null, error: { code: '22023' } }).rpc, 'x')).toEqual({
      ok: false,
      message: NICKNAME_MESSAGES.tooLong,
    });
    expect(await saveNickname(client({ data: null, error: { code: '42501' } }).rpc, 'x')).toEqual({
      ok: false,
      message: 'Only parents can change the family nickname.',
    });
    expect(await saveNickname(client({ data: null, error: { code: '08006' } }).rpc, 'x')).toEqual({
      ok: false,
      message: NICKNAME_MESSAGES.failed,
    });
    expect(await saveNickname(client('throw').rpc, 'x')).toEqual({ ok: false, message: NICKNAME_MESSAGES.failed });
  });

  it('treats an unexpected answer as a failure', async () => {
    for (const data of [42, '', '   ', 'n'.repeat(41), {}]) {
      expect(await saveNickname(client({ data, error: null }).rpc, 'x')).toEqual({ ok: false, message: NICKNAME_MESSAGES.failed });
    }
  });
});

describe('canEditNickname', () => {
  const me = (role: 'parent' | 'other_adult' | 'child', isOwner = false) =>
    ({ status: 'ok', me: { displayName: 'Avery', role, isOwner } }) as const;

  it('is true for parents, the owner included', () => {
    expect(canEditNickname(me('parent', true))).toBe(true);
    expect(canEditNickname(me('parent'))).toBe(true);
  });

  it('is false for others, while loading and on error', () => {
    expect(canEditNickname(me('other_adult'))).toBe(false);
    expect(canEditNickname(me('child'))).toBe(false);
    expect(canEditNickname(null)).toBe(false);
    expect(canEditNickname({ status: 'none' })).toBe(false);
    expect(canEditNickname({ status: 'error' })).toBe(false);
  });
});
