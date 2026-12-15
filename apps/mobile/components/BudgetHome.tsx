// Home's body (S6.5 AC1–AC4, S6.2; DIP-S6.5 B-1, D-3, D-4; DIP-S6.2 D-2 to D-6). Home shows one
// budget, picked with the chip under the title row from every budget the person may see (the pick
// is kept in memory only). With no period: first setup's three steps for someone who may edit, or a
// plain line for someone who may not; a finished step can be tapped to open it again (S6.9,
// DIP-S6.9). With a period: the dark block with left to spend for the
// month, the month picker, the Categories card with each
// category's spending against its plan, and Edit plan where allowed. The database is the real gate:
// ensure_period makes new months, set_up_budget and save_plan refuse what the rules don't allow,
// and period_spending returns only what the person may read. The request card (S7.5) sits above this
// body, on Home itself, under the notice cards.
import type { ColorToken } from '@ohh/shared';
import { Banner, Button, Card, HeaderBlock, Text, useThemeColors } from '@ohh/shared/ui';
import type { SupabaseClient } from '@supabase/supabase-js';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { ACCOUNTS_PATH, asAccountsClient, type Budget } from '../lib/accounts';
import { addCategories, loadHouseholdId, STARTER_CATEGORIES } from '../lib/categories';
import {
  budgetLabel,
  categoryRows,
  daysToGo,
  HOME_TEXT,
  leftToSpend,
  loadReceived,
  loadSpending,
  plannedSpending,
  todayIn,
  totalSpent,
  usedShare,
  type Spending,
} from '../lib/home';
import { formatMoney } from '../lib/money';
import { PACE_BAR_COLOR, PACE_COLOR, PACE_TEXT, paceA11yLabel, paceOf, periodShare } from '../lib/pace';
import {
  asPeriodsClient,
  linesFrom,
  loadBudgetHome,
  loadPlan,
  PERIOD_TEXT,
  periodLabel,
  planRows,
  savePlan,
  setUpBudget,
  setupSteps,
  setupView,
  stepPeriod,
  typedFrom,
  type BudgetHome as Home,
  type LineInput,
  type PlanRow,
  type ReopenableStep,
  type SaveResult,
} from '../lib/periods';
import { AddAccountForm } from './AddAccountForm';
import { PlanFields } from './PlanFields';
import { CheckedEmpty } from './CheckedEmpty';
import { LeftoverCard } from './LeftoverCard';
import { LoadProblem } from './LoadProblem';

type Message = { ok: boolean; text: string } | null;

const ROW = { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' } as const;

type Shown = { id: string; lines: Map<string, number>; spent: Spending; received: Spending };

export function BudgetHome({
  supabase,
  onShown,
  onRefreshReady,
}: {
  supabase: SupabaseClient;
  onShown?: (budget: Budget | null) => void;
  /** Hands My budget this body's reload for pull down to refresh (DIP-STEW-139 D-1), or null when it goes. */
  onRefreshReady?: (refresh: (() => Promise<void>) | null) => void;
}) {
  const client = useMemo(() => asPeriodsClient(supabase), [supabase]);
  const accounts = useMemo(() => asAccountsClient(supabase), [supabase]);
  const router = useRouter();
  const [home, setHome] = useState<Home | null>(null);
  const [householdId, setHouseholdId] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Shown | null>(null);
  const [picking, setPicking] = useState(false);
  const [pickingBudget, setPickingBudget] = useState(false);
  const [editing, setEditing] = useState(false);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [fieldError, setFieldError] = useState<{ id: string; text: string } | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);
  // The finished setup step opened again (DIP-S6.9 D-2); in memory only, kept across reloads.
  const [reopened, setReopened] = useState<ReopenableStep | null>(null);

  const show = useCallback(
    (result: Home) => {
      setHome(result);
      setChosen(
        result.status === 'ok'
          ? { id: result.currentId, lines: result.lines, spent: result.spent, received: result.received }
          : null,
      );
      onShown?.('budget' in result ? result.budget : null);
    },
    [onShown],
  );

  const reload = useCallback(
    async (budgetId: string | null = picked) => {
      const result = await loadBudgetHome(client, budgetId);
      show(result);
      setEditing(false);
      setPicking(false);
      setPickingBudget(false);
    },
    [client, picked, show],
  );

  // Read again each time Home comes into view (D-6), for the budget picked.
  useFocusEffect(
    useCallback(() => {
      let active = true;
      void loadBudgetHome(client, picked).then((result) => {
        if (active) show(result);
      });
      void loadHouseholdId(supabase).then((id) => {
        if (active) setHouseholdId(id);
      });
      return () => {
        active = false;
      };
    }, [client, supabase, picked, show]),
  );

  // DIP-STEW-139 D-1: a pull reloads the budget shown, but leaves a plan being edited alone, so nothing
  // typed is lost.
  useEffect(() => {
    if (!onRefreshReady) return;
    onRefreshReady(async () => {
      if (editing) return;
      show(await loadBudgetHome(client, picked));
    });
    return () => onRefreshReady(null);
  }, [onRefreshReady, editing, client, picked, show]);

  const banner = message ? <Banner tone={message.ok ? 'notice' : 'error'} title={message.text} /> : null;

  if (home === null) return <Text tone="mid">…</Text>;
  if (home.status === 'error') {
    return (
      <View style={{ gap: 12 }}>
        <LoadProblem fallback={HOME_TEXT.loadFailed} onTryAgain={() => reload()} />
      </View>
    );
  }
  // DIP-STEW-139 D-5: "no budget" shows only once a check reached the server with a good session.
  if (home.status === 'no-budget') return <CheckedEmpty text={PERIOD_TEXT.noBudget} fallback={HOME_TEXT.loadFailed} onTryAgain={() => reload()} />;

  function pickBudget(id: string) {
    if (busy) return;
    setPickingBudget(false);
    setMessage(null);
    setReopened(null);
    setPicked(id);
  }

  // The budget chip and its list (D-2); a person with one budget sees no chip.
  const budgetPicker = (
    <BudgetPicker
      budgets={home.budgets}
      shownId={home.budget.id}
      open={pickingBudget}
      onToggle={() => setPickingBudget((open) => !open)}
      onPick={pickBudget}
    />
  );

  if (home.status === 'not-set-up') {
    return (
      <View style={{ gap: 16 }}>
        {budgetPicker}
        <Text tone="mid">{PERIOD_TEXT.notSetUp}</Text>
      </View>
    );
  }

  function startTyping(rows: readonly PlanRow[]) {
    setTyped(typedFrom(rows));
    setFieldError(null);
    setMessage(null);
  }

  function onType(id: string, text: string) {
    setTyped((current) => ({ ...current, [id]: text }));
    setFieldError(null);
  }

  // Checks the boxes, then saves; on success runs done, on a stale screen reads Home again.
  async function run(rows: readonly PlanRow[], call: (lines: LineInput[]) => Promise<SaveResult>, done: () => Promise<void>) {
    if (busy) return;
    const checked = linesFrom(rows, typed);
    if (!checked.ok) {
      setFieldError({ id: checked.categoryId, text: checked.message });
      return;
    }
    setBusy(true);
    setMessage(null);
    const result = await call(checked.lines);
    if (result.ok) await done();
    else if (result.reload) await reload();
    setMessage({ ok: result.ok, text: result.message });
    setBusy(false);
  }

  // --- First setup (S6.5 AC1; a finished step reopens, S6.9) -----------------------------------
  if (home.status === 'setup') {
    const live = home.categories.filter((c) => !c.deleted);
    const steps = setupSteps({ liveCategories: live.length, hasAccount: home.hasAccount, isParent: home.isParent });
    const view = setupView(steps, reopened, home.isParent);
    const rows = planRows(live, new Map());
    const { budget } = home;
    const liveNames = [...live].sort((a, b) => a.name.localeCompare(b.name)).map((c) => c.name);

    async function useStarter() {
      if (busy || !householdId) return;
      setBusy(true);
      setMessage(null);
      const result = await addCategories(supabase, householdId, STARTER_CATEGORIES, [], true);
      if (result.ok || result.reload) await reload();
      setMessage({ ok: result.ok, text: result.message });
      setBusy(false);
    }

    // Closing a reopened step shows it Done again; the next step still comes from the data (B-3).
    const closeStep = <Button label={PERIOD_TEXT.closeStep} variant="secondary" onPress={() => setReopened(null)} />;

    return (
      <View style={{ gap: 16 }}>
        {budgetPicker}
        <Text variant="section" level={2}>
          {PERIOD_TEXT.setupTitle}
        </Text>
        <Text tone="mid">{PERIOD_TEXT.setupHelp}</Text>
        {banner}
        <Step
          number={1}
          title={PERIOD_TEXT.stepCategories}
          state={steps.categories}
          open={view.categories.open}
          onReopen={view.categories.canReopen ? () => setReopened('categories') : undefined}
        >
          {steps.categories === 'todo' ? (
            <View style={{ gap: 12 }}>
              <Text>{STARTER_CATEGORIES.join(', ')}</Text>
              <View style={ROW}>
                <Button label={PERIOD_TEXT.useStarter} onPress={() => void useStarter()} disabled={busy} />
                <Button label={PERIOD_TEXT.editCategories} variant="secondary" onPress={() => router.push('/categories')} />
              </View>
            </View>
          ) : steps.categories === 'ask-parent' ? (
            <Text tone="mid">{PERIOD_TEXT.askParent}</Text>
          ) : (
            <View style={{ gap: 12 }}>
              <Text>{liveNames.join(', ')}</Text>
              <View style={ROW}>
                <Button label={PERIOD_TEXT.editCategories} variant="secondary" onPress={() => router.push('/categories')} />
                {closeStep}
              </View>
            </View>
          )}
        </Step>
        <Step
          number={2}
          title={PERIOD_TEXT.stepAccount}
          state={steps.account}
          open={view.account.open}
          onReopen={view.account.canReopen ? () => setReopened('account') : undefined}
        >
          <View style={{ gap: 12 }}>
            {steps.account === 'done' ? <Text>{PERIOD_TEXT.inBudget(home.accountNames)}</Text> : null}
            <Text tone="mid">{PERIOD_TEXT.addAccountHelp}</Text>
            <AddAccountForm client={accounts} householdId={householdId} budget={budget} onAdded={() => void reload()} />
            {steps.account === 'done' ? (
              <View style={ROW}>
                <Button label={PERIOD_TEXT.editAccounts} variant="secondary" onPress={() => router.push(ACCOUNTS_PATH)} />
                {closeStep}
              </View>
            ) : null}
          </View>
        </Step>
        <Step number={3} title={PERIOD_TEXT.stepAmounts} state={steps.amounts} open={view.amounts.open}>
          <View style={{ gap: 12 }}>
            <Text tone="mid">{PERIOD_TEXT.amountsHelp}</Text>
            <PlanFields
              rows={rows}
              currency={budget.currency}
              typed={typed}
              errorFor={fieldError?.id ?? null}
              error={fieldError?.text ?? null}
              onChange={onType}
            />
            <Button
              label={PERIOD_TEXT.start}
              disabled={busy}
              onPress={() => void run(rows, (lines) => setUpBudget(client, budget.id, lines), () => reload())}
            />
          </View>
        </Step>
      </View>
    );
  }

  // --- A month: left to spend, its categories and its plan (S6.5 AC2–AC4, S6.2) ---------------
  const { budget, periods } = home;
  const shown = chosen ?? { id: home.currentId, lines: home.lines, spent: home.spent, received: home.received };
  const period = periods.find((p) => p.id === shown.id) ?? periods[0];
  const rows = planRows(home.categories, shown.lines);
  // Edit plan offers the live categories only; a deleted one keeps its old line until S6.3's rules.
  const liveIds = new Set(home.categories.filter((c) => !c.deleted).map((c) => c.id));
  const liveRows = rows.filter((r) => liveIds.has(r.categoryId));
  const older = stepPeriod(periods, shown.id, -1);
  const newer = stepPeriod(periods, shown.id, 1);
  // Left to spend counts Money out only: a Money in line is expected income (DIP-STEW-149 D-3).
  const planned = plannedSpending(home.categories, shown.lines);
  const spent = totalSpent(shown.spent);
  const left = leftToSpend(planned, spent);
  const money = (amount: number) => formatMoney(amount, budget.currency);
  const days = period ? daysToGo(period, todayIn(home.timeZone)) : null;
  const month = period ? periodLabel(period.startDate) : '';
  const monthName = period ? monthOnly(period.startDate) : '';
  const ofLine =
    days === null
      ? HOME_TEXT.ofMonth(money(planned), monthName)
      : `${HOME_TEXT.ofThisMonth(money(planned))} · ${days === 0 ? HOME_TEXT.lastDay : HOME_TEXT.daysToGo(days)}`;
  const spending = categoryRows(home.categories, shown.lines, shown.spent, shown.received);
  // DIP-STEW-119 D-1: the share of the shown period gone by, from figures already on the page.
  const share = period ? periodShare(period, todayIn(home.timeZone)) : 1;

  async function choose(id: string | null) {
    if (!id || busy) return;
    setBusy(true);
    setMessage(null);
    const [lines, used, received] = await Promise.all([loadPlan(client, id), loadSpending(client, id), loadReceived(client, id)]);
    if (lines && used && received) setChosen({ id, lines, spent: used, received });
    else setMessage({ ok: false, text: HOME_TEXT.loadFailed });
    setPicking(false);
    setEditing(false);
    setBusy(false);
  }

  return (
    <View style={{ gap: 16 }}>
      <HeaderBlock>
        <View style={{ ...ROW, justifyContent: 'space-between' }}>
          <Arrow glyph="‹" label={PERIOD_TEXT.previous} disabled={!older || busy} onPress={() => void choose(older)} />
          <Chip
            label={month}
            accessibilityLabel={`${PERIOD_TEXT.choosePeriod}, ${month}`}
            onPress={() => setPicking((open) => !open)}
          />
          <Arrow glyph="›" label={PERIOD_TEXT.next} disabled={!newer || busy} onPress={() => void choose(newer)} />
        </View>
        <Text variant="small" tone="soft">
          {HOME_TEXT.leftToSpend}
        </Text>
        <Text variant="hero" tone="onDark" level={1}>
          {left.over ? HOME_TEXT.over(money(left.amount)) : money(left.amount)}
        </Text>
        <Text variant="small" tone="soft">
          {ofLine}
        </Text>
        <Bar share={usedShare(planned, spent)} track="mid" fill="accent" />
      </HeaderBlock>
      {budgetPicker}
      {picking ? (
        <View style={{ gap: 8 }}>
          {periods.map((p) => (
            <Button
              key={p.id}
              label={periodLabel(p.startDate)}
              variant={p.id === shown.id ? 'primary' : 'secondary'}
              onPress={() => void choose(p.id)}
            />
          ))}
        </View>
      ) : null}
      {banner}
      {/* DIP-STEW-120 D-2: last month's leftover, offered to someone who can edit this budget. */}
      {budget.canEdit && !editing ? (
        <LeftoverCard
          supabase={supabase}
          budget={budget}
          periods={periods}
          categories={home.categories}
          timeZone={home.timeZone}
        />
      ) : null}
      {editing ? (
        <View style={{ gap: 12 }}>
          <Text variant="section" level={2}>
            {PERIOD_TEXT.plan}
          </Text>
          <PlanFields
            rows={liveRows}
            currency={budget.currency}
            typed={typed}
            errorFor={fieldError?.id ?? null}
            error={fieldError?.text ?? null}
            onChange={onType}
          />
          <View style={ROW}>
            <Button
              label={PERIOD_TEXT.save}
              disabled={busy}
              onPress={() =>
                void run(
                  liveRows,
                  (lines) => savePlan(client, shown.id, lines),
                  async () => {
                    const lines = await loadPlan(client, shown.id);
                    if (lines) setChosen({ ...shown, lines });
                    setEditing(false);
                  },
                )
              }
            />
            <Button label={PERIOD_TEXT.cancel} variant="secondary" onPress={() => setEditing(false)} />
          </View>
        </View>
      ) : (
        <Card>
          <Text variant="section" level={2}>
            {HOME_TEXT.categories}
          </Text>
          {spending.length === 0 ? (
            <Text tone="mid">{PERIOD_TEXT.noPlan}</Text>
          ) : (
            spending.map((row, index) => {
              // A Money in row fills toward its plan and is never "over" (DIP-STEW-149 D-3).
              const income = row.kind === 'income';
              const over = !income && row.spent > row.planned;
              // Pace colour and its label, Money out rows only (DIP-STEW-119 D-1 to D-3).
              const pace = income ? null : paceOf(row.planned, row.spent, share);
              const amounts = income
                ? HOME_TEXT.receivedOf(money(row.spent), money(row.planned))
                : HOME_TEXT.spentOf(money(row.spent), money(row.planned));
              return (
                <View key={row.key} style={{ gap: 6 }}>
                  {income && spending[index - 1]?.kind !== 'income' ? (
                    <Text variant="small" tone="mid">
                      {HOME_TEXT.moneyIn}
                    </Text>
                  ) : null}
                  <View style={{ ...ROW, justifyContent: 'space-between' }}>
                    <Text>{row.name}</Text>
                    <Text tone={over ? 'warn' : 'ink'}>{amounts}</Text>
                  </View>
                  <Bar
                    share={usedShare(row.planned, row.spent)}
                    track="track"
                    fill={pace ? PACE_BAR_COLOR[pace] : over ? 'warnBar' : 'accent'}
                    label={paceA11yLabel(row.name, amounts, pace)}
                  />
                  {pace ? (
                    <Text variant="small" tone={PACE_COLOR[pace]}>
                      {PACE_TEXT[pace]}
                    </Text>
                  ) : null}
                </View>
              );
            })
          )}
        </Card>
      )}
      {budget.canEdit && !editing ? (
        <Button
          label={PERIOD_TEXT.editPlan}
          variant="secondary"
          disabled={busy}
          onPress={() => {
            startTyping(liveRows);
            setEditing(true);
          }}
        />
      ) : null}
    </View>
  );
}

/** "December" from a period's first day. */
function monthOnly(startDate: string): string {
  const date = new Date(`${startDate}T12:00:00`);
  return Number.isNaN(date.getTime()) ? startDate : date.toLocaleDateString(undefined, { month: 'long' });
}

function BudgetPicker({
  budgets,
  shownId,
  open,
  onToggle,
  onPick,
}: {
  budgets: readonly Budget[];
  shownId: string;
  open: boolean;
  onToggle: () => void;
  onPick: (id: string) => void;
}) {
  if (budgets.length < 2) return null;
  const shown = budgets.find((b) => b.id === shownId);
  const label = shown ? budgetLabel(shown) : HOME_TEXT.chooseBudget;
  return (
    <View style={{ gap: 8 }}>
      <View style={{ alignItems: 'flex-start' }}>
        <Chip label={label} accessibilityLabel={`${HOME_TEXT.chooseBudget}, ${label}`} onPress={onToggle} light />
      </View>
      {open
        ? budgets.map((b) => (
            <Button
              key={b.id}
              label={budgetLabel(b)}
              variant={b.id === shownId ? 'primary' : 'secondary'}
              onPress={() => onPick(b.id)}
            />
          ))
        : null}
    </View>
  );
}

function Chip({
  label,
  accessibilityLabel,
  onPress,
  light = false,
}: {
  label: string;
  accessibilityLabel: string;
  onPress: () => void;
  light?: boolean;
}) {
  const colors = useThemeColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={{
        minHeight: 44,
        flexShrink: 1,
        justifyContent: 'center',
        paddingHorizontal: 14,
        borderRadius: 22,
        borderWidth: 1,
        borderColor: light ? colors.line : colors.mid,
        backgroundColor: light ? colors.card : 'transparent',
      }}
    >
      <Text variant="label" tone={light ? 'ink' : 'onDark'} align="center">
        {`${label} ⌄`}
      </Text>
    </Pressable>
  );
}

/** A thin one-colour bar: share is from 0 to 1. */
function Bar({ share, track, fill, label }: { share: number; track: ColorToken; fill: ColorToken; label?: string }) {
  const colors = useThemeColors();
  return (
    <View
      accessible={label !== undefined}
      accessibilityLabel={label}
      style={{ height: 6, borderRadius: 3, backgroundColor: colors[track], overflow: 'hidden' }}
    >
      <View style={{ width: `${Math.round(share * 100)}%`, height: 6, borderRadius: 3, backgroundColor: colors[fill] }} />
    </View>
  );
}

// One first-setup card. Its content shows only when `open` (a step to do, or a Done step reopened).
// With `onReopen`, a Done card's title row is one button that opens it again (DIP-S6.9 D-1).
function Step({
  number,
  title,
  state,
  open,
  onReopen,
  children,
}: {
  number: number;
  title: string;
  state: string;
  open: boolean;
  onReopen?: () => void;
  children: ReactNode;
}) {
  const heading = `${number}. ${title}`;
  const row =
    state === 'done' && onReopen ? (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={PERIOD_TEXT.reopenLabel(title)}
        onPress={onReopen}
        style={{ ...ROW, justifyContent: 'space-between', minHeight: 44 }}
      >
        <Text variant="lead">{heading}</Text>
        <Text tone="mid">{PERIOD_TEXT.doneChange}</Text>
      </Pressable>
    ) : (
      <View style={{ ...ROW, justifyContent: 'space-between' }}>
        <Text variant="lead" tone={state === 'waiting' ? 'mid' : 'ink'}>
          {heading}
        </Text>
        {state === 'done' ? <Text tone="mid">{PERIOD_TEXT.done}</Text> : null}
      </View>
    );
  return (
    <Card>
      {row}
      {open ? children : null}
    </Card>
  );
}

function Arrow({ glyph, label, disabled, onPress }: { glyph: string; label: string; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.4 : 1 }}
    >
      <Text variant="title" tone="onDark">
        {glyph}
      </Text>
    </Pressable>
  );
}
