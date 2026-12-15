// Pace colours (S11.3 / STEW-119; DIP-STEW-119). Whether a category's spending is behind, near or
// ahead of the period's pace, worked out on the phone from figures My budget already shows for the
// budget the person opened. It reads nothing (AC2, D-4). Colour always comes with a label (AC3, D-3).
import type { ColorToken } from '@ohh/shared';

export type Pace = 'behind' | 'near' | 'ahead';

/** Spent under this share of expected is behind pace; over NEAR_HIGH is ahead (D-1, B-2 a). */
export const NEAR_LOW = 0.9;
export const NEAR_HIGH = 1.1;

export const PACE_TEXT: Readonly<Record<Pace, string>> = {
  behind: 'On track',
  near: 'Near pace',
  ahead: 'Ahead of pace',
};

/** Success, warning, danger (AC1). */
export const PACE_COLOR: Readonly<Record<Pace, ColorToken>> = {
  behind: 'good',
  near: 'caution',
  ahead: 'warn',
};

/**
 * STEW-152 (owner, Dec 15): the bar's fill. On track, Near pace and Ahead of pace use bright bar
 * colours (`goodBar`, `cautionBar`, `warnBar`) that stand out on the empty part, which stays the
 * pair's own `track`. The labels keep PACE_COLOR, which passes AA as text.
 */
export const PACE_BAR_COLOR: Readonly<Record<Pace, ColorToken>> = {
  behind: 'goodBar',
  near: 'cautionBar',
  ahead: 'warnBar',
};

const dayNumber = (date: string) =>
  Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) / 86_400_000;

/** The share of the period gone by, counting today: 0 before it starts, 1 once it has ended. */
export function periodShare(period: { startDate: string; endDate: string }, today: string): number {
  const start = dayNumber(period.startDate);
  const end = dayNumber(period.endDate);
  const now = dayNumber(today);
  if (![start, end, now].every(Number.isFinite) || end < start) return 1;
  if (now < start) return 0;
  if (now >= end) return 1;
  return (now - start + 1) / (end - start + 1);
}

/** The pace of one Money out category; null when there is nothing to say (D-1). */
export function paceOf(planned: number, spent: number, share: number): Pace | null {
  if (planned <= 0) return spent > 0 ? 'ahead' : null;
  if (spent > planned) return 'ahead';
  if (share <= 0) return spent > 0 ? 'ahead' : null;
  const ratio = spent / (planned * Math.min(1, share));
  if (ratio < NEAR_LOW) return 'behind';
  if (ratio <= NEAR_HIGH) return 'near';
  return 'ahead';
}

/**
 * STEW-153 (owner, Dec 15): Money in rows get their own pace, since for income faster is good.
 * On track when received is at or ahead of where the period should be by today, Behind when it is
 * under that, Received once the full planned amount is in. Same day-of-period share as spending.
 */
export type IncomePace = 'onTrack' | 'behind' | 'received';

export const INCOME_PACE_TEXT: Readonly<Record<IncomePace, string>> = {
  onTrack: 'On track',
  behind: 'Behind',
  received: 'Received',
};

/** Label text colours (AA on the card). */
export const INCOME_PACE_COLOR: Readonly<Record<IncomePace, ColorToken>> = {
  onTrack: 'good',
  behind: 'caution',
  received: 'good',
};

/** Bar fills (3 to 1 or more on every pair's track, STEW-152). */
export const INCOME_PACE_BAR_COLOR: Readonly<Record<IncomePace, ColorToken>> = {
  onTrack: 'goodBar',
  behind: 'cautionBar',
  received: 'goodBar',
};

/** The pace of one Money in line; null when there is nothing to say. */
export function incomePaceOf(planned: number, received: number, share: number): IncomePace | null {
  if (planned <= 0) return received > 0 ? 'received' : null;
  if (received >= planned) return 'received';
  if (share <= 0) return received > 0 ? 'onTrack' : null;
  return received >= planned * Math.min(1, share) ? 'onTrack' : 'behind';
}

/** What a category row shows for its pace: the label, its text colour and the bar fill. */
export interface RowPaceLook {
  text: string;
  color: ColorToken;
  bar: ColorToken;
}

/** The pace look of one My budget row, Money out or Money in; null when there is nothing to say. */
export function rowPaceLook(income: boolean, planned: number, amount: number, share: number): RowPaceLook | null {
  if (income) {
    const pace = incomePaceOf(planned, amount, share);
    return pace ? { text: INCOME_PACE_TEXT[pace], color: INCOME_PACE_COLOR[pace], bar: INCOME_PACE_BAR_COLOR[pace] } : null;
  }
  const pace = paceOf(planned, amount, share);
  return pace ? { text: PACE_TEXT[pace], color: PACE_COLOR[pace], bar: PACE_BAR_COLOR[pace] } : null;
}

/** What a screen reader hears for a category bar (D-3): the amounts, then the pace label if any. */
export function paceA11yLabel(name: string, amounts: string, paceText: string | null): string {
  return paceText ? `${name}: ${amounts}, ${paceText}` : `${name}: ${amounts}`;
}
