// STEW-199 D-4: Delete goal on the Goal screen: where the money goes, then the warning, then the confirm.
import { Banner, Button, Card, Text } from '@ohh/shared/ui';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Chip } from './Chip';
import type { Budget } from '../lib/accounts';
import {
  GOAL_DELETE_TEXT,
  deleteGoal,
  firstStep,
  loadDeletePreview,
  needsAccount,
  warningLines,
  type DeleteMode,
  type GoalDeleteClient,
  type GoalDeletePreview,
} from '../lib/goal-delete';
import type { MoveAccount } from '../lib/goals';
import { formatMoney } from '../lib/money';

const ROW = { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' } as const;

type Step = 'loading' | 'choose' | 'no_account' | 'confirm';

export function GoalDeletePanel({
  client,
  goalId,
  budget,
  currency,
  accounts,
  onCancel,
  onDeleted,
}: {
  client: GoalDeleteClient;
  goalId: string;
  budget: Budget;
  currency: string;
  accounts: MoveAccount[];
  onCancel: () => void;
  onDeleted: (preview: GoalDeletePreview) => void;
}) {
  const [preview, setPreview] = useState<GoalDeletePreview | null>(null);
  const [step, setStep] = useState<Step>('loading');
  const [mode, setMode] = useState<DeleteMode>('sources');
  const [accountId, setAccountId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const money = (n: number) => formatMoney(n, currency);

  useEffect(() => {
    let live = true;
    void loadDeletePreview(client, goalId).then((result) => {
      if (!live) return;
      if (!result.ok) {
        setMessage(result.message);
        return;
      }
      setPreview(result.preview);
      setStep(firstStep(result.preview));
    });
    return () => {
      live = false;
    };
  }, [client, goalId, reload]);

  const account = accounts.find((a) => a.id === accountId) ?? null;

  async function confirm() {
    if (!preview || busy) return;
    setBusy(true);
    const result = await deleteGoal(client, preview, mode, accountId);
    setBusy(false);
    if (result.status === 'ok') {
      onDeleted(preview);
    } else if (result.status === 'changed') {
      // Reviewer's condition 3: never move other amounts than the warning showed; look again.
      setMessage(result.message);
      setStep('loading');
      setReload((n) => n + 1);
    } else {
      setMessage(result.message);
    }
  }

  return (
    <Card>
      <View style={{ gap: 12 }}>
        {message ? <Banner tone="error" title={message} /> : null}
        {step === 'loading' || !preview ? (
          <>
            <Text tone="mid">{GOAL_DELETE_TEXT.loading}</Text>
            <Button label={GOAL_DELETE_TEXT.cancel} variant="secondary" onPress={onCancel} />
          </>
        ) : step === 'no_account' ? (
          <>
            <Text>{GOAL_DELETE_TEXT.noAccount(preview.name, money(preview.balance))}</Text>
            <Button label={GOAL_DELETE_TEXT.close} variant="secondary" onPress={onCancel} />
          </>
        ) : step === 'choose' ? (
          <>
            <Text variant="section" level={2}>
              {GOAL_DELETE_TEXT.question(money(preview.balance), preview.name)}
            </Text>
            <View style={ROW}>
              <Chip label={GOAL_DELETE_TEXT.backWhere} selected={mode === 'sources'} onPress={() => setMode('sources')} />
              <Chip label={GOAL_DELETE_TEXT.oneAccount} selected={mode === 'one'} onPress={() => setMode('one')} />
            </View>
            {mode === 'sources'
              ? preview.sources.map((s) => (
                  <Text key={s.accountId} tone="mid">
                    {`${money(s.amount)} to ${s.name}`}
                  </Text>
                ))
              : null}
            {needsAccount(preview, mode) ? (
              <>
                <Text variant="label">
                  {mode === 'one' ? GOAL_DELETE_TEXT.pickAccount : GOAL_DELETE_TEXT.restLine(money(preview.rest))}
                </Text>
                <View style={ROW}>
                  {accounts.map((a) => (
                    <Chip key={a.id} label={a.name} selected={accountId === a.id} onPress={() => setAccountId(a.id)} />
                  ))}
                </View>
              </>
            ) : null}
            <View style={ROW}>
              <Button
                label={GOAL_DELETE_TEXT.next}
                disabled={needsAccount(preview, mode) && !account}
                onPress={() => {
                  setMessage(null);
                  setStep('confirm');
                }}
              />
              <Button label={GOAL_DELETE_TEXT.cancel} variant="secondary" onPress={onCancel} />
            </View>
          </>
        ) : (
          <>
            <Text variant="section" level={2}>
              {GOAL_DELETE_TEXT.warningTitle(preview.name)}
            </Text>
            {warningLines(preview, budget, currency, mode, account).map((line) => (
              <Text key={line}>{line}</Text>
            ))}
            <View style={ROW}>
              <Button
                label={busy ? GOAL_DELETE_TEXT.deleting : GOAL_DELETE_TEXT.confirm(preview.name)}
                variant="danger"
                disabled={busy}
                onPress={() => void confirm()}
              />
              <Button label={GOAL_DELETE_TEXT.cancel} variant="secondary" disabled={busy} onPress={onCancel} />
            </View>
          </>
        )}
      </View>
    </Card>
  );
}
