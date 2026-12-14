// The amount boxes for a month's plan (DIP-S6.5 D-3 step 3, D-4 Edit plan): one per row, the budget's
// currency in each label, the total under them. Empty boxes count as 0. The checks live in
// lib/periods.ts (linesFrom); this only shows the boxes and the total. Money in rows come last,
// under "Money in", and stay out of the Planned total, which is planned spending (DIP-STEW-149 D-4).
import { Input, Text } from '@ohh/shared/ui';
import { View } from 'react-native';
import { HOME_TEXT } from '../lib/home';
import { formatMoney } from '../lib/money';
import { PERIOD_TEXT, typedTotal, type PlanRow } from '../lib/periods';

interface Props {
  rows: readonly PlanRow[];
  currency: string;
  typed: Readonly<Record<string, string>>;
  errorFor: string | null;
  error: string | null;
  onChange: (categoryId: string, text: string) => void;
}

export function PlanFields({ rows, currency, typed, errorFor, error, onChange }: Props) {
  return (
    <View style={{ gap: 12 }}>
      {rows.map((row, index) => (
        <View key={row.categoryId} style={{ gap: 12 }}>
          {row.kind === 'income' && rows[index - 1]?.kind !== 'income' ? (
            <Text variant="section" level={3}>
              {HOME_TEXT.moneyIn}
            </Text>
          ) : null}
          <Input
            id={`plan-${row.categoryId}`}
            label={PERIOD_TEXT.amountLabel(row.name, currency)}
            keyboard="decimal-pad"
            maxLength={12}
            value={typed[row.categoryId] ?? ''}
            error={errorFor === row.categoryId && error ? error : undefined}
            onChangeText={(text) => onChange(row.categoryId, text)}
          />
        </View>
      ))}
      <Text variant="lead" tone="ink">
        {PERIOD_TEXT.planned(formatMoney(typedTotal(rows, typed), currency))}
      </Text>
    </View>
  );
}
