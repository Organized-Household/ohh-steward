import { describe, expect, it } from 'vitest';
import { birthEntry, canChangeBirthMonth, CHILD_BIRTH_MESSAGES, changeChildBirthMonth } from './child-birth';
import type { RpcClient } from './idle-settings';

// STEW-174 (DIP-STEW-174 D-7). The database is the real gate (pgTAP stew174_child_details).
function fakeRpc(answer: { data: unknown; error: { code?: string } | null } | 'throw') {
  const calls: { fn: string; args?: Record<string, unknown> }[] = [];
  const client: RpcClient = {
    rpc: async (fn, args) => {
      calls.push({ fn, args });
      if (answer === 'throw') throw new Error('offline');
      return answer;
    },
  };
  return { client, calls };
}

describe('child birth month (STEW-174)', () => {
  it('shows the boxes to a parent on a child’s row only (B-1 (a), B-2 (a))', () => {
    expect(canChangeBirthMonth('parent', { role: 'child' })).toBe(true);
    expect(canChangeBirthMonth('parent', { role: 'parent' })).toBe(false);
    expect(canChangeBirthMonth('parent', { role: 'other_adult' })).toBe(false);
    expect(canChangeBirthMonth('child', { role: 'child' })).toBe(false);
    expect(canChangeBirthMonth(null, { role: 'child' })).toBe(false);
  });
  it('keeps the month when both boxes are empty, and asks for both when one is missing', () => {
    expect(birthEntry('', '  ')).toEqual({ change: false });
    expect(birthEntry('2015', '3')).toEqual({ change: true, value: { year: 2015, month: 3 } });
    expect(birthEntry('2015', '')).toEqual({ change: null, message: CHILD_BIRTH_MESSAGES.incomplete });
    expect(birthEntry('', '3')).toEqual({ change: null, message: CHILD_BIRTH_MESSAGES.incomplete });
    expect(birthEntry('2015', '13')).toEqual({ change: null, message: CHILD_BIRTH_MESSAGES.incomplete });
    expect(birthEntry('15', '3')).toEqual({ change: null, message: CHILD_BIRTH_MESSAGES.incomplete });
  });
  it('saves through change_child_birth_month', async () => {
    const { client, calls } = fakeRpc({ data: 'p1', error: null });
    expect(await changeChildBirthMonth(client, 'p1', { year: 2015, month: 3 })).toEqual({ ok: true, message: CHILD_BIRTH_MESSAGES.saved });
    expect(calls).toEqual([{ fn: 'change_child_birth_month', args: { p_person: 'p1', p_year: 2015, p_month: 3 } }]);
  });
  it('puts each refusal in plain words', async () => {
    const range = fakeRpc({ data: null, error: { code: '22023' } }).client;
    expect(await changeChildBirthMonth(range, 'p1', { year: 2030, month: 1 })).toEqual({ ok: false, message: CHILD_BIRTH_MESSAGES.range });
    const refused = fakeRpc({ data: null, error: { code: '42501' } }).client;
    expect(await changeChildBirthMonth(refused, 'p1', { year: 2000, month: 1 })).toEqual({ ok: false, message: CHILD_BIRTH_MESSAGES.notAllowed });
    const broken = fakeRpc({ data: null, error: { code: '08006' } }).client;
    expect(await changeChildBirthMonth(broken, 'p1', { year: 2015, month: 1 })).toEqual({ ok: false, message: CHILD_BIRTH_MESSAGES.failed });
    const offline = fakeRpc('throw').client;
    expect(await changeChildBirthMonth(offline, 'p1', { year: 2015, month: 1 })).toEqual({ ok: false, message: CHILD_BIRTH_MESSAGES.failed });
  });
  it('says the name saved and why the month didn’t, when only the month fails (reviewer note)', () => {
    expect(CHILD_BIRTH_MESSAGES.nameOnly(CHILD_BIRTH_MESSAGES.range)).toBe(`Name saved. The birth month wasn’t saved: ${CHILD_BIRTH_MESSAGES.range}`);
  });
});
