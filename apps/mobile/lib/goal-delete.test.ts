import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  GOAL_DELETE_MESSAGES,
  deleteGoal,
  firstStep,
  needsAccount,
  previewFrom,
  warningLines,
  whoseBudget,
  type GoalDeleteClient,
  type GoalDeletePreview,
} from './goal-delete';

// DIP-STEW-199 D-2 to D-4 and the reviewer's conditions. Invented names only.
const raw = {
  goal_id: '11111111-1111-4111-8111-111111111111',
  name: 'Bike fund',
  balance: 15,
  sources: [
    { account_id: '22222222-2222-4222-8222-222222222222', name: 'Chequing', amount: 10 },
    { account_id: '33333333-3333-4333-8333-333333333333', name: 'Allowance', amount: 5 },
  ],
  rest: 0,
  has_account: true,
  fingerprint: 'abc',
};
const preview = previewFrom(raw) as GoalDeletePreview;
const kid = { isMine: false, kind: 'personal' as const, ownerName: 'AJ', name: 'AJ' };

describe('the goal delete preview (D-2)', () => {
  it('reads the database answer and refuses anything else', () => {
    expect(preview.sources.map((s) => s.amount)).toEqual([10, 5]);
    expect(previewFrom({ ...raw, fingerprint: 1 })).toBeNull();
    expect(previewFrom({ ...raw, sources: [{ name: 'x' }] })).toBeNull();
    expect(previewFrom(null)).toBeNull();
  });

  it('asks where the money goes, skips the question for an empty goal, and stops with no account (condition 1)', () => {
    expect(firstStep(preview)).toBe('choose');
    expect(firstStep({ ...preview, balance: 0 })).toBe('confirm');
    expect(firstStep({ ...preview, has_account: undefined, hasAccount: false } as GoalDeletePreview)).toBe('no_account');
  });

  it('needs an account for "all into one" and for a rest', () => {
    expect(needsAccount(preview, 'sources')).toBe(false);
    expect(needsAccount({ ...preview, rest: 5 }, 'sources')).toBe(true);
    expect(needsAccount(preview, 'one')).toBe(true);
    expect(needsAccount({ ...preview, balance: 0 }, 'one')).toBe(false);
  });
});

describe('the warning (D-4, Joseph Dec 26)', () => {
  it('says whose goal, how much, where it goes and that it can\'t come back', () => {
    expect(warningLines(preview, kid, 'CAD', 'sources', null, 'en-CA')).toEqual([
      'Bike fund is in AJ’s budget and has $15.00.',
      'The money moves first: $10.00 to Chequing and $5.00 to Allowance.',
      "Then the goal is deleted. Its past entries stay in History, and it can't be brought back.",
    ]);
    expect(warningLines(preview, kid, 'CAD', 'one', { name: 'Chequing' }, 'en-CA')[1]).toBe('All $15.00 moves to Chequing.');
    expect(warningLines({ ...preview, balance: 0, sources: [] }, kid, 'CAD', 'sources', null, 'en-CA')[0]).toBe(
      'Bike fund is in AJ’s budget. It has no money in it.',
    );
    expect(warningLines({ ...preview, rest: 4 }, kid, 'CAD', 'sources', { name: 'Wardrobe' }, 'en-CA')[1]).toBe(
      'The money moves first: $10.00 to Chequing, $5.00 to Allowance and $4.00 to Wardrobe.',
    );
  });

  it('names the budget plainly', () => {
    expect(whoseBudget({ ...kid, isMine: true })).toBe('your budget');
    expect(whoseBudget({ ...kid, kind: 'household' })).toBe('the Household budget');
  });

  it('shows the no-account line with only Close, and a confirm button that names the act', () => {
    const panel = readFileSync(join(__dirname, '../components/GoalDeletePanel.tsx'), 'utf8');
    expect(panel).toMatch(/step === 'no_account' \? \([\s\S]*?noAccount\([\s\S]*?GOAL_DELETE_TEXT\.close[\s\S]*?\) : step === 'choose'/);
    expect(panel).toContain('GOAL_DELETE_TEXT.confirm(preview.name)');
  });
});

describe('deleting (D-3, condition 3)', () => {
  const client = (error: { message?: string; code?: string } | null) => {
    const calls: unknown[] = [];
    const c = { rpc: async (_fn: string, args: unknown) => (calls.push(args), { data: null, error }) } as unknown as GoalDeleteClient;
    return { c, calls };
  };

  it('sends the previewed fingerprint, and the account only when it is needed', async () => {
    const { c, calls } = client(null);
    expect(await deleteGoal(c, preview, 'sources', 'x')).toEqual({ status: 'ok' });
    expect(calls[0]).toEqual({ p_goal: preview.goalId, p_mode: 'sources', p_to: null, p_fingerprint: 'abc' });
  });

  it('answers changed when the amounts moved since the preview, so the screen looks again', async () => {
    const { c } = client({ message: 'goal_changed', code: 'P0001' });
    expect(await deleteGoal(c, preview, 'sources', null)).toEqual({ status: 'changed', message: GOAL_DELETE_MESSAGES.changed });
  });

  it('asks for an account before calling when one is needed', async () => {
    const { c, calls } = client(null);
    expect(await deleteGoal(c, preview, 'one', null)).toEqual({ status: 'error', message: GOAL_DELETE_MESSAGES.pickAccount });
    expect(calls).toEqual([]);
  });

  it('words the other refusals', async () => {
    expect((await deleteGoal(client({ code: '42501' }).c, preview, 'sources', null)).status).toBe('error');
    expect(await deleteGoal(client({ message: 'account_unavailable' }).c, preview, 'one', 'x')).toEqual({
      status: 'error',
      message: GOAL_DELETE_MESSAGES.accountUnavailable,
    });
  });
});
