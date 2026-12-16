// The calendar date picker (STEW-162, owner, Dec 16: "fix the date pickers to a Calendar to get to
// the dates much quicker"). Every rule the calendar follows is here, so it is tested without a phone.
// Dates are plain calendar days ("2026-12-16"), read in UTC so no time zone moves a day. JS only: no
// date-picker module, so the runtime fingerprint stays the same and the change ships over the air.

export const CALENDAR_TEXT = {
  earlierMonth: 'Previous month',
  laterMonth: 'Next month',
  earlierYear: 'Previous year',
  laterYear: 'Next year',
  chooseMonth: (title: string) => `${title}. Choose a month and year`,
  backToDays: 'Back to days',
  today: 'Today',
  change: 'Change',
} as const;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;

function parts(value: string): { year: number; month: number } {
  return { year: Number(value.slice(0, 4)), month: Number(value.slice(5, 7)) - 1 };
}

function iso(year: number, month: number, day: number): string {
  return new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
}

export function isCalendarDate(value: unknown): value is string {
  return typeof value === 'string' && DATE.test(value) && iso(...ymd(value)) === value;
}

function ymd(value: string): [number, number, number] {
  return [Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8, 10))];
}

/** "2026-12" from "2026-12-16". */
export function monthOf(date: string): string {
  return date.slice(0, 7);
}

/** The month n months after (or before) "2026-12". */
export function shiftMonth(month: string, n: number): string {
  const { year, month: m } = parts(month);
  return iso(year, m + n, 1).slice(0, 7);
}

/** A month's days as weeks of 7, Sunday first; null fills the days of other months. */
export function monthCells(month: string): (string | null)[] {
  if (!MONTH.test(month)) return [];
  const { year, month: m } = parts(month);
  const lead = new Date(Date.UTC(year, m, 1)).getUTCDay();
  const days = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= days; d += 1) cells.push(iso(year, m, d));
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

/** A day can be picked when it is on or after min and on or before max (either may be open). */
export function isDayAllowed(date: string, min: string | null, max: string | null): boolean {
  return (min === null || date >= min) && (max === null || date <= max);
}

/** The month before can be shown only when it has a day on or after min. */
export function canShowEarlierMonth(month: string, min: string | null): boolean {
  return min === null || shiftMonth(month, -1) >= monthOf(min);
}

/** The month after can be shown only when it has a day on or before max. */
export function canShowLaterMonth(month: string, max: string | null): boolean {
  return max === null || shiftMonth(month, 1) <= monthOf(max);
}

/** Whether a whole month (in the month-and-year view) has a day that can be picked. */
export function isMonthAllowed(month: string, min: string | null, max: string | null): boolean {
  return (min === null || month >= monthOf(min)) && (max === null || month <= monthOf(max));
}

/** "December 2026". */
export function monthTitle(month: string, locale?: string): string {
  const { year, month: m } = parts(month);
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, m, 1)));
}

/** "Jan" to "Dec", for the month-and-year view. */
export function shortMonthNames(locale?: string): string[] {
  return Array.from({ length: 12 }, (_, m) =>
    new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, m, 1))),
  );
}

/** "S M T W T F S", Sunday first, with the full names for screen readers. */
export function weekdayNames(locale?: string): { short: string; long: string }[] {
  // Jan 4, 2026 is a Sunday.
  return Array.from({ length: 7 }, (_, d) => {
    const at = new Date(Date.UTC(2026, 0, 4 + d));
    return {
      short: new Intl.DateTimeFormat(locale, { weekday: 'narrow', timeZone: 'UTC' }).format(at),
      long: new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(at),
    };
  });
}

/** "Wednesday, December 16, 2026" for a day's button. */
export function dayLabel(date: string, locale?: string): string {
  const [y, m, d] = ymd(date);
  return new Intl.DateTimeFormat(locale, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m, d)),
  );
}

/** The day number shown in a cell. */
export function dayNumber(date: string): string {
  return String(Number(date.slice(8, 10)));
}

/** The year in the month-and-year view, moved by n and kept where a month can still be picked. */
export function shiftYear(year: number, n: number, min: string | null, max: string | null): number {
  let next = year + n;
  if (min !== null) next = Math.max(next, Number(min.slice(0, 4)));
  if (max !== null) next = Math.min(next, Number(max.slice(0, 4)));
  return next;
}

/** "2026-12" from a year and a month index (0 to 11). */
export function monthFrom(year: number, monthIndex: number): string {
  return iso(year, monthIndex, 1).slice(0, 7);
}
