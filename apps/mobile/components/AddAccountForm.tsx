// First setup's account step (DIP-S6.5 D-3 step 2): the S6.7 add-account form (name, type, opening
// balance) for one budget. The checks and the insert are S6.7's addAccount, unchanged.
import { Banner, Button, Input, Text } from '@ohh/shared/ui';
import { useState } from 'react';
import { View } from 'react-native';
import {
  ACCOUNT_KINDS,
  ACCOUNT_NAME_MAX,
  ACCOUNT_TEXT,
  addAccount,
  KIND_LABELS,
  type AccountKind,
  type AccountsClient,
  type Budget,
} from '../lib/accounts';

const ROW = { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' } as const;

interface Props {
  client: AccountsClient;
  householdId: string | null;
  budget: Budget;
  onAdded: () => void;
}

export function AddAccountForm({ client, householdId, budget, onAdded }: Props) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<AccountKind>('account');
  const [opening, setOpening] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await addAccount(client, householdId, budget, { name, kind, opening });
    setBusy(false);
    if (result.ok) onAdded();
    else setError(result.message);
  }

  return (
    <View style={{ gap: 12 }}>
      <Input
        id={`setup-account-name-${budget.id}`}
        label={ACCOUNT_TEXT.nameLabel}
        maxLength={ACCOUNT_NAME_MAX * 2}
        value={name}
        onChangeText={(text) => {
          setName(text);
          setError(null);
        }}
      />
      <Text variant="label">{ACCOUNT_TEXT.typeLabel}</Text>
      <View style={ROW}>
        {ACCOUNT_KINDS.map((k) => (
          <Button key={k} label={KIND_LABELS[k]} variant={kind === k ? 'primary' : 'secondary'} onPress={() => setKind(k)} />
        ))}
      </View>
      <Input
        id={`setup-account-opening-${budget.id}`}
        label={ACCOUNT_TEXT.openingLabel(budget.currency)}
        keyboard="decimal-pad"
        maxLength={12}
        value={opening}
        onChangeText={(text) => {
          setOpening(text);
          setError(null);
        }}
      />
      {error ? <Banner tone="error" title={error} /> : null}
      <Button label={ACCOUNT_TEXT.add} onPress={() => void save()} disabled={busy} />
    </View>
  );
}
