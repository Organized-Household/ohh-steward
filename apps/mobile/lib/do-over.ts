// STEW-201 (DIP-STEW-201 D-2 to D-5; reviewer's fix): the household do-over, one budget at a time, for the
// account owner. The database gives the steps in order and whether each budget is clear
// (household_do_over_status); each reset is STEW-200's, with its warning, under a "Step N of M" heading.

export const DO_OVER_PATH = '/do-over';

export type StepKind = 'child' | 'adult' | 'household' | 'owner';

export interface DoOverStep {
  kind: StepKind;
  budgetId: string;
  name: string;
  currency: string;
  clear: boolean;
}

export interface DoOverStatus {
  steps: DoOverStep[];
  membersClear: boolean;
}

export const DO_OVER_TEXT = {
  title: 'Household do-over',
  open: 'Household do-over',
  intro:
    'This resets every budget in the household, one at a time: children first, then other adults (they reset their own), then the Household budget, then yours. Everyone and every account, goal, category and allowance setup stays. Each step shows a warning first, and each reset can be undone until someone adds or approves a new entry.',
  step: (n: number, of: number) => `Step ${n} of ${of}`,
  done: 'Done',
  toDo: 'To do',
  waiting: 'Waits for the steps before it',
  childHeading: (n: number, of: number, name: string) => `Step ${n} of ${of}: ${name}’s budget`,
  adultHeading: (n: number, of: number, name: string) => `Step ${n} of ${of}: ${name} resets their own budget`,
  adultBody: (name: string) =>
    `Ask ${name} to open Transactions on their phone and tap Reset budget at the end. This step is done once ${name}’s budget has no entries and every balance is 0.`,
  householdHeading: (n: number, of: number) => `Step ${n} of ${of}: the Household budget`,
  ownerHeading: (n: number, of: number) => `Step ${n} of ${of}: your budget`,
  checkAgain: 'Check again',
  checking: 'Checking…',
  allDone: 'Your household do-over is done.',
  household: 'Household budget',
  ownerOnly: 'Only the account owner can start a household do-over.',
  loadFailed: 'Couldn’t load the do-over. Pull down to try again.',
} as const;

const KINDS: readonly StepKind[] = ['child', 'adult', 'household', 'owner'];

/** The status as the database answers it, or null for anything it can't read. */
export function statusFrom(value: unknown): DoOverStatus | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  if (!Array.isArray(r.steps) || typeof r.members_clear !== 'boolean') return null;
  const steps: DoOverStep[] = [];
  for (const s of r.steps as unknown[]) {
    if (typeof s !== 'object' || s === null) return null;
    const row = s as Record<string, unknown>;
    if (!KINDS.includes(row.kind as StepKind) || typeof row.budget_id !== 'string' || typeof row.clear !== 'boolean') return null;
    const name = typeof row.name === 'string' ? row.name.trim() : '';
    const currency = typeof row.currency === 'string' && row.currency.length === 3 ? row.currency : 'CAD';
    steps.push({ kind: row.kind as StepKind, budgetId: row.budget_id, name: name || DO_OVER_TEXT.household, currency, clear: row.clear });
  }
  return { steps, membersClear: r.members_clear };
}

/** The one step that can be opened now: the first that isn't done, or null when all are (D-5). */
export function openStep(status: DoOverStatus): number | null {
  const i = status.steps.findIndex((s) => !s.clear);
  return i === -1 ? null : i;
}

/** The heading over a step, "Step N of M: ..." (D-5). */
export function stepHeading(step: DoOverStep, index: number, total: number): string {
  const n = index + 1;
  switch (step.kind) {
    case 'child':
      return DO_OVER_TEXT.childHeading(n, total, step.name);
    case 'adult':
      return DO_OVER_TEXT.adultHeading(n, total, step.name);
    case 'household':
      return DO_OVER_TEXT.householdHeading(n, total);
    default:
      return DO_OVER_TEXT.ownerHeading(n, total);
  }
}

/** Done, To do (the open step) or waiting (later steps). */
export function stepState(status: DoOverStatus, index: number): string {
  if (status.steps[index]?.clear) return DO_OVER_TEXT.done;
  return openStep(status) === index ? DO_OVER_TEXT.toDo : DO_OVER_TEXT.waiting;
}

type Result = { data: unknown; error: { message?: string; code?: string } | null };

export interface DoOverClient {
  rpc(fn: 'household_do_over_status', args?: Record<string, never>): PromiseLike<Result>;
}

export type DoOverLoad = { status: 'ok'; value: DoOverStatus } | { status: 'not-owner' } | { status: 'error' };

export async function loadDoOver(client: DoOverClient): Promise<DoOverLoad> {
  try {
    const { data, error } = await client.rpc('household_do_over_status');
    if (error) return error.code === '42501' || (error.message ?? '').includes('not_allowed') ? { status: 'not-owner' } : { status: 'error' };
    const value = statusFrom(data);
    return value ? { status: 'ok', value } : { status: 'error' };
  } catch {
    return { status: 'error' };
  }
}
