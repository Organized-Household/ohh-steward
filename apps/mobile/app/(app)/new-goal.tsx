import { Banner, Button, Input, Text } from '@ohh/shared/ui';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { CalendarPicker, DateField } from '../../components/CalendarPicker';
import { LoadProblem } from '../../components/LoadProblem';
import { ShellPage } from '../../components/ShellPage';
import { ACCOUNT_NAME_MAX } from '../../lib/accounts';
import { readBudgetParam } from '../../lib/add-spending';
import {
  addGoal,
  addMonths,
  asGoalsClient,
  GOAL_TEXT,
  goalHref,
  goalsHref,
  GOALS_PATH,
  loadNewGoal,
  longDate,
  type NewGoalState,
} from '../../lib/goals';
import { useAuth } from '../../lib/session';

// New goal (S6.8 AC1; DIP-S6.8 D-2): a name, a target and an optional date. "Add a date" starts a
// month from today and opens a calendar (STEW-162) that never goes before today. Saving adds the
// goal with nothing in it yet and opens it.
export default function NewGoal() {
  const { config, client: supabase, state } = useAuth();
  const client = useMemo(() => (supabase ? asGoalsClient(supabase) : null), [supabase]);
  const router = useRouter();
  const params = useLocalSearchParams<{ budget?: string | string[] }>();
  const budgetId = readBudgetParam(params.budget);
  const [form, setForm] = useState<NewGoalState | null>(null);
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [date, setDate] = useState<string | null>(null);
  const [pickingDate, setPickingDate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // DIP-STEW-139 D-4: New goal gains Try again.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!client || state.status !== 'signed-in') return;
    let active = true;
    void loadNewGoal(client, budgetId).then((result) => {
      if (active) setForm(result);
    });
    return () => {
      active = false;
    };
  }, [client, budgetId, state.status, attempt]);

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading' || form === null) return <ShellPage title={GOAL_TEXT.newGoal} back={GOALS_PATH} state="loading" />;

  if (form.status !== 'ok') {
    return (
      <ShellPage title={GOAL_TEXT.newGoal} back={GOALS_PATH}>
        {form.status === 'not-allowed' ? <Text>{GOAL_TEXT.cantAdd}</Text> : <LoadProblem fallback={GOAL_TEXT.loadFailed} onTryAgain={() => setAttempt((n) => n + 1)} />}
      </ShellPage>
    );
  }

  const ok = form;

  async function save() {
    if (!client || busy) return;
    setBusy(true);
    setError(null);
    const result = await addGoal(client, ok.householdId, ok.budget, { name, target, date });
    setBusy(false);
    if (result.ok) router.replace(goalHref(result.id));
    else setError(result.message);
  }

  return (
    <ShellPage title={GOAL_TEXT.newGoal} back={goalsHref(ok.budget.id)}>
      <Input
        id="new-goal-name"
        label={GOAL_TEXT.nameLabel}
        maxLength={ACCOUNT_NAME_MAX * 2}
        value={name}
        onChangeText={(text) => {
          setName(text);
          setError(null);
        }}
      />
      <Input
        id="new-goal-target"
        label={GOAL_TEXT.targetLabel(ok.budget.currency)}
        keyboard="decimal-pad"
        maxLength={12}
        value={target}
        onChangeText={(text) => {
          setTarget(text);
          setError(null);
        }}
      />
      <Text variant="label">{GOAL_TEXT.dateLabel}</Text>
      {date === null ? (
        <Button label={GOAL_TEXT.addDate} variant="secondary" onPress={() => {
            setDate(addMonths(ok.today, 1));
            setPickingDate(true);
          }}
        />
      ) : (
        <View style={{ gap: 8 }}>
          <DateField label={GOAL_TEXT.dateLabel} shown={longDate(date)} open={pickingDate} onToggle={() => setPickingDate((o) => !o)}>
            <CalendarPicker
              value={date}
              min={ok.today}
              today={ok.today}
              onChange={(picked) => {
                setDate(picked);
                setPickingDate(false);
              }}
            />
          </DateField>
          <Button label={GOAL_TEXT.removeDate} variant="secondary" onPress={() => setDate(null)} />
        </View>
      )}
      {error ? <Banner tone="error" title={error} /> : null}
      <Button label={busy ? GOAL_TEXT.saving : GOAL_TEXT.save} onPress={() => void save()} disabled={busy} />
    </ShellPage>
  );
}
