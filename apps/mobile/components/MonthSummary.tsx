// A month's two blocks from Home (S6.5 AC2–AC4, S6.2; DIP-STEW-119, DIP-STEW-149): the dark block
// with left to spend for the month, and the Categories card with each category's spending against
// its plan and its pace colour. Moved out of Home's body unchanged so Child home shows the same
// blocks for a child's own budget once it is set up. Only figures already read are drawn here.
import type { ColorToken } from '@ohh/shared';
import { Card, HeaderBlock, Text, useThemeColors } from '@ohh/shared/ui';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import {
  categoryRows,
  daysToGo,
  HOME_TEXT,
  leftToSpend,
  plannedSpending,
  todayIn,
  totalSpent,
  usedShare,
} from '../lib/home';
import { formatMoney } from '../lib/money';
import { paceA11yLabel, periodShare, rowPaceLook } from '../lib/pace';
import { PERIOD_TEXT, type MonthFigures } from '../lib/periods';

export type { MonthFigures };

const ROW = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  gap: 8,
  alignItems: 'center',
} as const;

/** The dark block: left to spend, of the month's plan, and the month's bar. `top` sits above it (Home's month picker). */
export function LeftToSpendBlock({ figures, top }: { figures: MonthFigures; top?: ReactNode }) {
  const { currency, categories, lines, period, timeZone } = figures;
  // Left to spend counts Money out only: a Money in line is expected income (DIP-STEW-149 D-3).
  const planned = plannedSpending(categories, lines);
  const spent = totalSpent(figures.spent);
  const left = leftToSpend(planned, spent);
  const money = (amount: number) => formatMoney(amount, currency);
  const days = period ? daysToGo(period, todayIn(timeZone)) : null;
  const monthName = period ? monthOnly(period.startDate) : '';
  const ofLine =
    days === null
      ? HOME_TEXT.ofMonth(money(planned), monthName)
      : `${HOME_TEXT.ofThisMonth(money(planned))} · ${days === 0 ? HOME_TEXT.lastDay : HOME_TEXT.daysToGo(days)}`;
  return (
    <HeaderBlock>
      {top}
      <Text variant="small" tone="soft">
        {HOME_TEXT.leftToSpend}
      </Text>
      <Text variant="hero" tone="onDark" level={1}>
        {left.over ? HOME_TEXT.over(money(left.amount)) : money(left.amount)}
      </Text>
      <Text variant="small" tone="soft">
        {ofLine}
      </Text>
      <Bar share={usedShare(planned, spent)} track="mid" fill="accent" />
    </HeaderBlock>
  );
}

/** The Categories card: each category's spending against its plan, with its pace colour. */
export function CategoriesCard({ figures }: { figures: MonthFigures }) {
  const { currency, categories, lines, period, timeZone } = figures;
  const money = (amount: number) => formatMoney(amount, currency);
  const spending = categoryRows(categories, lines, figures.spent, figures.received);
  // DIP-STEW-119 D-1: the share of the shown period gone by, from figures already on the page.
  const share = period ? periodShare(period, todayIn(timeZone)) : 1;
  return (
    <Card>
      <Text variant="section" level={2}>
        {HOME_TEXT.categories}
      </Text>
      {spending.length === 0 ? (
        <Text tone="mid">{PERIOD_TEXT.noPlan}</Text>
      ) : (
        spending.map((row, index) => {
          // A Money in row fills toward its plan and is never "over" (DIP-STEW-149 D-3).
          const income = row.kind === 'income';
          const over = !income && row.spent > row.planned;
          // Pace colour and its label (DIP-STEW-119 D-1 to D-3); Money in rows have their own pace (STEW-153).
          const look = rowPaceLook(income, row.planned, row.spent, share);
          const amounts = income
            ? HOME_TEXT.receivedOf(money(row.spent), money(row.planned))
            : HOME_TEXT.spentOf(money(row.spent), money(row.planned));
          return (
            <View key={row.key} style={{ gap: 6 }}>
              {income && spending[index - 1]?.kind !== 'income' ? (
                <Text variant="small" tone="mid">
                  {HOME_TEXT.moneyIn}
                </Text>
              ) : null}
              <View style={{ ...ROW, justifyContent: 'space-between' }}>
                <Text>{row.name}</Text>
                <Text tone={over ? 'warn' : 'ink'}>{amounts}</Text>
              </View>
              <Bar
                share={usedShare(row.planned, row.spent)}
                track="track"
                fill={look ? look.bar : over ? 'warnBar' : 'accent'}
                label={paceA11yLabel(row.name, amounts, look?.text ?? null)}
              />
              {look ? (
                <Text variant="small" tone={look.color}>
                  {look.text}
                </Text>
              ) : null}
            </View>
          );
        })
      )}
    </Card>
  );
}

/** "December" from a period's first day. */
function monthOnly(startDate: string): string {
  const date = new Date(`${startDate}T12:00:00`);
  return Number.isNaN(date.getTime()) ? startDate : date.toLocaleDateString(undefined, { month: 'long' });
}

/** A thin one-colour bar: share is from 0 to 1. */
function Bar({ share, track, fill, label }: { share: number; track: ColorToken; fill: ColorToken; label?: string }) {
  const colors = useThemeColors();
  return (
    <View
      accessible={label !== undefined}
      accessibilityLabel={label}
      style={{
        height: 6,
        borderRadius: 3,
        backgroundColor: colors[track],
        overflow: 'hidden',
      }}
    >
      <View
        style={{
          width: `${Math.round(share * 100)}%`,
          height: 6,
          borderRadius: 3,
          backgroundColor: colors[fill],
        }}
      />
    </View>
  );
}
