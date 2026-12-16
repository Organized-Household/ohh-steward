import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  canShowEarlierMonth,
  canShowLaterMonth,
  dayLabel,
  dayNumber,
  isCalendarDate,
  isDayAllowed,
  isMonthAllowed,
  monthCells,
  monthFrom,
  monthOf,
  monthTitle,
  shiftMonth,
  shiftYear,
  shortMonthNames,
  weekdayNames,
} from './calendar';

describe('the calendar (STEW-162)', () => {
  it('lays a month out in weeks, Sunday first', () => {
    const dec = monthCells('2026-12');
    expect(dec.length % 7).toBe(0);
    // Dec 1, 2026 is a Tuesday: two blanks first.
    expect(dec.slice(0, 3)).toEqual([null, null, '2026-12-01']);
    expect(dec.filter((d) => d !== null)).toHaveLength(31);
    expect(monthCells('2027-02').filter((d) => d !== null)).toHaveLength(28);
    expect(monthCells('2028-02').filter((d) => d !== null)).toHaveLength(29);
    expect(monthCells('nope')).toEqual([]);
  });

  it('moves by months and across years', () => {
    expect(monthOf('2026-12-16')).toBe('2026-12');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2027-01', -1)).toBe('2026-12');
    expect(shiftMonth('2026-12', -24)).toBe('2024-12');
    expect(monthFrom(2027, 0)).toBe('2027-01');
  });

  it('keeps days and months inside min and max', () => {
    expect(isDayAllowed('2026-12-16', null, '2026-12-16')).toBe(true);
    expect(isDayAllowed('2026-12-17', null, '2026-12-16')).toBe(false);
    expect(isDayAllowed('2026-12-15', '2026-12-16', null)).toBe(false);
    expect(isDayAllowed('2020-01-01', null, null)).toBe(true);
    expect(canShowLaterMonth('2026-12', '2026-12-16')).toBe(false);
    expect(canShowLaterMonth('2026-11', '2026-12-16')).toBe(true);
    expect(canShowEarlierMonth('2026-12', '2026-12-16')).toBe(false);
    expect(canShowEarlierMonth('2027-01', '2026-12-16')).toBe(true);
    expect(canShowEarlierMonth('2026-12', null)).toBe(true);
    expect(isMonthAllowed('2026-11', '2026-12-16', null)).toBe(false);
    expect(isMonthAllowed('2026-12', '2026-12-16', null)).toBe(true);
    expect(isMonthAllowed('2027-01', null, '2026-12-16')).toBe(false);
  });

  it('jumps a year at a time without leaving the allowed years', () => {
    expect(shiftYear(2026, -1, null, '2026-12-16')).toBe(2025);
    expect(shiftYear(2026, 1, null, '2026-12-16')).toBe(2026);
    expect(shiftYear(2026, -1, '2026-12-16', null)).toBe(2026);
    expect(shiftYear(2026, 1, '2026-12-16', null)).toBe(2027);
  });

  it('names days, months and weekdays', () => {
    expect(monthTitle('2026-12', 'en-US')).toBe('December 2026');
    expect(shortMonthNames('en-US')[0]).toBe('Jan');
    expect(weekdayNames('en-US')[0]).toEqual({ short: 'S', long: 'Sunday' });
    expect(dayLabel('2026-12-16', 'en-US')).toBe('Wednesday, December 16, 2026');
    expect(dayNumber('2026-12-05')).toBe('5');
    expect(isCalendarDate('2026-02-29')).toBe(false);
    expect(isCalendarDate('2028-02-29')).toBe(true);
  });

  it('replaces the arrow steppers on every date the app asks for', () => {
    const read = (...p: string[]) => readFileSync(join(__dirname, '..', ...p), 'utf8');
    const spending = read('app', '(app)', 'add-spending.tsx');
    const goal = read('app', '(app)', 'new-goal.tsx');
    const allowance = read('app', '(app)', 'allowance-child.tsx');
    expect(spending).toContain('<CalendarPicker');
    expect(spending).toContain('max={ok.today}');
    expect(spending).not.toContain('DateTile');
    expect(goal).toContain('<CalendarPicker');
    expect(goal).toContain('min={ok.today}');
    expect(goal).not.toContain('DateStepper');
    expect(allowance).toContain('<CalendarPicker');
    expect(allowance).toContain('min={earliestStart(ok.today');
    expect(allowance).not.toContain('label={longDate(startDate)}');
    // JS only: no date-picker module, so the update ships over the air.
    expect(read('package.json')).not.toMatch(/datetimepicker|date-picker|calendars/);
  });
});
