// The amount boxes for a month's plan (DIP-S6.5 D-3 step 3, D-4 Edit plan): one per row, the budget's
// currency in each label, the total under them. Empty boxes count as 0. The checks live in
// lib/periods.ts (linesFrom); this only shows the boxes and the total.
import { Input, Text } from '@ohh/shared/ui';
import { View } from 'react-native';
import { formatMoney, parseAmount } from '../lib/money';
import { PERIOD_TEXT, type PlanRow } from '../lib/periods';

interface Props {
  rows: readonly PlanRow[];
  currency: string;
  typed: Readonly<Record<string, string>>;
  errorFor: string | null;
  error: string | null;
  onChange: (categoryId: string, text: string) => void;
}

/** The total of what is typed so far; boxes that can't be read yet count as 0. */
export function typedTotal(rows: readonly PlanRow[], typed: Readonly<Record<string, string>>): number {
  let cents = 0;
  for (const row of rows) {
    const parsed = parseAmount(typed[row.categoryId] ?? '', true);
    if (parsed.ok) cents += Math.round(parsed.value * 100);
  }
  return cents / 100;
}

export function PlanFields({ rows, currency, typed, errorFor, error, onChange }: Props) {
  return (
    <View style={{ gap: 12 }}>
      {rows.map((row) => (
        <Input
          key={row.categoryId}
          id={`plan-${row.categoryId}`}
          label={PERIOD_TEXT.amountLabel(row.name, currency)}
          keyboard="decimal-pad"
          maxLength={12}
          value={typed[row.categoryId] ?? ''}
          error={errorFor === row.categoryId && error ? error : undefined}
          onChangeText={(text) => onChange(row.categoryId, text)}
        />
      ))}
      <Text variant="lead" tone="ink">
        {PERIOD_TEXT.planned(formatMoney(typedTotal(rows, typed), currency))}
      </Text>
    </View>
  );
}
