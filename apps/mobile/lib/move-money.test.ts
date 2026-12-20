import { describe, expect, it } from 'vitest';
import { GOAL_MESSAGES } from './goals';
import { MOVE_MESSAGES, moveBetween, moveMoneyMessage, toChoices, type MoveClient } from './move-money';

// STEW-168 (DIP-STEW-168 D-2, D-6). The database is the real gate (pgTAP stew168_move_money).
function fakeClient(answer: { data: unknown; error: { code?: string; message?: string } | null } | 'throw') {
  const calls: unknown[] = [];
  const client: MoveClient = {
    rpc: async (fn, args) => {
      calls.push([fn, args]);
      if (answer === 'throw') throw new Error('offline');
      return answer;
    },
  };
  return { client, calls };
}

describe('Move money (STEW-168)', () => {
  it('moves through move_money', async () => {
    const { client, calls } = fakeClient({ data: 't1', error: null });
    expect(await moveBetween(client, 'a1', 'h1', '25.50')).toEqual({ ok: true, message: MOVE_MESSAGES.moved });
    expect(calls).toEqual([['move_money', { p_from: 'a1', p_to: 'h1', p_amount: 25.5 }]]);
  });
  it('checks the form before calling', async () => {
    const { client, calls } = fakeClient({ data: null, error: null });
    expect(await moveBetween(client, null, 'h1', '5')).toEqual({ ok: false, message: MOVE_MESSAGES.pickBoth });
    expect(await moveBetween(client, 'a1', null, '5')).toEqual({ ok: false, message: MOVE_MESSAGES.pickBoth });
    expect(await moveBetween(client, 'a1', 'a1', '5')).toEqual({ ok: false, message: MOVE_MESSAGES.same });
    expect(await moveBetween(client, 'a1', 'h1', 'x')).toEqual({ ok: false, message: GOAL_MESSAGES.amountFormat });
    expect(await moveBetween(client, 'a1', 'h1', '0')).toEqual({ ok: false, message: GOAL_MESSAGES.amountRange });
    expect(calls).toEqual([]);
  });
  it('puts each refusal in plain words', async () => {
    const cases: [{ code?: string; message?: string }, string][] = [
      [{ code: '42501', message: 'not_allowed' }, MOVE_MESSAGES.notAllowed],
      [{ code: 'P0001', message: 'goal_balance_too_low' }, MOVE_MESSAGES.goalTooLow],
      [{ code: 'P0001', message: 'move_same_account' }, MOVE_MESSAGES.same],
      [{ code: 'P0001', message: 'account_unavailable' }, MOVE_MESSAGES.gone],
      [{ code: 'P0001', message: 'goal_unavailable' }, MOVE_MESSAGES.gone],
      [{ code: 'P0001', message: 'budget_unavailable' }, MOVE_MESSAGES.gone],
      [{ code: 'P0001', message: 'amount_invalid' }, GOAL_MESSAGES.amountRange],
      [{ code: '08006' }, MOVE_MESSAGES.failed],
    ];
    for (const [error, text] of cases) expect(moveMoneyMessage(error)).toBe(text);
    expect(await moveBetween(fakeClient('throw').client, 'a1', 'h1', '5')).toEqual({ ok: false, message: MOVE_MESSAGES.failed });
  });
  it('offers every place but the one the money comes from', () => {
    const places = [
      { id: 'a1', name: 'Wallet' },
      { id: 'h1', name: 'Wardrobe' },
      { id: 'g1', name: 'Bike' },
    ];
    expect(toChoices(places, 'a1').map((p) => p.id)).toEqual(['h1', 'g1']);
    expect(toChoices(places, null)).toHaveLength(3);
  });
});
