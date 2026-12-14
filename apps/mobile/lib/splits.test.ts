import { describe, expect, it } from 'vitest';
import {
  addPart,
  canSplit,
  categoryWhenUnsplit,
  changePart,
  leftLabel,
  leftToSplit,
  loadParts,
  partsFromSaved,
  readSplit,
  removePart,
  SPLIT_MAX,
  SPLIT_MESSAGES,
  SPLIT_TEXT,
  splitMessageFor,
  startSplit,
  toSplitArgs,
  type SaveSplitArgs,
  type SplitClient,
  type SplitPartInput,
} from './splits';
import { formatMoney } from './money';
import { ENTRY_MESSAGES, saveSplitEntry } from './transactions';

// DIP-S11.6 D-7. The database is the real gate (pgTAP s11_6); these cover every decision the phone makes.
const part = (categoryId: string | null, amountText: string, key = `${categoryId}-${amountText}`): SplitPartInput => ({
  key,
  categoryId,
  amountText,
});
const draft = {
  direction: 'expense' as const,
  amount: 60,
  description: 'Costco run',
  accountId: 'a1',
  categoryId: 'c1',
  occurredOn: '2026-12-13',
};

describe('starting, adding and removing parts (D-7)', () => {
  it('starts with the category and the whole amount, then one empty part', () => {
    const parts = startSplit('c1', '60.00');
    expect(parts.map((p) => [p.categoryId, p.amountText])).toEqual([
      ['c1', '60.00'],
      [null, ''],
    ]);
    expect(new Set(parts.map((p) => p.key)).size).toBe(2);
  });
  it('opens a saved split in its saved order', () => {
    const parts = partsFromSaved([
      { transactionId: 'e1', categoryId: 'c2', amount: 15, position: 2 },
      { transactionId: 'e1', categoryId: 'c1', amount: 45, position: 1 },
    ]);
    expect(parts.map((p) => [p.categoryId, p.amountText])).toEqual([
      ['c1', '45.00'],
      ['c2', '15.00'],
    ]);
  });
  it('adds a part up to ten and no more', () => {
    let parts = startSplit('c1', '');
    for (let i = 0; i < 20; i += 1) parts = addPart(parts);
    expect(parts).toHaveLength(SPLIT_MAX);
  });
  it('changes one part only', () => {
    const parts = [part('c1', '45', 'a'), part(null, '', 'b')];
    expect(changePart(parts, 'b', { categoryId: 'c2' })[1]).toEqual(part('c2', '', 'b'));
    expect(changePart(parts, 'b', { amountText: '15' })[0]).toEqual(parts[0]);
  });
  it('goes back to one category, the remaining part’s, when one part is left', () => {
    const three = [part('c1', '40', 'a'), part('c2', '15', 'b'), part('c3', '5', 'c')];
    expect(removePart(three, 'b')).toEqual({ split: true, parts: [three[0], three[2]] });
    expect(removePart([three[0]!, three[1]!], 'a')).toEqual({ split: false, categoryId: 'c2' });
    expect(removePart([part(null, '', 'a'), part('c1', '1', 'b')], 'b')).toEqual({ split: false, categoryId: null });
  });
  it('keeps the first part’s category when switching to Money in, and only spending splits (B-2)', () => {
    expect(categoryWhenUnsplit([part('c2', '1'), part('c1', '2')])).toBe('c2');
    expect(categoryWhenUnsplit([])).toBeNull();
    expect(canSplit('expense')).toBe(true);
    expect(canSplit('income')).toBe(false);
  });
});

describe('the line under the parts (B-4)', () => {
  it('says what is left, what is over, or that it adds up, to the cent', () => {
    expect(leftToSplit('60.00', [part('c1', '45'), part('c2', '10.50')])).toBe(450);
    expect(leftToSplit('60', [part('c1', '45'), part('c2', '')])).toBe(1500);
    expect(leftToSplit('25', [part('c1', '20'), part('c2', '7')])).toBe(-200);
    expect(leftToSplit('0.30', [part('c1', '0.10'), part('c2', '0.20')])).toBe(0);
    expect(leftLabel(450, 'CAD', 'en-CA')).toBe(SPLIT_TEXT.left('$4.50'));
    expect(leftLabel(-200, 'CAD', 'en-CA')).toBe(SPLIT_TEXT.over('$2.00'));
    expect(leftLabel(0, 'CAD', 'en-CA')).toBe(SPLIT_TEXT.addsUp);
  });
  it('says nothing while the total or a part is not a readable amount', () => {
    expect(leftToSplit('', [part('c1', '1')])).toBeNull();
    expect(leftToSplit('60', [part('c1', 'abc')])).toBeNull();
    expect(leftLabel(null, 'CAD')).toBeNull();
  });
});

describe('readSplit on Save (B-3, B-4)', () => {
  it('accepts parts with a category each, used once, adding up to the cent', () => {
    expect(readSplit([part('c1', '45'), part('c2', '15,00')], 60, 'CAD')).toEqual({
      ok: true,
      parts: [
        { categoryId: 'c1', amount: 45 },
        { categoryId: 'c2', amount: 15 },
      ],
    });
  });
  it('refuses parts that do not add up and fills nothing in', () => {
    expect(readSplit([part('c1', '45'), part('c2', '10')], 60, 'CAD', 'en-CA')).toEqual({
      ok: false,
      message: SPLIT_MESSAGES.addUp('$60.00'),
    });
    expect(readSplit([part('c1', '45'), part('c2', '20')], 60, 'CAD', 'en-CA')).toEqual({
      ok: false,
      message: SPLIT_MESSAGES.addUp('$60.00'),
    });
  });
  it('asks for a category on each part and each category once', () => {
    expect(readSplit([part('c1', '45'), part(null, '15')], 60, 'CAD')).toEqual({ ok: false, message: SPLIT_MESSAGES.pickCategory });
    expect(readSplit([part('c1', '45'), part('c1', '15')], 60, 'CAD')).toEqual({ ok: false, message: SPLIT_MESSAGES.sameCategory });
  });
  it('asks for an amount over 0 on each part', () => {
    expect(readSplit([part('c1', '60'), part('c2', '0')], 60, 'CAD')).toEqual({ ok: false, message: SPLIT_MESSAGES.partAmount });
    expect(readSplit([part('c1', '60'), part('c2', '')], 60, 'CAD')).toEqual({ ok: false, message: SPLIT_MESSAGES.partAmount });
    expect(readSplit([part('c1', '30.005'), part('c2', '30')], 60, 'CAD')).toEqual({ ok: false, message: SPLIT_MESSAGES.partAmount });
  });
  it('needs at least two parts and no more than ten', () => {
    expect(readSplit([part('c1', '60')], 60, 'CAD').ok).toBe(false);
    const eleven = Array.from({ length: 11 }, (_, i) => part(`c${i}`, '1'));
    expect(readSplit(eleven, 11, 'CAD')).toEqual({ ok: false, message: SPLIT_MESSAGES.tooMany });
  });
});

describe('what is sent (D-3)', () => {
  it('sends the parts with no category of its own, to an entry or a budget', () => {
    const parts = [
      { categoryId: 'c1', amount: 45 },
      { categoryId: 'c2', amount: 15 },
    ];
    expect(toSplitArgs(draft, parts, { entryId: 'e1' })).toEqual({
      p_balance_record_id: 'a1',
      p_amount: 60,
      p_description: 'Costco run',
      p_occurred_on: '2026-12-13',
      p_direction: 'expense',
      p_parts: [
        { category_id: 'c1', amount: 45 },
        { category_id: 'c2', amount: 15 },
      ],
      p_entry_id: 'e1',
    });
    const added = toSplitArgs(draft, parts, { budgetId: 'b-me' });
    expect(added.p_budget_id).toBe('b-me');
    expect(added).not.toHaveProperty('p_entry_id');
    expect(added).not.toHaveProperty('p_category_id');
  });
  it('turns a split entry back into one category in the same call (build note 3)', () => {
    const args = toSplitArgs({ ...draft, direction: 'income', categoryId: 'c2' }, [], { entryId: 'e1' });
    expect(args.p_parts).toEqual([]);
    expect(args.p_category_id).toBe('c2');
    expect(toSplitArgs({ ...draft, categoryId: null }, [], { entryId: 'e1' })).not.toHaveProperty('p_category_id');
  });
});

type Answer = { data: unknown; error: { code?: string; message?: string } | null } | 'throw';

function fakeSplitDb(answers: Record<string, Answer>) {
  const calls: { op: string; args: unknown[] }[] = [];
  const reply = async (key: string) => {
    const answer = answers[key] ?? { data: [], error: null };
    if (answer === 'throw') throw new Error('offline');
    return answer;
  };
  const db = {
    rpc: (fn: string, args: SaveSplitArgs) => (calls.push({ op: 'rpc', args: [fn, args] }), reply(fn)),
    from: (table: string) => ({
      select: (columns: string) => {
        calls.push({ op: 'select', args: [table, columns] });
        const q = {
          in: (c: string, v: readonly string[]) => (calls.push({ op: 'in', args: [c, [...v]] }), q),
          then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => reply(table).then(ok, bad),
        };
        return q;
      },
    }),
  } as unknown as SplitClient;
  return { db, calls };
}

describe('reading parts (D-8)', () => {
  it('groups parts by entry in their saved order, and reads nothing for no entries', async () => {
    const { db, calls } = fakeSplitDb({
      transaction_splits: {
        data: [
          { transaction_id: 'e1', category_id: 'c2', amount: '15.00', position: 2 },
          { transaction_id: 'e2', category_id: 'c1', amount: 3, position: 1 },
          { transaction_id: 'e1', category_id: 'c1', amount: 45, position: 1 },
        ],
        error: null,
      },
    });
    const parts = await loadParts(db, ['e1', 'e2']);
    expect(parts?.get('e1')?.map((p) => [p.categoryId, p.amount])).toEqual([
      ['c1', 45],
      ['c2', 15],
    ]);
    expect(parts?.get('e2')).toHaveLength(1);
    expect(calls).toContainEqual({ op: 'select', args: ['transaction_splits', 'transaction_id, category_id, amount, position'] });
    const { db: empty, calls: none } = fakeSplitDb({});
    expect((await loadParts(empty, []))?.size).toBe(0);
    expect(none).toEqual([]);
  });
  it('is null when the read fails or a row is broken', async () => {
    const { db } = fakeSplitDb({ transaction_splits: { data: null, error: { code: 'XX000' } } });
    expect(await loadParts(db, ['e1'])).toBeNull();
    const { db: broken } = fakeSplitDb({ transaction_splits: { data: [{ transaction_id: 'e1' }], error: null } });
    expect(await loadParts(broken, ['e1'])).toBeNull();
    const { db: offline } = fakeSplitDb({ transaction_splits: 'throw' });
    expect(await loadParts(offline, ['e1'])).toBeNull();
  });
});

describe('saving a split (D-3)', () => {
  const args = toSplitArgs(draft, [{ categoryId: 'c1', amount: 60 }], { entryId: 'e1' });
  it('saves in one call', async () => {
    const { db, calls } = fakeSplitDb({ save_split_entry: { data: 'e1', error: null } });
    expect(await saveSplitEntry(db, args, 'CAD')).toEqual({ ok: true });
    expect(calls).toEqual([{ op: 'rpc', args: ['save_split_entry', args] }]);
  });
  it('puts the database’s answers in plain words', async () => {
    const answers: [{ code: string; message: string }, string][] = [
      [{ code: '23514', message: 'split_mismatch' }, SPLIT_MESSAGES.addUp(formatMoney(60, 'CAD'))],
      [{ code: '23505', message: 'duplicate key value violates unique constraint "transaction_splits_category_once"' }, SPLIT_MESSAGES.sameCategory],
      [{ code: '22023', message: 'invalid_parts' }, SPLIT_MESSAGES.partAmount],
      [{ code: '42501', message: 'not_allowed' }, ENTRY_MESSAGES.notAllowed],
      [{ code: '23503', message: 'category_gone' }, ENTRY_MESSAGES.gone],
      [{ code: 'XX000', message: 'boom' }, ENTRY_MESSAGES.failed],
    ];
    for (const [error, message] of answers) {
      const { db } = fakeSplitDb({ save_split_entry: { data: null, error } });
      expect((await saveSplitEntry(db, args, 'CAD')).ok === false && (await saveSplitEntry(db, args, 'CAD'))).toMatchObject({ message });
    }
    expect(splitMessageFor(null, 60, 'CAD')).toBeNull();
    const { db: offline } = fakeSplitDb({ save_split_entry: 'throw' });
    expect(await saveSplitEntry(offline, args, 'CAD')).toEqual({ ok: false, message: ENTRY_MESSAGES.failed });
  });
});
