import { Button, Card, Text } from '@ohh/shared/ui';
import { Redirect } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { BudgetResetSection } from '../../components/BudgetResetSection';
import { LoadProblem } from '../../components/LoadProblem';
import { ShellPage } from '../../components/ShellPage';
import { useShell } from '../../components/ShellProvider';
import type { BudgetResetClient } from '../../lib/budget-reset';
import { DO_OVER_PATH, DO_OVER_TEXT, loadDoOver, openStep, stepHeading, stepState, type DoOverClient, type DoOverLoad } from '../../lib/do-over';
import { hiddenForPlan } from '../../lib/menu';
import { useAuth } from '../../lib/session';
import { usePageData } from '../../lib/use-page-data';

// STEW-201 Household do-over (DIP-STEW-201 D-2, D-5; B-1 (a), B-3 (a)). The owner walks every budget through
// STEW-200's reset in order: children, other adults (they reset their own), the Household budget, then the
// owner's own. Only the first step that isn't done can be opened; each reset shows its warning first.
export default function DoOver() {
  const { config, client, state } = useAuth();
  const { data: shell } = useShell();
  const [checking, setChecking] = useState(false);
  const { data, reload } = usePageData<DoOverLoad>(
    'do-over',
    async () => (client ? loadDoOver(client as unknown as DoOverClient) : null),
    state.status === 'signed-in',
  );

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (hiddenForPlan(DO_OVER_PATH, shell.plan)) return <Redirect href="/home" />;
  if (state.status === 'loading' || data === null) return <ShellPage title={DO_OVER_TEXT.title} back="/household" state="loading" />;
  if (data.status !== 'ok') {
    return (
      <ShellPage title={DO_OVER_TEXT.title} back="/household" onRefresh={reload}>
        {data.status === 'not-owner' ? (
          <Text tone="mid">{DO_OVER_TEXT.ownerOnly}</Text>
        ) : (
          <LoadProblem fallback={DO_OVER_TEXT.loadFailed} onTryAgain={() => reload()} />
        )}
      </ShellPage>
    );
  }

  const status = data.value;
  const total = status.steps.length;
  const open = openStep(status);
  const step = open === null ? undefined : status.steps[open];

  async function checkAgain() {
    setChecking(true);
    await reload();
    setChecking(false);
  }

  return (
    <ShellPage title={DO_OVER_TEXT.title} back="/household" onRefresh={reload}>
      <Text tone="mid">{DO_OVER_TEXT.intro}</Text>
      <Card>
        <View style={{ gap: 8 }}>
          {status.steps.map((s, i) => (
            <View key={s.budgetId} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
              <Text>{`${DO_OVER_TEXT.step(i + 1, total)}: ${s.kind === 'owner' ? 'You' : s.name}`}</Text>
              <Text tone="mid">{stepState(status, i)}</Text>
            </View>
          ))}
        </View>
      </Card>
      {open === null || step === undefined ? (
        <Text variant="section" level={2}>
          {DO_OVER_TEXT.allDone}
        </Text>
      ) : step.kind === 'adult' ? (
        <Card>
          <View style={{ gap: 12 }}>
            <Text variant="label">{stepHeading(step, open, total)}</Text>
            <Text>{DO_OVER_TEXT.adultBody(step.name)}</Text>
            <View style={{ flexDirection: 'row' }}>
              <Button
                label={checking ? DO_OVER_TEXT.checking : DO_OVER_TEXT.checkAgain}
                variant="secondary"
                disabled={checking}
                onPress={() => void checkAgain()}
              />
            </View>
          </View>
        </Card>
      ) : (
        <BudgetResetSection
          key={step.budgetId}
          client={client as unknown as BudgetResetClient}
          budgetId={step.budgetId}
          currency={step.currency}
          reloadKey={status}
          onChanged={() => void reload()}
          household={step.kind === 'household'}
          allowUndo={false}
          heading={stepHeading(step, open, total)}
        />
      )}
    </ShellPage>
  );
}
