// Child home's body (S7.1; DIP-S7.1 D-3 to D-9), drawn inside My budget's ShellPage, so the
// family banner, the menu row and the footer stay where the shell puts them. Layout follows the
// KidHome mockup with the theme's tokens: the dark card with spending money and today's limit, the
// allowance rows, one goal, the two buttons and "Lately". The one write is the allowance row's
// "I got it" (S7.2 D-4), which marks the oldest expected entry received. Ask to buy opens the
// Ask to buy page (S7.4 D-3). Above "Lately", "Answers" lists the child's requests a parent answered
// in the last 7 days (DIP-S7.5 B-1); Lately says which parent approved a request expense (B-2).
// While the child's own budget has no month yet, Child home shows first setup's three steps instead
// (DIP-S6.5 D-3, FirstSetup), so a child can set up their own budget. Once set up, the top of Child
// home is what My budget shows for the month: left to spend and the Categories card with their bars
// (MonthSummary; owner, Dec 15), without the month picker or Edit plan. "Lately" reads "Recently".
import { Banner, Button, Card, HeaderBlock, Text, useThemeColors } from '@ohh/shared/ui';
import type { SupabaseClient } from '@supabase/supabase-js';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { addSpendingHref } from '../lib/add-spending';
import { ASK_TO_BUY_PATH } from '../lib/ask-to-buy';
import {
  allowanceLine,
  asChildHomeClient,
  CHILD_HOME_TEXT,
  loadChildHome,
  markReceived,
  money,
  type ChildHomeState,
  type Part,
} from '../lib/child-home';
import { loadHouseholdId } from '../lib/categories';
import { goalHref } from '../lib/goals';
import { formatSigned } from '../lib/money';
import { GoalBar } from './GoalBar';
import { CheckedEmpty } from './CheckedEmpty';
import { FirstSetup, type SetupMessage } from './FirstSetup';
import { CategoriesCard, LeftToSpendBlock } from './MonthSummary';
import { LoadProblem } from './LoadProblem';
import { usePageData } from '../lib/use-page-data';

export function ChildHome({
  supabase,
  onBudget,
  onRefreshReady,
}: {
  supabase: SupabaseClient;
  onBudget?: (budgetId: string | null) => void;
  /** Hands My budget this body's reload for pull down to refresh (DIP-STEW-139 D-1), or null when it goes. */
  onRefreshReady?: (refresh: (() => Promise<void>) | null) => void;
}) {
  const client = useMemo(() => asChildHomeClient(supabase), [supabase]);
  const router = useRouter();
  const colors = useThemeColors();
  const [marking, setMarking] = useState<string | null>(null);
  const [markFailed, setMarkFailed] = useState<string | null>(null);
  const [householdId, setHouseholdId] = useState<string | null>(null);
  // First setup's banner; "This month is set up." stays above Child home once setup is done.
  const [setupMessage, setSetupMessage] = useState<SetupMessage>(null);

  // STEW-156: the last read shows at once; it reads again quietly each time Home comes into view (D-9)
  // and on a return from the background, like the budget page.
  const { data: state, reload: load } = usePageData<ChildHomeState>('child-home', async () => loadChildHome(client));

  useEffect(() => {
    if (state === null) return;
    onBudget?.(state.status === 'ok' ? state.budget.id : state.status === 'setup' ? state.home.budget.id : null);
  }, [state, onBudget]);

  useFocusEffect(
    useCallback(() => {
      setSetupMessage(null);
      let active = true;
      void loadHouseholdId(supabase).then((id) => {
        if (active) setHouseholdId(id);
      });
      return () => {
        active = false;
      };
    }, [supabase]),
  );

  useEffect(() => {
    if (!onRefreshReady) return;
    onRefreshReady(load);
    return () => onRefreshReady(null);
  }, [onRefreshReady, load]);

  if (state === null) return <Text tone="mid">…</Text>;
  if (state.status === 'error') {
    return (
      <View style={{ gap: 12 }}>
        <LoadProblem fallback={CHILD_HOME_TEXT.loadFailed} onTryAgain={() => load()} />
      </View>
    );
  }
  // DIP-STEW-139 D-5: "no budget" shows only once a check reached the server with a good session.
  if (state.status === 'no-budget') return <CheckedEmpty text={CHILD_HOME_TEXT.noBudget} fallback={CHILD_HOME_TEXT.loadFailed} onTryAgain={() => load()} />;
  if (state.status === 'setup') {
    return (
      <FirstSetup
        key={state.home.budget.id}
        supabase={supabase}
        home={state.home}
        householdId={householdId}
        message={setupMessage}
        onMessage={setSetupMessage}
        onReload={load}
      />
    );
  }

  const { budget, today } = state;
  const cash = (amount: number) => money(amount, budget.currency);
  const retry = () => void load();
  const gotIt = async (entryId: string) => {
    setMarking(entryId);
    setMarkFailed(null);
    const done = await markReceived(client, entryId);
    setMarking(null);
    if (!done) setMarkFailed(entryId);
    await load();
  };

  return (
    <View style={{ gap: 12 }}>
      {setupMessage ? <Banner tone={setupMessage.ok ? 'notice' : 'error'} title={setupMessage.text} /> : null}
      <PartOr part={state.month} onRetry={retry}>
        {(figures) => (
          <View style={{ gap: 12 }}>
            <LeftToSpendBlock figures={figures} />
            <CategoriesCard figures={figures} />
          </View>
        )}
      </PartOr>
      <HeaderBlock>
        <Text variant="small" tone="soft">
          {CHILD_HOME_TEXT.spendingMoney}
        </Text>
        <PartOr part={state.spending} onDark onRetry={retry}>
          {(amount) =>
            amount === null ? (
              <Text variant="lead" tone="onDark">
                {CHILD_HOME_TEXT.noSpendingAccount}
              </Text>
            ) : (
              <Text variant="hero" tone="onDark" level={1}>
                {cash(amount)}
              </Text>
            )
          }
        </PartOr>
        <PartOr part={state.limit} onDark onRetry={retry}>
          {(limit) =>
            limit === null ? null : (
              <View style={{ gap: 6 }}>
                {limit.reached ? (
                  <Text variant="bodySmall" tone="onDark">
                    {CHILD_HOME_TEXT.limitUsed(cash(limit.limit))}
                  </Text>
                ) : (
                  <Text variant="bodySmall" tone="onDark">
                    {CHILD_HOME_TEXT.canSpendBefore}
                    <Text variant="bodySmall" tone="accent">
                      {CHILD_HOME_TEXT.canSpendAmount(cash(limit.left))}
                    </Text>
                    {CHILD_HOME_TEXT.canSpendAfter}
                  </Text>
                )}
                <View
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                  style={{ height: 6, borderRadius: 3, backgroundColor: colors.track, overflow: 'hidden' }}
                >
                  <View
                    style={{ width: `${Math.round(limit.share * 100)}%`, height: 6, borderRadius: 3, backgroundColor: colors.accent }}
                  />
                </View>
                <Text variant="small" tone="soft">
                  {CHILD_HOME_TEXT.usedToday(cash(limit.used), cash(limit.limit))}
                </Text>
              </View>
            )
          }
        </PartOr>
      </HeaderBlock>

      <PartOr part={state.allowance} onRetry={retry}>
        {(rows) =>
          rows.length === 0 ? null : (
            <View style={{ gap: 12 }}>
              {rows.map((row) => (
                <Card key={row.id}>
                  <Text variant="lead" tone="ink">
                    {CHILD_HOME_TEXT.allowance(cash(row.amount))}
                  </Text>
                  <Text variant="small" tone={row.status.kind === 'received' ? 'good' : row.status.kind === 'expected' ? 'accentInk' : 'muted'}>
                    {allowanceLine(row.status, today)}
                  </Text>
                  {row.entryId === null ? null : (
                    <Button
                      label={CHILD_HOME_TEXT.gotIt}
                      variant="accent"
                      disabled={marking !== null}
                      onPress={() => {
                        if (row.entryId !== null) void gotIt(row.entryId);
                      }}
                    />
                  )}
                  {row.entryId !== null && markFailed === row.entryId ? (
                    <Text variant="small" tone="warn">
                      {CHILD_HOME_TEXT.markFailed}
                    </Text>
                  ) : null}
                </Card>
              ))}
            </View>
          )
        }
      </PartOr>

      <PartOr part={state.goal} onRetry={retry}>
        {(goal) =>
          goal === null ? null : (
            <Pressable accessibilityRole="button" onPress={() => router.push(goalHref(goal.id))}>
              <Card>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                  <View style={{ flexShrink: 1 }}>
                    <Text variant="lead" tone="ink">
                      {goal.name}
                    </Text>
                  </View>
                  <Text variant="lead" tone="mid">
                    {CHILD_HOME_TEXT.goalShare(goal.percent)}
                  </Text>
                </View>
                <GoalBar share={goal.percent / 100} />
                <Text variant="small">{CHILD_HOME_TEXT.savedOf(cash(goal.saved), cash(goal.target))}</Text>
              </Card>
            </Pressable>
          )
        }
      </PartOr>

      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Button label={CHILD_HOME_TEXT.spentMoney} onPress={() => router.push(addSpendingHref(budget.id))} />
        </View>
        <View style={{ flex: 1 }}>
          <Button label={CHILD_HOME_TEXT.askToBuy} variant="secondary" onPress={() => router.push(ASK_TO_BUY_PATH)} />
        </View>
      </View>

      {!state.answers.ok || state.answers.value.length > 0 ? (
        <View style={{ gap: 8 }}>
          <Text variant="section" level={2}>
            {CHILD_HOME_TEXT.answers}
          </Text>
          <PartOr part={state.answers} onRetry={retry}>
            {(rows) => (
              <Card>
                <View style={{ gap: 8 }}>
                  {rows.map((row) => (
                    <Text key={row.id} tone={row.yes ? 'ink' : 'mid'}>
                      {row.text}
                    </Text>
                  ))}
                </View>
              </Card>
            )}
          </PartOr>
        </View>
      ) : null}

      <Text variant="section" level={2}>
        {CHILD_HOME_TEXT.lately}
      </Text>
      <PartOr part={state.lately} onRetry={retry}>
        {(rows) =>
          rows.length === 0 ? (
            <Text tone="mid">{CHILD_HOME_TEXT.noEntries}</Text>
          ) : (
            <View>
              {rows.map((row) => (
                <View
                  key={row.id}
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    paddingVertical: 9,
                    borderBottomWidth: 1,
                    borderBottomColor: colors.hair,
                  }}
                >
                  <View style={{ flexShrink: 1 }}>
                    <Text>{row.what}</Text>
                    <Text variant="small">{row.when}</Text>
                  </View>
                  <Text variant="lead" tone="ink">
                    {formatSigned(row.amount, budget.currency, row.moneyIn)}
                  </Text>
                </View>
              ))}
            </View>
          )
        }
      </PartOr>
    </View>
  );
}

/** A part of the page: its content, or its own "couldn't load" line with Try again (D-9). */
function PartOr<T>({
  part,
  onDark = false,
  onRetry,
  children,
}: {
  part: Part<T>;
  onDark?: boolean;
  onRetry: () => void;
  children: (value: T) => ReactNode;
}) {
  if (part.ok) return <>{children(part.value)}</>;
  return (
    <View style={{ gap: 8 }}>
      <Text variant="small" tone={onDark ? 'soft' : 'muted'}>
        {CHILD_HOME_TEXT.partFailed}
      </Text>
      <Pressable accessibilityRole="button" onPress={onRetry} style={{ minHeight: 44, justifyContent: 'center' }}>
        <Text variant="label" tone={onDark ? 'onDark' : 'mid'}>
          {CHILD_HOME_TEXT.tryAgain}
        </Text>
      </Pressable>
    </View>
  );
}
