// One account card (DIP-S6.7 D-2, D-4; pattern: Main cards): name, type, the current balance large,
// "Spending money" on a child's main spending account, "Archived" on an archived one. Pressing the
// card opens its detail. No fixed height, so the text grows with the phone's setting.
import { Badge, Card, Text } from '@ohh/shared/ui';
import { Pressable, View } from 'react-native';
import { ACCOUNT_TEXT, isSpendingMoney, KIND_LABELS, type Account } from '../lib/accounts';
import { formatMoney } from '../lib/money';

export function AccountCard({ account, onPress }: { account: Account; onPress: () => void }) {
  const balance = formatMoney(account.currentBalance, account.currency);
  const archived = account.archivedAt !== null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${account.name}, ${KIND_LABELS[account.kind]}, ${balance}${archived ? `, ${ACCOUNT_TEXT.archivedBadge}` : ''}`}
      onPress={onPress}
    >
      <Card>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
          <View style={{ flexShrink: 1 }}>
            <Text variant="lead" tone="ink">
              {account.name}
            </Text>
            <Text variant="small">{KIND_LABELS[account.kind]}</Text>
          </View>
          {isSpendingMoney(account) ? <Badge label={ACCOUNT_TEXT.spendingMoney} tone="accent" /> : null}
          {archived ? <Badge label={ACCOUNT_TEXT.archivedBadge} /> : null}
        </View>
        <Text variant="title" level={3}>
          {balance}
        </Text>
      </Card>
    </Pressable>
  );
}
