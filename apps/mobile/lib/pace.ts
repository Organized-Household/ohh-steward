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

/** What a screen reader hears for a category bar (D-3). */
export function paceA11yLabel(name: string, amounts: string, pace: Pace | null): string {
  return pace ? `${name}: ${amounts}, ${PACE_TEXT[pace]}` : `${name}: ${amounts}`;
}
