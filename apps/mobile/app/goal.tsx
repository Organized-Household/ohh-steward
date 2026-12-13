import { Banner, Button, Card, Input, Screen, Text } from '@ohh/shared/ui';
import { Redirect, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';
import { Chip } from '../components/Chip';
import { GoalRing } from '../components/GoalBar';
import { SafeTop } from '../components/SafeTop';
import { TopRow } from '../components/TopRow';
import { formatDate } from '../lib/accounts';
import {
  asGoalsClient,
  GOAL_TEXT,
  goalsHref,
  GOALS_PATH,
  loadGoal,
  moveMoney,
  progress,
  progressLine,
  targetDateLine,
  type GoalDetail,
  type MoveDirection,
} from '../lib/goals';
import { formatMoney, formatSigned } from '../lib/money';
import { useAuth } from '../lib/session';

// One savings goal (S6.8 AC2 to AC4; DIP-S6.8 B-2, B-3, D-3): a ring of how much is saved, what's
// left or that it's reached, the date if there is one, and the latest money in and out. People who
// may edit the budget can put money in from one of its accounts or take money out to one; the phone
// refuses a take-out bigger than the goal first, and the database refuses it too.
type Message = { ok: boolean; text: string } | null;

const ROW = { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' } as const;

export default function GoalScreen() {
  const { config, client: supabase, state } = useAuth();
  const client = useMemo(() => (supabase ? asGoalsClient(supabase) : null), [supabase]);
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const id = typeof params.id === 'string' ? params.id : '';
  const [detail, setDetail] = useState<GoalDetail | null>(null);
  const [panel, setPanel] = useState<MoveDirection | null>(null);
  const [amount, setAmount] = useState('');
  const [accountId, setAccountId] = useState<string | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    if (!client) return;
    setDetail(await loadGoal(client, id));
  }, [client, id]);

  useFocusEffect(
    useCallback(() => {
      if (state.status !== 'signed-in') return;
      void reload();
    }, [reload, state.status]),
  );

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading' || detail === null) return <Screen state="loading" />;

  if (detail.status !== 'ok') {
    return (
      <SafeTop>
        <Screen>
          <TopRow title={GOAL_TEXT.goalTitle} fallback={GOALS_PATH} />
          {detail.status === 'unavailable' ? (
            <Text>{GOAL_TEXT.unavailable}</Text>
          ) : (
            <>
              <Banner tone="error" title={GOAL_TEXT.loadFailed} />
              <Button label={GOAL_TEXT.tryAgain} variant="secondary" onPress={() => void reload()} />
            </>
          )}
        </Screen>
      </SafeTop>
    );
  }

  const { goal, accounts, history, canEdit } = detail;
  const money = (value: number) => formatMoney(value, goal.currency);
  const p = progress(goal.balance, goal.target);
  // The account chosen, else the main spending account, else the first (B-2).
  const chosen = accounts.find((a) => a.id === accountId) ?? accounts[0] ?? null;

  function open(direction: MoveDirection) {
    setPanel(direction);
    setAmount('');
    setAccountId(null);
    setMessage(null);
  }

  async function save() {
    if (!client || busy || !panel) return;
    setBusy(true);
    setMessage(null);
    const result = await moveMoney(client, goal, chosen?.id ?? null, amount, panel);
    if (result.ok) {
      setPanel(null);
      setAmount('');
      await reload();
    }
    setMessage({ ok: result.ok, text: result.message });
    setBusy(false);
  }

  return (
    <SafeTop>
      <Screen>
        <TopRow title={GOAL_TEXT.goalTitle} fallback={goalsHref(goal.budgetId)} />
        <Card>
          <View style={{ gap: 8, alignItems: 'center' }}>
            <GoalRing share={p.share} />
            <Text variant="title" level={2} align="center">
              {money(goal.balance)}
            </Text>
            <Text tone="mid" align="center">
              {GOAL_TEXT.of(money(goal.target))}
            </Text>
            <Text variant="label" align="center">
              {goal.name}
            </Text>
            <Text tone={p.reached ? 'accentInk' : 'ink'} align="center">
              {progressLine(goal)}
            </Text>
            {goal.targetDate ? (
              <Text tone="mid" align="center">
                {targetDateLine(goal.targetDate)}
              </Text>
            ) : null}
          </View>
        </Card>

        {message ? <Banner tone={message.ok ? 'notice' : 'error'} title={message.text} /> : null}

        {canEdit && accounts.length === 0 ? <Text tone="mid">{GOAL_TEXT.noAccount}</Text> : null}
        {canEdit && accounts.length > 0 && panel === null ? (
          <View style={ROW}>
            <Button label={GOAL_TEXT.putIn} onPress={() => open('in')} />
            <Button label={GOAL_TEXT.takeOut} variant="secondary" onPress={() => open('out')} />
          </View>
        ) : null}
        {canEdit && panel !== null ? (
          <Card>
            <View style={{ gap: 12 }}>
              <Text variant="section" level={2}>
                {panel === 'in' ? GOAL_TEXT.putInTitle : GOAL_TEXT.takeOutTitle}
              </Text>
              <Input
                id="goal-move-amount"
                label={GOAL_TEXT.amountLabel(goal.currency)}
                keyboard="decimal-pad"
                maxLength={12}
                value={amount}
                onChangeText={(text) => {
                  setAmount(text);
                  setMessage(null);
                }}
              />
              <Text variant="label">{panel === 'in' ? GOAL_TEXT.from : GOAL_TEXT.to}</Text>
              <View style={ROW}>
                {accounts.map((a) => (
                  <Chip
                    key={a.id}
                    label={`${a.name} · ${money(a.balance)}`}
                    selected={chosen?.id === a.id}
                    onPress={() => setAccountId(a.id)}
                  />
                ))}
              </View>
              <View style={ROW}>
                <Button label={busy ? GOAL_TEXT.saving : GOAL_TEXT.save} onPress={() => void save()} disabled={busy} />
                <Button label={GOAL_TEXT.cancel} variant="secondary" disabled={busy} onPress={() => setPanel(null)} />
              </View>
            </View>
          </Card>
        ) : null}

        <Text tone="mid">{GOAL_TEXT.ownAccount}</Text>

        <Text variant="section" level={2}>
          {GOAL_TEXT.history}
        </Text>
        <Card>
          <View style={{ gap: 12 }}>
            {history.map((entry) => (
              <View key={entry.id} style={{ ...ROW, justifyContent: 'space-between' }}>
                <View style={{ flexShrink: 1 }}>
                  <Text>{entry.description}</Text>
                  <Text variant="small">{formatDate(entry.occurredOn)}</Text>
                </View>
                <Text tone={entry.moneyIn ? 'ink' : 'mid'}>{formatSigned(entry.amount, goal.currency, entry.moneyIn)}</Text>
              </View>
            ))}
            <View>
              <Text>{GOAL_TEXT.started}</Text>
              <Text variant="small">{formatDate(goal.createdAt)}</Text>
            </View>
          </View>
        </Card>
      </Screen>
    </SafeTop>
  );
}
