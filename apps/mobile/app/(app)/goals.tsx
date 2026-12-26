import { Badge, Banner, Button, Card, Text } from '@ohh/shared/ui';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Chip } from '../../components/Chip';
import { GoalBar } from '../../components/GoalBar';
import { ShellPage } from '../../components/ShellPage';
import { readBudgetParam } from '../../lib/add-spending';
import {
  asGoalsClient,
  GOAL_TEXT,
  goalHref,
  loadGoals,
  newGoalHref,
  progress,
  type Goal,
  type GoalsState,
} from '../../lib/goals';
import { budgetLabel } from '../../lib/home';
import { formatMoney } from '../../lib/money';
import { useAuth } from '../../lib/session';
import { usePageData } from '../../lib/use-page-data';
import { LoadProblem } from '../../components/LoadProblem';

// Savings goals (S6.8 AC1, AC3; DIP-S6.8 B-4, D-1). One budget's live goals: name, how much is saved
// of the target, a thin bar and a "Reached" badge; not reached first, then by name. A tap opens the
// goal. "New goal" shows only where the person may edit the budget.
export default function Goals() {
  const { config, client: supabase, state } = useAuth();
  const client = useMemo(() => (supabase ? asGoalsClient(supabase) : null), [supabase]);
  const router = useRouter();
  const params = useLocalSearchParams<{ budget?: string | string[]; deleted?: string | string[] }>();
  // STEW-199: the line the Goal screen sends after a delete ("Bike fund deleted. $15.00 moved back.").
  const deleted = typeof params.deleted === 'string' && params.deleted.length <= 200 ? params.deleted : null;
  const [budgetId, setBudgetId] = useState<string | null>(readBudgetParam(params.budget));
  const [picking, setPicking] = useState(false);

  // STEW-156: the last list for this budget shows at once; it reads again quietly each time the screen
  // comes into view, so a new goal or a move shows here.
  const { data: list, reload: load } = usePageData<GoalsState>(
    `goals:${budgetId ?? ''}`,
    async () => (client ? loadGoals(client, budgetId) : null),
    state.status === 'signed-in',
  );

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading' || list === null) return <ShellPage title={GOAL_TEXT.title} back="/home" state="loading" />;

  if (list.status !== 'ok') {
    return (
      <ShellPage title={GOAL_TEXT.title} back="/home" onRefresh={load}>
        {list.status === 'no-budget' ? <Text tone="mid">{GOAL_TEXT.noBudget}</Text> : null}
        {list.status === 'error' ? (
          <>
            <LoadProblem fallback={GOAL_TEXT.loadFailed} onTryAgain={() => load()} />
          </>
        ) : null}
      </ShellPage>
    );
  }

  const ok = list;

  function pickBudget(id: string) {
    setPicking(false);
    setBudgetId(id);
  }

  return (
    <ShellPage title={GOAL_TEXT.title} back="/home" onRefresh={load}>
      {deleted ? <Banner tone="notice" title={deleted} /> : null}
      <View style={{ gap: 8, alignItems: 'flex-start' }}>
        {ok.budgets.length > 1 ? (
          <Chip
            label={`${budgetLabel(ok.budget)} ⌄`}
            accessibilityLabel={`${GOAL_TEXT.chooseBudget}, ${budgetLabel(ok.budget)}`}
            selected={false}
            onPress={() => setPicking((open) => !open)}
          />
        ) : (
          <Text tone="mid">{budgetLabel(ok.budget)}</Text>
        )}
        {/* STEW-171: the budgets wrap across the screen instead of stacking. */}
        {picking ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignSelf: 'stretch' }}>
            {ok.budgets.map((b) => (
              <Chip key={b.id} label={budgetLabel(b)} selected={b.id === ok.budget.id} onPress={() => pickBudget(b.id)} />
            ))}
          </View>
        ) : null}
      </View>

      {ok.goals.length === 0 ? <Text tone="mid">{GOAL_TEXT.empty}</Text> : null}
      {ok.goals.map((goal) => (
        <GoalCard key={goal.id} goal={goal} onPress={() => router.push(goalHref(goal.id))} />
      ))}

      {ok.canEdit ? <Button label={GOAL_TEXT.newGoal} onPress={() => router.push(newGoalHref(ok.budget.id))} /> : null}
    </ShellPage>
  );
}

function GoalCard({ goal, onPress }: { goal: Goal; onPress: () => void }) {
  const p = progress(goal.balance, goal.target);
  const amounts = GOAL_TEXT.savedOf(formatMoney(goal.balance, goal.currency), formatMoney(goal.target, goal.currency));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${goal.name}, ${amounts}${p.reached ? `, ${GOAL_TEXT.reached}` : ''}`}
      onPress={onPress}
    >
      <Card>
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
            <View style={{ flexShrink: 1 }}>
              <Text variant="label">{goal.name}</Text>
            </View>
            {p.reached ? <Badge label={GOAL_TEXT.reached} tone="accent" /> : null}
          </View>
          <Text tone="mid">{amounts}</Text>
          <GoalBar share={p.share} />
        </View>
      </Card>
    </Pressable>
  );
}
