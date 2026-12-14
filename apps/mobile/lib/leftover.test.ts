import { describe, expect, it } from 'vitest';
import {
  amountProblem,
  hideHere,
  isHiddenHere,
  lastEndedPeriod,
  LEFTOVER_MESSAGES,
  LEFTOVER_TEXT,
  leftoverMessage,
  leftoverOf,
  loadOffer,
  moveLeftover,
  notNowKey,
  type LeftoverOffer,
  type MoveClient,
} from './leftover';
import type { PeriodsClient } from './periods';

// DIP-STEW-120 D-1 to D-9. The database is the real gate (pgTAP stew120_leftover); these cover every
// decision the phone makes.
type Answer = { data: unknown; error: { code?: string; message?: string } | null } | 'throw';

function fakeDb(answers: Record<string, Answer>) {
  const reads: string[] = [];
  const query = (table: string) => {
    const q = {
      eq: () => q,
      in: () => q,
      is: () => q,
      then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => {
        const answer = answers[table] ?? { data: [], error: null };
        return (answer === 'throw' ? Promise.reject(new Error('offline')) : Promise.resolve(answer)).then(ok, bad);
      },
    };
    return q;
  };
  const client = {
    rpc: async () => ({ data: null, error: null }),
    from: (table: string) => ({
      select: (columns: string) => {
        reads.push(`${table}:${columns}`);
        return query(table);
      },
    }),
  } as unknown as PeriodsClient;
  return { client, reads };
}

const periods = [
  { id: 'p-oct', startDate: '2026-10-01', endDate: '2026-10-31' },
  { id: 'p-nov', startDate: '2026-11-01', endDate: '2026-11-30' },
  { id: 'p-dec', startDate: '2026-12-01', endDate: '2026-12-31' },
];
const categories = [{ id: 'food' }, { id: 'fun' }, { id: 'pay', kind: 'income' as const }];
const budget = { id: 'b1', canEdit: true, archivedAt: null, currency: 'CAD' };
const offer: LeftoverOffer = {
  period: periods[1]!,
  amount: 38,
  mainBalance: 25,
  start: 25,
  currency: 'CAD',
  choices: [{ id: 'bike', name: 'Bike' }],
};

function goodAnswers(over: Record<string, Answer> = {}): Record<string, Answer> {
  return {
    leftover_moves: { data: [], error: null },
    budget_lines: {
      data: [
        { category_id: 'food', planned_amount: 40 },
        { category_id: 'fun', planned_amount: 10 },
        { category_id: 'pay', planned_amount: 500 },
      ],
      error: null,
    },
    period_spending: { data: [{ category_id: 'food', spent: 12 }], error: null },
    balance_records: {
      data: [
        { id: 'cash', name: 'Cash', kind: 'account', is_main_spending: true, archived_at: null },
        { id: 'spare', name: 'Spare', kind: 'account', is_main_spending: false, archived_at: null },
        { id: 'trip', name: 'Trip', kind: 'goal', is_main_spending: false, archived_at: null },
        { id: 'piggy', name: 'Piggy', kind: 'savings', is_main_spending: false, archived_at: null },
        { id: 'old', name: 'Old', kind: 'savings', is_main_spending: false, archived_at: '2026-11-01T00:00:00Z' },
      ],
      error: null,
    },
    balance_record_totals: { data: [{ balance_record_id: 'cash', current_balance: 100 }], error: null },
    ...over,
  };
}

describe('lastEndedPeriod (D-2)', () => {
  it('is the month that ended most recently before today', () => {
    expect(lastEndedPeriod(periods, '2026-12-14')?.id).toBe('p-nov');
    expect(lastEndedPeriod([...periods].reverse(), '2026-12-14')?.id).toBe('p-nov');
  });
  it('is none while no month has ended, and a month ending today has not ended', () => {
    expect(lastEndedPeriod(periods, '2026-10-31')).toBeNull();
    expect(lastEndedPeriod([], '2026-12-14')).toBeNull();
  });
});

describe('leftoverOf (D-1)', () => {
  it('is planned Money out minus spent; Money in plans are left out', () => {
    const lines = new Map([['food', 40], ['fun', 10], ['pay', 500]]);
    expect(leftoverOf(categories, lines, new Map([['food', 12.1]]))).toBe(37.9);
  });
  it('is 0 when spending reached or passed the plan', () => {
    const lines = new Map([['food', 40]]);
    expect(leftoverOf(categories, lines, new Map([['food', 40]]))).toBe(0);
    expect(leftoverOf(categories, lines, new Map([[null, 55]]))).toBe(0);
  });
});

describe('amountProblem', () => {
  it('takes an amount up to the leftover and the account balance', () => {
    expect(amountProblem('25', offer)).toEqual({ ok: true, value: 25 });
    expect(amountProblem('12,50', offer)).toEqual({ ok: true, value: 12.5 });
  });
  it('refuses a bad format, zero, more than is left and more than the account holds', () => {
    expect(amountProblem('abc', offer)).toEqual({ ok: false, message: LEFTOVER_MESSAGES.amountFormat });
    expect(amountProblem('1.005', offer)).toEqual({ ok: false, message: LEFTOVER_MESSAGES.amountFormat });
    expect(amountProblem('0', offer)).toEqual({ ok: false, message: LEFTOVER_MESSAGES.amountZero });
    const tooLarge = amountProblem('38.01', offer);
    expect(tooLarge.ok).toBe(false);
    expect(!tooLarge.ok && tooLarge.message).toContain('You can move up to');
    const notEnough = amountProblem('30', offer);
    expect(!notEnough.ok && notEnough.message).toContain('Your spending account has');
  });
});

describe('leftoverMessage (D-9 5)', () => {
  const codes: [string, string | RegExp][] = [
    ['already_moved', LEFTOVER_MESSAGES.alreadyMoved],
    ['period_not_offered', LEFTOVER_MESSAGES.notOffered],
    ['amount_too_large', /You can move up to/],
    ['not_enough_in_account', /Your spending account has/],
    ['amount_invalid', LEFTOVER_MESSAGES.amountFormat],
    ['savings_unavailable', LEFTOVER_MESSAGES.savingsGone],
    ['no_spending_account', LEFTOVER_MESSAGES.noAccount],
    ['budget_unavailable', LEFTOVER_MESSAGES.gone],
    ['not_allowed', LEFTOVER_MESSAGES.notAllowed],
    ['something else', LEFTOVER_MESSAGES.failed],
  ];
  it.each(codes)('%s reads in plain words, never the code', (code, words) => {
    const message = leftoverMessage({ code: code === 'not_allowed' ? '42501' : 'P0001', message: code }, offer);
    if (typeof words === 'string') expect(message).toBe(words);
    else expect(message).toMatch(words);
    expect(message).not.toContain('_');
  });
});

describe('Not now (D-7)', () => {
  it('is kept per month under a key the device store takes', async () => {
    expect(notNowKey('4f9c-11aa')).toMatch(/^[A-Za-z0-9._-]{1,128}$/);
    const kept = new Map<string, string>();
    const storage = {
      getItem: async (k: string) => kept.get(k) ?? null,
      setItem: async (k: string, v: string) => void kept.set(k, v),
    };
    expect(await isHiddenHere(storage, 'p-nov')).toBe(false);
    await hideHere(storage, 'p-nov');
    expect(await isHiddenHere(storage, 'p-nov')).toBe(true);
    expect(await isHiddenHere(storage, 'p-dec')).toBe(false);
  });
  it('shows the card when the store fails', async () => {
    const broken = {
      getItem: async () => {
        throw new Error('locked');
      },
      setItem: async () => {
        throw new Error('locked');
      },
    };
    expect(await isHiddenHere(broken, 'p-nov')).toBe(false);
    await expect(hideHere(broken, 'p-nov')).resolves.toBeUndefined();
  });
});

describe('loadOffer (D-2)', () => {
  it('offers last month’s leftover with live savings and goals, A to Z', async () => {
    const { client, reads } = fakeDb(goodAnswers());
    const result = await loadOffer(client, budget, periods, categories, '2026-12-14');
    expect(result).toEqual({
      period: periods[1],
      amount: 38,
      mainBalance: 100,
      start: 38,
      currency: 'CAD',
      choices: [
        { id: 'piggy', name: 'Piggy' },
        { id: 'trip', name: 'Trip' },
      ],
    });
    expect(reads).toContain('leftover_moves:period_id');
  });
  it('starts the amount at the account balance when that is lower', async () => {
    const { client } = fakeDb(goodAnswers({ balance_record_totals: { data: [{ balance_record_id: 'cash', current_balance: 20 }], error: null } }));
    expect((await loadOffer(client, budget, periods, categories, '2026-12-14'))?.start).toBe(20);
  });
  it.each<[string, Record<string, Answer>]>([
    ['the month was already moved', { leftover_moves: { data: [{ period_id: 'p-nov' }], error: null } }],
    ['nothing was left', { period_spending: { data: [{ category_id: 'food', spent: 60 }], error: null } }],
    ['there is no main spending account', { balance_records: { data: [{ id: 'trip', name: 'Trip', kind: 'goal', archived_at: null }], error: null } }],
    ['there is nowhere to save', { balance_records: { data: [{ id: 'cash', name: 'Cash', kind: 'account', is_main_spending: true, archived_at: null }], error: null } }],
    ['the account is empty', { balance_record_totals: { data: [{ balance_record_id: 'cash', current_balance: 0 }], error: null } }],
    ['a read fails', { budget_lines: { data: null, error: { code: '500' } } }],
    ['the phone is offline', { leftover_moves: 'throw' }],
  ])('shows nothing when %s', async (_why, over) => {
    const { client } = fakeDb(goodAnswers(over));
    expect(await loadOffer(client, budget, periods, categories, '2026-12-14')).toBeNull();
  });
  it('shows nothing to someone who can’t edit, on an archived budget, or before a month ends', async () => {
    const { client, reads } = fakeDb(goodAnswers());
    expect(await loadOffer(client, { ...budget, canEdit: false }, periods, categories, '2026-12-14')).toBeNull();
    expect(await loadOffer(client, { ...budget, archivedAt: '2026-12-01' }, periods, categories, '2026-12-14')).toBeNull();
    expect(await loadOffer(client, budget, periods, categories, '2026-10-15')).toBeNull();
    expect(reads).toEqual([]);
  });
});

describe('moveLeftover (AC2)', () => {
  const ready: LeftoverOffer = { ...offer, mainBalance: 100, start: 38 };
  function mover(error: { code?: string; message?: string } | null | 'throw') {
    const calls: unknown[] = [];
    const client: MoveClient = {
      rpc: async (fn, args) => {
        calls.push([fn, args]);
        if (error === 'throw') throw new Error('offline');
        return { data: 'transfer-1', error };
      },
    };
    return { client, calls };
  }
  it('moves the checked amount into the chosen savings and says where', async () => {
    const { client, calls } = mover(null);
    const result = await moveLeftover(client, ready, 'bike', '30');
    expect(calls).toEqual([['move_leftover', { p_period_id: 'p-nov', p_to_id: 'bike', p_amount: 30 }]]);
    expect(result.ok).toBe(true);
    expect(result.message).toContain('to Bike');
  });
  it('asks for a destination and checks the amount before calling', async () => {
    const { client, calls } = mover(null);
    expect(await moveLeftover(client, ready, null, '30')).toEqual({ ok: false, message: LEFTOVER_MESSAGES.pick });
    expect(await moveLeftover(client, ready, 'bike', '0')).toEqual({ ok: false, message: LEFTOVER_MESSAGES.amountZero });
    expect(calls).toEqual([]);
  });
  it('turns a refusal or a lost connection into plain words', async () => {
    expect(await moveLeftover(mover({ code: 'P0001', message: 'already_moved' }).client, ready, 'bike', '30')).toEqual({
      ok: false,
      message: LEFTOVER_MESSAGES.alreadyMoved,
    });
    expect(await moveLeftover(mover('throw').client, ready, 'bike', '30')).toEqual({ ok: false, message: LEFTOVER_MESSAGES.failed });
  });
  it('words the card', () => {
    expect(LEFTOVER_TEXT.title('$38.00')).toBe('Last month left $38.00');
  });
});
