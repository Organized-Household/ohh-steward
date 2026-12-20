// Move money between two of a budget's accounts (STEW-168; DIP-STEW-168 D-2 to D-6, B-1 (a)).
// The Accounts screen offers it for a budget the person may edit; move_money() saves both halves
// together and is the real gate (who may, same budget, a goal never below zero). Spending and
// Holding accounts aren't checked against their balance (B-1 (a)). Every decision is here.
import { GOAL_MESSAGES, amountFrom, type DbError } from './goals';

export const MOVE_TEXT = {
  open: 'Move money',
  title: 'Move money',
  from: 'From',
  to: 'To',
  amount: (currency: string) => `Amount (${currency})`,
  save: 'Move',
  saving: 'Moving…',
  cancel: 'Cancel',
  hint: 'Moving money between your own accounts isn’t spending.',
} as const;

export const MOVE_MESSAGES = {
  moved: 'Money moved.',
  pickBoth: 'Choose where the money comes from and where it goes.',
  same: 'Choose two different accounts.',
  notAllowed: GOAL_MESSAGES.notAllowed,
  gone: GOAL_MESSAGES.gone,
  goalTooLow: 'A savings goal can’t give more than it holds.',
  failed: GOAL_MESSAGES.failed,
} as const;

/** A place money can move from or to: a live Spending or Holding account, or a goal. */
export interface MovePlace {
  id: string;
  name: string;
}

/** Each refusal of move_money in plain words (D-2). */
export function moveMoneyMessage(error: DbError): string {
  const text = `${error.message ?? ''}`;
  if (error.code === '42501' || text.includes('not_allowed')) return MOVE_MESSAGES.notAllowed;
  if (text.includes('goal_balance_too_low')) return MOVE_MESSAGES.goalTooLow;
  if (text.includes('move_same_account')) return MOVE_MESSAGES.same;
  if (/budget_unavailable|goal_unavailable|account_unavailable/.test(text)) return MOVE_MESSAGES.gone;
  if (text.includes('amount_invalid')) return GOAL_MESSAGES.amountRange;
  return MOVE_MESSAGES.failed;
}

export interface MoveClient {
  rpc(fn: 'move_money', args: { p_from: string; p_to: string; p_amount: number }): PromiseLike<{ data: unknown; error: DbError | null }>;
}

export type MoveMoneyResult = { ok: true; message: string } | { ok: false; message: string };

/** Checks the form, then moves the money through move_money(). */
export async function moveBetween(client: MoveClient, from: string | null, to: string | null, amountText: string): Promise<MoveMoneyResult> {
  if (!from || !to) return { ok: false, message: MOVE_MESSAGES.pickBoth };
  if (from === to) return { ok: false, message: MOVE_MESSAGES.same };
  const amount = amountFrom(amountText);
  if (!amount.ok) return amount;
  try {
    const { error } = await client.rpc('move_money', { p_from: from, p_to: to, p_amount: amount.value });
    if (error) return { ok: false, message: moveMoneyMessage(error) };
    return { ok: true, message: MOVE_MESSAGES.moved };
  } catch {
    return { ok: false, message: MOVE_MESSAGES.failed };
  }
}

/** The To choices: every place but the one the money comes from. */
export function toChoices(places: readonly MovePlace[], from: string | null): MovePlace[] {
  return places.filter((p) => p.id !== from);
}
