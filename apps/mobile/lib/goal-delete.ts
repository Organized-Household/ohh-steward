// STEW-199 (DIP-STEW-199 D-2 to D-4; reviewer's conditions): deleting a savings goal. The database
// works out where the money came from (goal_delete_preview) and moves it and deletes the goal in one go
// (delete_goal), refusing when the amounts changed since the preview (goal_changed). The phone only
// shows the choice, the warning Joseph asked for (Dec 26) and the confirm.
import type { Budget } from './accounts';
import { formatMoney, toAmount } from './money';

export type DeleteMode = 'sources' | 'one';

export interface GoalDeletePreview {
  goalId: string;
  name: string;
  balance: number;
  sources: { accountId: string; name: string; amount: number }[];
  rest: number;
  hasAccount: boolean;
  fingerprint: string;
}

export const GOAL_DELETE_TEXT = {
  button: 'Delete goal',
  loading: 'Checking the goal…',
  question: (amount: string, goal: string) => `Where should the ${amount} in ${goal} go?`,
  backWhere: 'Back where it came from',
  oneAccount: 'All into one account',
  restLine: (amount: string) => `${amount} didn't come from an account. Put it in:`,
  pickAccount: 'Put it all in:',
  next: 'Next',
  cancel: 'Cancel',
  close: 'Close',
  noAccount: (goal: string, amount: string) =>
    `${goal} still has ${amount}, and there's no account to move it to. Restore or add an account first.`,
  warningTitle: (goal: string) => `Delete ${goal}?`,
  whereLine: (goal: string, whose: string, amount: string) => `${goal} is in ${whose} and has ${amount}.`,
  emptyLine: (goal: string, whose: string) => `${goal} is in ${whose}. It has no money in it.`,
  movesLine: (parts: string) => `The money moves first: ${parts}.`,
  allLine: (amount: string, account: string) => `All ${amount} moves to ${account}.`,
  thenLine: "Then the goal is deleted. Its past entries stay in History, and it can't be brought back.",
  confirm: (goal: string) => `Delete ${goal}`,
  deleting: 'Deleting…',
  done: (goal: string, amount: string) => `${goal} deleted. ${amount} moved back.`,
  doneEmpty: (goal: string) => `${goal} deleted.`,
  yourBudget: 'your budget',
  household: 'the Household budget',
  theirs: (name: string) => `${name}’s budget`,
} as const;

export const GOAL_DELETE_MESSAGES = {
  changed: 'This goal changed since you opened it. Check the amounts again.',
  pickAccount: 'Choose an account for the money.',
  notAllowed: "You can't delete this goal.",
  unavailable: 'This goal is no longer available.',
  accountUnavailable: 'That account is no longer available. Choose another.',
  failed: "Couldn't delete the goal. Check your connection and try again.",
} as const;

/** Whose budget, as the warning says it. */
export function whoseBudget(budget: Pick<Budget, 'isMine' | 'kind' | 'ownerName' | 'name'>): string {
  if (budget.isMine) return GOAL_DELETE_TEXT.yourBudget;
  if (budget.kind === 'household') return GOAL_DELETE_TEXT.household;
  return GOAL_DELETE_TEXT.theirs(budget.ownerName?.trim() || budget.name);
}

/** The preview as the database answers it, or null for anything it can't read. */
export function previewFrom(value: unknown): GoalDeletePreview | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  const balance = toAmount(r.balance);
  const rest = toAmount(r.rest);
  if (typeof r.goal_id !== 'string' || typeof r.name !== 'string' || balance === null || rest === null) return null;
  if (typeof r.has_account !== 'boolean' || typeof r.fingerprint !== 'string' || !Array.isArray(r.sources)) return null;
  const sources: GoalDeletePreview['sources'] = [];
  for (const s of r.sources as unknown[]) {
    if (typeof s !== 'object' || s === null) return null;
    const row = s as Record<string, unknown>;
    const amount = toAmount(row.amount);
    if (typeof row.account_id !== 'string' || typeof row.name !== 'string' || amount === null) return null;
    sources.push({ accountId: row.account_id, name: row.name, amount });
  }
  return { goalId: r.goal_id, name: r.name, balance, sources, rest, hasAccount: r.has_account, fingerprint: r.fingerprint };
}

/** What the screen shows first: nothing to ask (empty goal), the choice, or no account to move to. */
export function firstStep(preview: GoalDeletePreview): 'confirm' | 'choose' | 'no_account' {
  if (preview.balance <= 0) return 'confirm';
  return preview.hasAccount ? 'choose' : 'no_account';
}

/** Whether the choice needs an account picked: all into one, or a rest that came from no live account. */
export function needsAccount(preview: GoalDeletePreview, mode: DeleteMode): boolean {
  return preview.balance > 0 && (mode === 'one' || preview.rest > 0);
}

/** The warning's lines, in order (D-4 step 2). */
export function warningLines(
  preview: GoalDeletePreview,
  budget: Pick<Budget, 'isMine' | 'kind' | 'ownerName' | 'name'>,
  currency: string,
  mode: DeleteMode,
  account: { name: string } | null,
  locale?: string,
): string[] {
  const money = (n: number) => formatMoney(n, currency, locale);
  const whose = whoseBudget(budget);
  if (preview.balance <= 0) return [GOAL_DELETE_TEXT.emptyLine(preview.name, whose), GOAL_DELETE_TEXT.thenLine];
  const lines = [GOAL_DELETE_TEXT.whereLine(preview.name, whose, money(preview.balance))];
  if (mode === 'one') {
    lines.push(GOAL_DELETE_TEXT.allLine(money(preview.balance), account?.name ?? ''));
  } else {
    const parts = preview.sources.map((s) => `${money(s.amount)} to ${s.name}`);
    if (preview.rest > 0 && account) parts.push(`${money(preview.rest)} to ${account.name}`);
    lines.push(GOAL_DELETE_TEXT.movesLine(joinParts(parts)));
  }
  lines.push(GOAL_DELETE_TEXT.thenLine);
  return lines;
}

function joinParts(parts: string[]): string {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

export function deleteMessage(error: { message?: string; code?: string } | null | undefined): string {
  const text = error?.message ?? '';
  if (text.includes('goal_changed')) return GOAL_DELETE_MESSAGES.changed;
  if (text.includes('rest_needs_account')) return GOAL_DELETE_MESSAGES.pickAccount;
  if (text.includes('account_unavailable')) return GOAL_DELETE_MESSAGES.accountUnavailable;
  if (text.includes('goal_unavailable') || text.includes('budget_unavailable')) return GOAL_DELETE_MESSAGES.unavailable;
  if (error?.code === '42501' || text.includes('not_allowed')) return GOAL_DELETE_MESSAGES.notAllowed;
  return GOAL_DELETE_MESSAGES.failed;
}

type Result = { data: unknown; error: { message?: string; code?: string } | null };

export interface GoalDeleteClient {
  rpc(fn: 'goal_delete_preview', args: { p_goal: string }): PromiseLike<Result>;
  rpc(fn: 'delete_goal', args: { p_goal: string; p_mode: DeleteMode; p_to: string | null; p_fingerprint: string }): PromiseLike<Result>;
}

export async function loadDeletePreview(
  client: GoalDeleteClient,
  goalId: string,
): Promise<{ ok: true; preview: GoalDeletePreview } | { ok: false; message: string }> {
  try {
    const { data, error } = await client.rpc('goal_delete_preview', { p_goal: goalId });
    if (error) return { ok: false, message: deleteMessage(error) };
    const preview = previewFrom(data);
    return preview ? { ok: true, preview } : { ok: false, message: GOAL_DELETE_MESSAGES.failed };
  } catch {
    return { ok: false, message: GOAL_DELETE_MESSAGES.failed };
  }
}

/** Deletes the goal as previewed; goal_changed answers 'changed' so the screen reloads the preview (condition 3). */
export async function deleteGoal(
  client: GoalDeleteClient,
  preview: GoalDeletePreview,
  mode: DeleteMode,
  accountId: string | null,
): Promise<{ status: 'ok' } | { status: 'changed'; message: string } | { status: 'error'; message: string }> {
  if (needsAccount(preview, mode) && !accountId) return { status: 'error', message: GOAL_DELETE_MESSAGES.pickAccount };
  try {
    const { error } = await client.rpc('delete_goal', {
      p_goal: preview.goalId,
      p_mode: mode,
      p_to: needsAccount(preview, mode) ? accountId : null,
      p_fingerprint: preview.fingerprint,
    });
    if (!error) return { status: 'ok' };
    const message = deleteMessage(error);
    return message === GOAL_DELETE_MESSAGES.changed ? { status: 'changed', message } : { status: 'error', message };
  } catch {
    return { status: 'error', message: GOAL_DELETE_MESSAGES.failed };
  }
}

/** The line shown after the goal is gone. */
export function doneLine(preview: GoalDeletePreview, currency: string, locale?: string): string {
  return preview.balance > 0
    ? GOAL_DELETE_TEXT.done(preview.name, formatMoney(preview.balance, currency, locale))
    : GOAL_DELETE_TEXT.doneEmpty(preview.name);
}
