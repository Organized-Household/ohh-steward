// STEW-200 (DIP-STEW-200 D-1 to D-6; reviewer's conditions): resetting one member's budget, with Undo.
// The database decides who may (budget_reset_preview's can_reset), counts what the warning says, archives
// every entry and sets every balance to 0 in one go (reset_budget, refused with budget_changed when the
// counts changed since the preview), and brings it all back (undo_budget_reset) until someone adds an entry
// or changes an account or goal. The phone only shows the warning Joseph asked for (Dec 26) and the buttons.
import { formatMoney, toAmount } from './money';

export interface BudgetResetPreview {
  budgetId: string;
  canReset: boolean;
  canUndo: boolean;
  own: boolean;
  ownerName: string;
  notifiesOwner: boolean;
  entries: number;
  moves: number;
  records: number;
  balance: number;
  fingerprint: string;
  /** STEW-201: the shared Household budget, set by the do-over screen (the database answers no name for it). */
  household?: boolean;
}

export const BUDGET_RESET_TEXT = {
  button: 'Reset budget',
  undo: 'Undo reset',
  loading: 'Checking the budget…',
  titleOwn: 'Reset your budget?',
  title: (name: string) => `Reset ${name}’s budget?`,
  yourBudget: 'your budget',
  theirBudget: (name: string) => `${name}’s budget`,
  titleHousehold: 'Reset the Household budget?',
  householdBudget: 'the Household budget',
  householdNoticeLine: 'Every other parent will get a notice that you reset the Household budget.',
  confirmHousehold: 'Reset the Household budget',
  doneHousehold: 'The Household budget is reset.',
  entries: (n: number) => (n === 1 ? '1 entry' : `${n} entries`),
  moves: (n: number) => (n === 1 ? '1 move' : `${n} moves`),
  records: (n: number) => (n === 1 ? '1 account or goal' : `${n} accounts and goals`),
  archiveLine: (entries: string, whose: string, moves: string | null, records: string, zero: string, total: string) =>
    `This archives ${entries === '1 entry' ? 'the 1 entry' : `all ${entries}`} in ${whose}${moves ? `, including ${moves},` : ''} and sets ${records} to ${zero}. Their balances now add up to ${total}.`,
  staysLine: 'What stays: the budget, its accounts and goals, categories, planned amounts and allowance setup.',
  noticeLine: (name: string) => `${name} will get a notice that you reset their budget.`,
  undoLine: 'You can undo this until someone adds or approves a new entry, or changes an account or goal, in this budget. Automatic entries, like an expected allowance, don’t count.',
  confirmOwn: 'Reset my budget',
  confirm: (name: string) => `Reset ${name}’s budget`,
  cancel: 'Cancel',
  resetting: 'Resetting…',
  undoing: 'Undoing…',
  doneOwn: 'Your budget is reset.',
  done: (name: string) => `${name}’s budget is reset.`,
  undone: (entries: string) => `The reset is undone. ${entries} are back.`,
  undoneOne: 'The reset is undone. 1 entry is back.',
} as const;

export const BUDGET_RESET_MESSAGES = {
  changed: 'This budget changed since you opened the warning. Check it again.',
  empty: 'There’s nothing to reset in this budget.',
  undoEnded: 'This reset can’t be undone any more: something was added or changed in this budget since.',
  nothingToUndo: 'There’s no reset to undo.',
  notAllowed: 'You can’t reset this budget.',
  householdNotReady: 'Every member’s budget needs to be reset first.',
  unavailable: 'This budget is no longer available.',
  failed: 'Couldn’t reset the budget. Check your connection and try again.',
  undoFailed: 'Couldn’t undo the reset. Check your connection and try again.',
} as const;

const count = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);

/** The preview as the database answers it, or null for anything it can't read. */
export function resetPreviewFrom(value: unknown): BudgetResetPreview | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  if (typeof r.budget_id !== 'string' || typeof r.can_reset !== 'boolean') return null;
  if (!r.can_reset) {
    return { budgetId: r.budget_id, canReset: false, canUndo: false, own: false, ownerName: '', notifiesOwner: false, entries: 0, moves: 0, records: 0, balance: 0, fingerprint: '' };
  }
  const entries = count(r.entries);
  const moves = count(r.moves);
  const records = count(r.records);
  const balance = toAmount(r.balance);
  if (entries === null || moves === null || records === null || balance === null) return null;
  if (typeof r.can_undo !== 'boolean' || typeof r.own !== 'boolean' || typeof r.notifies_owner !== 'boolean') return null;
  if (typeof r.fingerprint !== 'string' || typeof r.owner_name !== 'string') return null;
  return {
    budgetId: r.budget_id,
    canReset: true,
    canUndo: r.can_undo,
    own: r.own,
    ownerName: r.owner_name.trim(),
    notifiesOwner: r.notifies_owner,
    entries,
    moves,
    records,
    balance,
    fingerprint: r.fingerprint,
  };
}

/** Nothing to archive and every balance already 0 (reset_budget would answer budget_empty). */
export function isEmpty(p: BudgetResetPreview): boolean {
  return p.entries === 0 && p.balance === 0;
}

const nameOf = (p: BudgetResetPreview) => p.ownerName || 'this member';

export function warningTitle(p: BudgetResetPreview): string {
  if (p.household) return BUDGET_RESET_TEXT.titleHousehold;
  return p.own ? BUDGET_RESET_TEXT.titleOwn : BUDGET_RESET_TEXT.title(nameOf(p));
}

/** The warning's lines, in order (D-6). */
export function warningLines(p: BudgetResetPreview, currency: string, locale?: string): string[] {
  const t = BUDGET_RESET_TEXT;
  const whose = p.household ? t.householdBudget : p.own ? t.yourBudget : t.theirBudget(nameOf(p));
  const lines = [
    t.archiveLine(t.entries(p.entries), whose, p.moves > 0 ? t.moves(p.moves) : null, t.records(p.records), formatMoney(0, currency, locale), formatMoney(p.balance, currency, locale)),
    t.staysLine,
  ];
  if (p.notifiesOwner) lines.push(p.household ? t.householdNoticeLine : t.noticeLine(nameOf(p)));
  lines.push(t.undoLine);
  return lines;
}

export function confirmLabel(p: BudgetResetPreview): string {
  if (p.household) return BUDGET_RESET_TEXT.confirmHousehold;
  return p.own ? BUDGET_RESET_TEXT.confirmOwn : BUDGET_RESET_TEXT.confirm(nameOf(p));
}

export function doneLine(p: BudgetResetPreview): string {
  if (p.household) return BUDGET_RESET_TEXT.doneHousehold;
  return p.own ? BUDGET_RESET_TEXT.doneOwn : BUDGET_RESET_TEXT.done(nameOf(p));
}

export function undoneLine(entries: number): string {
  return entries === 1 ? BUDGET_RESET_TEXT.undoneOne : BUDGET_RESET_TEXT.undone(BUDGET_RESET_TEXT.entries(entries));
}

export function resetMessage(error: { message?: string; code?: string } | null | undefined, undo = false): string {
  const text = error?.message ?? '';
  const m = BUDGET_RESET_MESSAGES;
  if (text.includes('budget_changed')) return m.changed;
  if (text.includes('budget_empty')) return m.empty;
  if (text.includes('undo_ended')) return m.undoEnded;
  if (text.includes('nothing_to_undo')) return m.nothingToUndo;
  if (text.includes('household_not_ready')) return m.householdNotReady;
  if (text.includes('budget_unavailable') || text.includes('household_budget')) return m.unavailable;
  if (error?.code === '42501' || text.includes('not_allowed')) return m.notAllowed;
  return undo ? m.undoFailed : m.failed;
}

type Result = { data: unknown; error: { message?: string; code?: string } | null };

export interface BudgetResetClient {
  rpc(fn: 'budget_reset_preview', args: { p_budget: string }): PromiseLike<Result>;
  rpc(fn: 'reset_budget', args: { p_budget: string; p_fingerprint: string }): PromiseLike<Result>;
  rpc(fn: 'undo_budget_reset', args: { p_budget: string }): PromiseLike<Result>;
}

export async function loadResetPreview(
  client: BudgetResetClient,
  budgetId: string,
): Promise<{ ok: true; preview: BudgetResetPreview } | { ok: false; message: string }> {
  try {
    const { data, error } = await client.rpc('budget_reset_preview', { p_budget: budgetId });
    if (error) return { ok: false, message: resetMessage(error) };
    const preview = resetPreviewFrom(data);
    return preview ? { ok: true, preview } : { ok: false, message: BUDGET_RESET_MESSAGES.failed };
  } catch {
    return { ok: false, message: BUDGET_RESET_MESSAGES.failed };
  }
}

/** Resets the budget as previewed; budget_changed answers 'changed' so the screen reads the preview again. */
export async function resetBudget(
  client: BudgetResetClient,
  preview: BudgetResetPreview,
): Promise<{ status: 'ok' } | { status: 'changed'; message: string } | { status: 'error'; message: string }> {
  try {
    const { error } = await client.rpc('reset_budget', { p_budget: preview.budgetId, p_fingerprint: preview.fingerprint });
    if (!error) return { status: 'ok' };
    const message = resetMessage(error);
    return message === BUDGET_RESET_MESSAGES.changed ? { status: 'changed', message } : { status: 'error', message };
  } catch {
    return { status: 'error', message: BUDGET_RESET_MESSAGES.failed };
  }
}

export async function undoReset(
  client: BudgetResetClient,
  budgetId: string,
): Promise<{ ok: true; entries: number } | { ok: false; message: string }> {
  try {
    const { data, error } = await client.rpc('undo_budget_reset', { p_budget: budgetId });
    if (error) return { ok: false, message: resetMessage(error, true) };
    const entries = count((data as Record<string, unknown> | null)?.entries);
    return { ok: true, entries: entries ?? 0 };
  } catch {
    return { ok: false, message: BUDGET_RESET_MESSAGES.undoFailed };
  }
}
