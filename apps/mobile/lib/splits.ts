// Split one spending entry across categories (S11.6; DIP-S11.6 B-1 to B-4, D-3, D-7, D-8). The
// database decides who may split (can_edit_budget), keeps the parts adding up to the entry (a check
// at commit) and refuses money in and goal moves; the phone checks the same rules first so the
// person gets a plain message at once. Every decision the form makes about parts is here.
import type { SupabaseClient } from '@supabase/supabase-js';
import { formatMoney, parseAmount, toAmount } from './money';
import type { Direction, Draft } from './transactions';

export const SPLIT_MIN = 2;
export const SPLIT_MAX = 10;

export const SPLIT_TEXT = {
  split: 'Split across categories',
  part: (n: number) => `Part ${n}`,
  partAmount: (n: number, symbol: string) => `Part ${n} amount (${symbol})`,
  addPart: 'Add a part',
  remove: 'Remove',
  removePart: (n: number) => `Remove part ${n}`,
  left: (amount: string) => `${amount} left to split`,
  over: (amount: string) => `${amount} more than the total`,
  addsUp: 'Nothing left to split',
  moneyInQuestion: 'Money in can’t be split. Keep it as one category?',
  keepOne: 'Keep one category',
  staySplit: 'Stay split',
  listLabel: (n: number) => `Split · ${n} categories`,
} as const;

export const SPLIT_MESSAGES = {
  addUp: (total: string) => `The parts have to add up to ${total}.`,
  pickCategory: 'Pick a category for each part.',
  sameCategory: 'Use each category once.',
  partAmount: 'Enter each part like 12.50, more than $0.',
  tooMany: 'An entry can have up to 10 parts.',
} as const;

/** One part while the person types. */
export interface SplitPartInput {
  /** A stable key for the list; never sent. */
  key: string;
  categoryId: string | null;
  amountText: string;
}

/** A checked part, ready to send. */
export interface SplitPart {
  categoryId: string;
  amount: number;
}

/** A part as read back for an entry, in its saved order. */
export interface SavedPart {
  transactionId: string;
  categoryId: string;
  amount: number;
  position: number;
}

let nextKey = 0;
const newKey = () => `part-${(nextKey += 1)}`;

/**
 * The parts the form opens with when the person taps Split (D-7): the entry's category with the
 * whole amount, then one empty part.
 */
export function startSplit(categoryId: string | null, amountText: string): SplitPartInput[] {
  return [
    { key: newKey(), categoryId, amountText },
    { key: newKey(), categoryId: null, amountText: '' },
  ];
}

/** The parts of an entry being edited (D-7), in their saved order. */
export function partsFromSaved(parts: readonly SavedPart[]): SplitPartInput[] {
  return [...parts]
    .sort((a, b) => a.position - b.position)
    .map((p) => ({ key: newKey(), categoryId: p.categoryId, amountText: p.amount.toFixed(2) }));
}

/** Adds an empty part, up to SPLIT_MAX. */
export function addPart(parts: readonly SplitPartInput[]): SplitPartInput[] {
  if (parts.length >= SPLIT_MAX) return [...parts];
  return [...parts, { key: newKey(), categoryId: null, amountText: '' }];
}

/**
 * Removes one part. With one part left the form goes back to a single category (D-7): the answer
 * says which category the entry keeps.
 */
export function removePart(
  parts: readonly SplitPartInput[],
  key: string,
): { split: true; parts: SplitPartInput[] } | { split: false; categoryId: string | null } {
  const rest = parts.filter((p) => p.key !== key);
  if (rest.length >= SPLIT_MIN) return { split: true, parts: rest };
  return { split: false, categoryId: rest[0]?.categoryId ?? null };
}

/** Changes one part. */
export function changePart(
  parts: readonly SplitPartInput[],
  key: string,
  next: Partial<Omit<SplitPartInput, 'key'>>,
): SplitPartInput[] {
  return parts.map((p) => (p.key === key ? { ...p, ...next } : p));
}

const cents = (amount: number) => Math.round(amount * 100);

/**
 * The B-4 line: what is left to split, in cents (negative when the parts come to more), or null
 * when the total or a part isn't a readable amount yet. An empty part box counts as 0.
 */
export function leftToSplit(totalText: string, parts: readonly SplitPartInput[]): number | null {
  const total = parseAmount(totalText);
  if (!total.ok) return null;
  let sum = 0;
  for (const part of parts) {
    const amount = parseAmount(part.amountText, true);
    if (!amount.ok) return null;
    sum += cents(amount.value);
  }
  return cents(total.value) - sum;
}

/** The words of the B-4 line, or null when there is nothing to say yet. */
export function leftLabel(left: number | null, currency: string, locale?: string): string | null {
  if (left === null) return null;
  if (left === 0) return SPLIT_TEXT.addsUp;
  const amount = formatMoney(Math.abs(left) / 100, currency, locale);
  return left > 0 ? SPLIT_TEXT.left(amount) : SPLIT_TEXT.over(amount);
}

export type SplitReadResult = { ok: true; parts: SplitPart[] } | { ok: false; message: string };

/**
 * The B-3 checks on Save, after the entry's own boxes passed: 2 to 10 parts, each with a category
 * used once and an amount over 0, adding up to the entry's amount to the cent.
 */
export function readSplit(
  parts: readonly SplitPartInput[],
  total: number,
  currency: string,
  locale?: string,
): SplitReadResult {
  if (parts.length > SPLIT_MAX) return { ok: false, message: SPLIT_MESSAGES.tooMany };
  const checked: SplitPart[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    if (part.categoryId === null) return { ok: false, message: SPLIT_MESSAGES.pickCategory };
    if (seen.has(part.categoryId)) return { ok: false, message: SPLIT_MESSAGES.sameCategory };
    seen.add(part.categoryId);
    const amount = parseAmount(part.amountText);
    if (!amount.ok || amount.value <= 0) return { ok: false, message: SPLIT_MESSAGES.partAmount };
    checked.push({ categoryId: part.categoryId, amount: amount.value });
  }
  const sum = checked.reduce((s, p) => s + cents(p.amount), 0);
  if (checked.length < SPLIT_MIN || sum !== cents(total)) {
    return { ok: false, message: SPLIT_MESSAGES.addUp(formatMoney(total, currency, locale)) };
  }
  return { ok: true, parts: checked };
}

/** The category a split entry keeps when the person switches to Money in (D-7): the first part's. */
export function categoryWhenUnsplit(parts: readonly SplitPartInput[]): string | null {
  return parts[0]?.categoryId ?? null;
}

/** Only spending can be split (B-2). */
export function canSplit(direction: Direction): boolean {
  return direction === 'expense';
}

// --- Reading and saving ---------------------------------------------------------------------

/** The arguments of public.save_split_entry (D-3). */
export interface SaveSplitArgs {
  p_balance_record_id: string;
  p_amount: number;
  p_description: string;
  p_occurred_on: string;
  p_direction: Direction;
  p_parts: { category_id: string; amount: number }[];
  p_entry_id?: string;
  p_budget_id?: string;
  p_category_id?: string;
}

/**
 * One save for a split entry, a new one or a change: with parts the entry has no category of its
 * own; with no parts (back to one category) the category is set in the same call.
 */
export function toSplitArgs(
  draft: Draft,
  parts: readonly SplitPart[],
  target: { entryId: string } | { budgetId: string },
): SaveSplitArgs {
  const args: SaveSplitArgs = {
    p_balance_record_id: draft.accountId,
    p_amount: draft.amount,
    p_description: draft.description,
    p_occurred_on: draft.occurredOn,
    p_direction: draft.direction,
    p_parts: parts.map((p) => ({ category_id: p.categoryId, amount: p.amount })),
  };
  if ('entryId' in target) args.p_entry_id = target.entryId;
  else args.p_budget_id = target.budgetId;
  if (parts.length === 0 && draft.categoryId !== null) args.p_category_id = draft.categoryId;
  return args;
}

interface DbError {
  code?: string;
  message?: string;
}

type Result = { data: unknown; error: DbError | null };

interface Query extends PromiseLike<Result> {
  in(column: string, values: readonly string[]): Query;
}

/** The calls this file makes; the Supabase client provides them. */
export interface SplitClient {
  rpc(fn: 'save_split_entry', args: SaveSplitArgs): PromiseLike<Result>;
  from(table: 'transaction_splits'): { select(columns: string): Query };
}

export const SPLIT_COLUMNS = 'transaction_id, category_id, amount, position';

function toSavedPart(value: unknown): SavedPart | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  const amount = toAmount(r.amount);
  if (typeof r.transaction_id !== 'string' || typeof r.category_id !== 'string') return null;
  if (amount === null || typeof r.position !== 'number') return null;
  return { transactionId: r.transaction_id, categoryId: r.category_id, amount, position: r.position };
}

/** The parts of the given entries (D-8), grouped by entry; null when the read fails. */
export async function loadParts(
  client: SplitClient,
  entryIds: readonly string[],
): Promise<Map<string, SavedPart[]> | null> {
  const byEntry = new Map<string, SavedPart[]>();
  if (entryIds.length === 0) return byEntry;
  try {
    const { data, error } = await client.from('transaction_splits').select(SPLIT_COLUMNS).in('transaction_id', entryIds);
    if (error || !Array.isArray(data)) return null;
    for (const row of data as unknown[]) {
      const part = toSavedPart(row);
      if (!part) return null;
      const list = byEntry.get(part.transactionId) ?? [];
      list.push(part);
      byEntry.set(part.transactionId, list);
    }
    for (const list of byEntry.values()) list.sort((a, b) => a.position - b.position);
    return byEntry;
  } catch {
    return null;
  }
}

/** Database answers about parts in plain words, or null to fall back on the entry's own messages. */
export function splitMessageFor(error: DbError | null | undefined, total: number, currency: string): string | null {
  const text = error?.message ?? '';
  if (error?.code === '23505') return SPLIT_MESSAGES.sameCategory;
  if (text.includes('split_mismatch')) return SPLIT_MESSAGES.addUp(formatMoney(total, currency));
  if (text.includes('invalid_parts')) return SPLIT_MESSAGES.partAmount;
  return null;
}

/**
 * The app's Supabase client, seen through the few calls this file makes. The client's own generic
 * types are too deep for TypeScript to compare with this shape, so the screen converts it here once.
 */
export function asSplitClient(client: SupabaseClient): SplitClient {
  return client as unknown as SplitClient;
}
