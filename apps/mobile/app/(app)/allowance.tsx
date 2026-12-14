import { Banner, Button, Card, Text } from '@ohh/shared/ui';
import { Redirect, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { ShellPage } from '../../components/ShellPage';
import {
  ALLOWANCE_TEXT,
  allowanceChildHref,
  asAllowanceClient,
  loadAllowanceList,
  scheduleLine,
  type AllowanceListState,
} from '../../lib/allowance';
import { useAuth } from '../../lib/session';

// Allowance and limits (S7.2 AC1, AC4; DIP-S7.2 D-1). Each child with their allowance line. A child
// of 18 or more who signs in manages their own money, so their row is greyed and opens nothing; the
// database refuses those changes anyway. A tap opens the child's allowance.
export default function Allowance() {
  const { config, client: supabase, state } = useAuth();
  const client = useMemo(() => (supabase ? asAllowanceClient(supabase) : null), [supabase]);
  const router = useRouter();
  const [list, setList] = useState<AllowanceListState | null>(null);

  const load = useCallback(async () => {
    if (!client) return;
    setList(await loadAllowanceList(client));
  }, [client]);

  // Read again each time the screen comes into view, so a saved allowance shows here.
  useFocusEffect(
    useCallback(() => {
      if (state.status !== 'signed-in') return;
      void load();
    }, [load, state.status]),
  );

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading' || list === null) return <ShellPage title={ALLOWANCE_TEXT.title} back="/home" state="loading" />;

  if (list.status !== 'ok') {
    return (
      <ShellPage title={ALLOWANCE_TEXT.title} back="/home">
        <Banner tone="error" title={ALLOWANCE_TEXT.loadFailed} />
        <Button label={ALLOWANCE_TEXT.tryAgain} variant="secondary" onPress={() => void load()} />
      </ShellPage>
    );
  }

  return (
    <ShellPage title={ALLOWANCE_TEXT.title} back="/home">
      {list.children.length === 0 ? (
        <Text tone="mid">{ALLOWANCE_TEXT.noChildren}</Text>
      ) : (
        <Text tone="mid">{ALLOWANCE_TEXT.intro}</Text>
      )}
      {list.children.map((child) => {
        const line = child.canEdit ? scheduleLine(child.schedule, child.currency) : ALLOWANCE_TEXT.grownUp;
        const body = (
          <Card>
            <View style={{ gap: 4, opacity: child.canEdit ? 1 : 0.55 }}>
              <Text variant="label">{child.name}</Text>
              <Text variant="small" tone="mid">
                {line}
              </Text>
            </View>
          </Card>
        );
        return child.canEdit ? (
          <Pressable
            key={child.budgetId}
            accessibilityRole="button"
            accessibilityLabel={`${child.name}, ${line}`}
            onPress={() => router.push(allowanceChildHref(child.budgetId))}
          >
            {body}
          </Pressable>
        ) : (
          <View key={child.budgetId} accessibilityLabel={`${child.name}, ${line}`}>
            {body}
          </View>
        );
      })}
    </ShellPage>
  );
}
