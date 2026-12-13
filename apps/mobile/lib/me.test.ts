import { describe, expect, it } from 'vitest';
import type { RpcClient } from './idle-settings';
import { initialsOf, loadMe } from './me';

// DIP-S6.1 D-6: the menu trusts my_person's answer only when it has the expected shape.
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

const row = (over: Record<string, unknown> = {}) => ({ display_name: 'Avery', role: 'parent', is_owner: true, ...over });

describe('loadMe', () => {
  it('reads the caller with my_person and no arguments', async () => {
    const { rpc, calls } = client({ data: [row()], error: null });
    expect(await loadMe(rpc)).toEqual({ status: 'ok', me: { displayName: 'Avery', role: 'parent', isOwner: true } });
    expect(calls).toEqual([{ fn: 'my_person', args: undefined }]);
  });

  it('reads each role', async () => {
    for (const role of ['parent', 'other_adult', 'child'] as const) {
      const result = await loadMe(client({ data: [row({ role, is_owner: false })], error: null }).rpc);
      expect(result).toEqual({ status: 'ok', me: { displayName: 'Avery', role, isOwner: false } });
    }
  });

  it('gives none for an empty answer', async () => {
    expect(await loadMe(client({ data: [], error: null }).rpc)).toEqual({ status: 'none' });
  });

  it('gives error for a database error or a thrown call', async () => {
    expect(await loadMe(client({ data: null, error: { code: 'PGRST301' } }).rpc)).toEqual({ status: 'error' });
    expect(await loadMe(client('throw').rpc)).toEqual({ status: 'error' });
  });

  it('gives error for two rows', async () => {
    expect(await loadMe(client({ data: [row(), row({ display_name: 'Blake' })], error: null }).rpc)).toEqual({
      status: 'error',
    });
  });

  it('gives error for an unknown role, so nobody falls back to the parent list', async () => {
    for (const role of ['owner', 'admin', 'Parent', '', null, 1]) {
      expect(await loadMe(client({ data: [row({ role })], error: null }).rpc)).toEqual({ status: 'error' });
    }
  });

  it('gives error for a missing, empty, blank or too long name', async () => {
    for (const display_name of [undefined, null, '', '   ', 'x'.repeat(61), 42]) {
      expect(await loadMe(client({ data: [row({ display_name })], error: null }).rpc)).toEqual({ status: 'error' });
    }
    const sixty = 'x'.repeat(60);
    expect(await loadMe(client({ data: [row({ display_name: sixty })], error: null }).rpc)).toEqual({
      status: 'ok',
      me: { displayName: sixty, role: 'parent', isOwner: true },
    });
  });

  it('gives error for an owner flag that is not true or false', async () => {
    for (const is_owner of ['true', 1, null, undefined]) {
      expect(await loadMe(client({ data: [row({ is_owner })], error: null }).rpc)).toEqual({ status: 'error' });
    }
  });

  it('gives error for an answer that is not a list', async () => {
    for (const data of [row(), null, 'Avery', 3]) {
      expect(await loadMe(client({ data, error: null }).rpc)).toEqual({ status: 'error' });
    }
  });
});

// DIP-UX4 AC5: Home's circle shows the first letters of the first and last word.
describe('initialsOf', () => {
  it('takes the first letter of the first and last word', () => {
    expect(initialsOf('Joseph Punzalan')).toBe('JP');
    expect(initialsOf('Ana Maria Cruz')).toBe('AC');
  });

  it('gives one letter for one word', () => {
    expect(initialsOf('Ana')).toBe('A');
  });

  it('ignores outer and repeated spaces and upper-cases', () => {
    expect(initialsOf('  ben   tarawa  ')).toBe('BT');
    expect(initialsOf('\tcal\n')).toBe('C');
  });

  it('counts a whole emoji or an accented letter as one character', () => {
    expect(initialsOf('😀 Dee')).toBe('😀D');
    expect(initialsOf('élodie Ñúñez')).toBe('ÉÑ');
  });

  it('gives "?" for no name', () => {
    expect(initialsOf('')).toBe('?');
    expect(initialsOf('   ')).toBe('?');
  });
});
