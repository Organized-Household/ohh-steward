import { sizes } from '@ohh/shared';
import { Text, useThemeColors } from '@ohh/shared/ui';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import {
  CALENDAR_TEXT,
  canShowEarlierMonth,
  canShowLaterMonth,
  dayLabel,
  dayNumber,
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
} from '../lib/calendar';

// A month calendar for picking a day (STEW-162). The arrows move a month; tapping the month and year
// opens a grid of months with year arrows, to jump far in two taps. Days outside min and max are
// shown but can't be picked. Plain React Native: no native module.

type Props = {
  value: string;
  onChange: (date: string) => void;
  /** The earliest day that can be picked, or none. */
  min?: string | null;
  /** The latest day that can be picked, or none. */
  max?: string | null;
  /** Marked with a ring when it is in view. */
  today?: string | null;
};

const CELL = { width: `${100 / 7}%`, height: sizes.minTouch, alignItems: 'center', justifyContent: 'center' } as const;

export function CalendarPicker({ value, onChange, min = null, max = null, today = null }: Props) {
  const colors = useThemeColors();
  const [month, setMonth] = useState(monthOf(value));
  const [choosingMonth, setChoosingMonth] = useState(false);
  const [year, setYear] = useState(Number(value.slice(0, 4)));

  const arrow = (label: string, disabled: boolean, onPress: () => void, children: ReactNode) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{ width: sizes.minTouch, height: sizes.minTouch, alignItems: 'center', justifyContent: 'center' }}
    >
      {children}
    </Pressable>
  );
  const left = (disabled: boolean) => <ChevronLeft size={22} color={disabled ? colors.hair : colors.ink} />;
  const right = (disabled: boolean) => <ChevronRight size={22} color={disabled ? colors.hair : colors.ink} />;

  const box = { borderWidth: 1, borderColor: colors.hair, borderRadius: 12, backgroundColor: colors.card, padding: 8, gap: 4 } as const;

  if (choosingMonth) {
    const names = shortMonthNames();
    const earlierYear = shiftYear(year, -1, min, max) === year;
    const laterYear = shiftYear(year, 1, min, max) === year;
    return (
      <View style={box}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          {arrow(CALENDAR_TEXT.earlierYear, earlierYear, () => setYear((y) => shiftYear(y, -1, min, max)), left(earlierYear))}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={CALENDAR_TEXT.backToDays}
            onPress={() => setChoosingMonth(false)}
            style={{ flex: 1, minHeight: sizes.minTouch, justifyContent: 'center' }}
          >
            <Text variant="label" align="center">
              {String(year)}
            </Text>
          </Pressable>
          {arrow(CALENDAR_TEXT.laterYear, laterYear, () => setYear((y) => shiftYear(y, 1, min, max)), right(laterYear))}
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {names.map((name, i) => {
            const m = monthFrom(year, i);
            const allowed = isMonthAllowed(m, min, max);
            const selected = m === month;
            return (
              <Pressable
                key={name}
                accessibilityRole="button"
                accessibilityLabel={monthTitle(m)}
                accessibilityState={{ disabled: !allowed, selected }}
                disabled={!allowed}
                onPress={() => {
                  setMonth(m);
                  setChoosingMonth(false);
                }}
                style={{ width: '33.333%', height: sizes.minTouch, padding: 2 }}
              >
                <View
                  style={{
                    flex: 1,
                    borderRadius: 10,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: selected ? colors.dark : 'transparent',
                  }}
                >
                  <Text variant="body" tone={selected ? 'onDark' : allowed ? 'ink' : 'muted'}>
                    {name}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      </View>
    );
  }

  const earlier = !canShowEarlierMonth(month, min);
  const later = !canShowLaterMonth(month, max);
  const title = monthTitle(month);
  return (
    <View style={box}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        {arrow(CALENDAR_TEXT.earlierMonth, earlier, () => setMonth((m) => shiftMonth(m, -1)), left(earlier))}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={CALENDAR_TEXT.chooseMonth(title)}
          onPress={() => {
            setYear(Number(month.slice(0, 4)));
            setChoosingMonth(true);
          }}
          style={{ flex: 1, minHeight: sizes.minTouch, justifyContent: 'center' }}
        >
          <Text variant="label" align="center">
            {title}
          </Text>
        </Pressable>
        {arrow(CALENDAR_TEXT.laterMonth, later, () => setMonth((m) => shiftMonth(m, 1)), right(later))}
      </View>
      <View style={{ flexDirection: 'row' }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {weekdayNames().map((w, i) => (
          <View key={`${w.long}-${i}`} style={{ ...CELL, height: 24 }}>
            <Text variant="small" tone="muted">
              {w.short}
            </Text>
          </View>
        ))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {monthCells(month).map((date, i) => {
          if (date === null) return <View key={`blank-${i}`} style={CELL} />;
          const allowed = isDayAllowed(date, min, max);
          const selected = date === value;
          const isToday = date === today;
          return (
            <Pressable
              key={date}
              accessibilityRole="button"
              accessibilityLabel={isToday ? `${dayLabel(date)}, ${CALENDAR_TEXT.today}` : dayLabel(date)}
              accessibilityState={{ disabled: !allowed, selected }}
              disabled={!allowed}
              onPress={() => onChange(date)}
              style={CELL}
            >
              <View
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 19,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: selected ? colors.dark : 'transparent',
                  borderWidth: isToday && !selected ? 1 : 0,
                  borderColor: colors.ink,
                }}
              >
                <Text variant="body" tone={selected ? 'onDark' : allowed ? 'ink' : 'muted'}>
                  {dayNumber(date)}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** A full-width tile that shows the chosen day and opens the calendar under it. */
export function DateField({
  label,
  shown,
  open,
  onToggle,
  children,
}: {
  label: string;
  shown: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const colors = useThemeColors();
  return (
    <View style={{ gap: 8 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${shown}`}
        accessibilityState={{ expanded: open }}
        onPress={onToggle}
        style={{
          minHeight: sizes.minTouch,
          padding: 12,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: colors.hair,
          backgroundColor: colors.card,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <Text variant="label">{shown}</Text>
        <Text variant="small" tone="mid">
          {CALENDAR_TEXT.change}
        </Text>
      </Pressable>
      {open ? children : null}
    </View>
  );
}
