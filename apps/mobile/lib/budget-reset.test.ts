import { describe, expect, it } from 'vitest';
import {
  BUDGET_RESET_MESSAGES,
  BUDGET_RESET_TEXT,
  confirmLabel,
  doneLine,
  isEmpty,
  loadResetPreview,
  resetBudget,
  resetMessage,
  resetPreviewFrom,
  undoReset,
  undoneLine,
  warningLines,
  warningTitle,
  type BudgetResetClient,
} from './budget-reset';

const raw = {
  budget_id: 'bud1aaaa-1111-4111-8111-aaaaaaaaaaa1',
  can_reset: true,
  can_undo: false,
  own: false,
  owner_name: 'AJ',
  notifies_owner: true,
  entries: 42,
  moves: 6,
  records: 5,
  balance: 312.4,
  fingerprint: 'abc',
};

const child = resetPreviewFrom(raw)!;
const own = resetPreviewFrom({ ...raw, own: true, owner_name: 'Pat', notifies_owner: false })!;

describe('resetPreviewFrom', () => {
  it('reads the preview', () => {
    expect(child).toMatchObject({ canReset: true, ownerName: 'AJ', entries: 42, moves: 6, records: 5, balance: 312.4, fingerprint: 'abc' });
  });
  it('reads a budget the caller may not reset', () => {
    expect(resetPreviewFrom({ budget_id: 'b', can_reset: false, can_undo: false })).toMatchObject({ canReset: false, canUndo: false });
  });
  it('refuses anything it cannot read', () => {
    expect(resetPreviewFrom(null)).toBeNull();
    expect(resetPreviewFrom({ ...raw, entries: -1 })).toBeNull();
    expect(resetPreviewFrom({ ...raw, fingerprint: 3 })).toBeNull();
  });
});

describe('the warning (D-6)', () => {
  it('names the child, the counts, what stays, the notice and when undo stops', () => {
    expect(warningTitle(child)).toBe('Reset AJ’s budget?');
    expect(warningLines(child, 'CAD', 'en-CA')).toEqual([
      'This archives all 42 entries in AJ’s budget, including 6 moves, and sets 5 accounts and goals to $0.00. Their balances now add up to $312.40.',
      BUDGET_RESET_TEXT.staysLine,
      'AJ will get a notice that you reset their budget.',
      BUDGET_RESET_TEXT.undoLine,
    ]);
    expect(confirmLabel(child)).toBe('Reset AJ’s budget');
    expect(doneLine(child)).toBe('AJ’s budget is reset.');
  });
  it('speaks of your own budget, with no notice line and no moves when there are none', () => {
    const one = { ...own, entries: 1, moves: 0, records: 1 };
    expect(warningTitle(own)).toBe('Reset your budget?');
    expect(warningLines(one, 'CAD', 'en-CA')).toEqual([
      'This archives the 1 entry in your budget and sets 1 account or goal to $0.00. Their balances now add up to $312.40.',
      BUDGET_RESET_TEXT.staysLine,
      BUDGET_RESET_TEXT.undoLine,
    ]);
    expect(confirmLabel(own)).toBe('Reset my budget');
    expect(doneLine(own)).toBe('Your budget is reset.');
  });
  it('knows an empty budget', () => {
    expect(isEmpty({ ...own, entries: 0, balance: 0 })).toBe(true);
    expect(isEmpty({ ...own, entries: 0, balance: 5 })).toBe(false);
  });
  it('says how many entries came back', () => {
    expect(undoneLine(1)).toBe('The reset is undone. 1 entry is back.');
    expect(undoneLine(42)).toBe('The reset is undone. 42 entries are back.');
  });
});

describe('resetMessage', () => {
  it('words each refusal', () => {
    expect(resetMessage({ message: 'budget_changed' })).toBe(BUDGET_RESET_MESSAGES.changed);
    expect(resetMessage({ message: 'budget_empty' })).toBe(BUDGET_RESET_MESSAGES.empty);
    expect(resetMessage({ message: 'undo_ended' }, true)).toBe(BUDGET_RESET_MESSAGES.undoEnded);
    expect(resetMessage({ message: 'nothing_to_undo' }, true)).toBe(BUDGET_RESET_MESSAGES.nothingToUndo);
    expect(resetMessage({ message: 'household_budget' })).toBe(BUDGET_RESET_MESSAGES.unavailable);
    expect(resetMessage({ code: '42501' })).toBe(BUDGET_RESET_MESSAGES.notAllowed);
    expect(resetMessage(null)).toBe(BUDGET_RESET_MESSAGES.failed);
    expect(resetMessage(null, true)).toBe(BUDGET_RESET_MESSAGES.undoFailed);
  });
});

function client(answers: Record<string, { data: unknown; error: { message?: string; code?: string } | null }>) {
  const calls: { fn: string; args: unknown }[] = [];
  const c = {
    rpc(fn: string, args: unknown) {
      calls.push({ fn, args });
      return Promise.resolve(answers[fn] ?? { data: null, error: { message: 'boom' } });
    },
  } as unknown as BudgetResetClient;
  return { c, calls };
}

describe('the calls', () => {
  it('loads the preview', async () => {
    const { c } = client({ budget_reset_preview: { data: raw, error: null } });
    expect(await loadResetPreview(c, raw.budget_id)).toMatchObject({ ok: true, preview: { entries: 42 } });
  });
  it('resets with the fingerprint and answers changed for a stale warning', async () => {
    const { c, calls } = client({ reset_budget: { data: {}, error: null } });
    expect(await resetBudget(c, child)).toEqual({ status: 'ok' });
    expect(calls[0]).toEqual({ fn: 'reset_budget', args: { p_budget: raw.budget_id, p_fingerprint: 'abc' } });
    const stale = client({ reset_budget: { data: null, error: { message: 'budget_changed' } } });
    expect(await resetBudget(stale.c, child)).toEqual({ status: 'changed', message: BUDGET_RESET_MESSAGES.changed });
  });
  it('undoes and says how many came back', async () => {
    const { c } = client({ undo_budget_reset: { data: { entries: 7 }, error: null } });
    expect(await undoReset(c, raw.budget_id)).toEqual({ ok: true, entries: 7 });
    const ended = client({ undo_budget_reset: { data: null, error: { message: 'undo_ended' } } });
    expect(await undoReset(ended.c, raw.budget_id)).toEqual({ ok: false, message: BUDGET_RESET_MESSAGES.undoEnded });
  });
});

describe('the Household budget warning (STEW-201 D-5)', () => {
  const home = { ...child, own: false, ownerName: '', household: true, moves: 0, entries: 3, records: 1, balance: 50 };
  it('names the Household budget and the other parents', () => {
    expect(warningTitle(home)).toBe('Reset the Household budget?');
    expect(warningLines(home, 'CAD', 'en-CA')).toEqual([
      'This archives all 3 entries in the Household budget and sets 1 account or goal to $0.00. Their balances now add up to $50.00.',
      BUDGET_RESET_TEXT.staysLine,
      'Every other parent will get a notice that you reset the Household budget.',
      BUDGET_RESET_TEXT.undoLine,
    ]);
    expect(confirmLabel(home)).toBe('Reset the Household budget');
    expect(doneLine(home)).toBe('The Household budget is reset.');
    expect(resetMessage({ message: 'household_not_ready' })).toBe(BUDGET_RESET_MESSAGES.householdNotReady);
  });
});
