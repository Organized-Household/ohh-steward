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
import { Banner, Button, Text, useThemeColors } from '@ohh/shared/ui';
import type { SupabaseClient } from '@supabase/supabase-js';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import type { Budget } from '../lib/accounts';
import { loadHouseholdId } from '../lib/categories';
import {
  budgetLabel,
  HOME_TEXT,
  loadReceived,
  loadSpending,
  type Spending,
} from '../lib/home';
import {
  asPeriodsClient,
  linesFrom,
  loadBudgetHome,
  loadPlan,
  PERIOD_TEXT,
  periodLabel,
  planRows,
  savePlan,
  stepPeriod,
  typedFrom,
  type BudgetHome as Home,
  type LineInput,
  type PlanRow,
  type SaveResult,
} from '../lib/periods';
import { FirstSetup } from './FirstSetup';
import { PlanFields } from './PlanFields';
import { CheckedEmpty } from './CheckedEmpty';
import { LeftoverCard } from './LeftoverCard';
import { usePageData } from '../lib/use-page-data';
import { CategoriesCard, LeftToSpendBlock, type MonthFigures } from './MonthSummary';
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

  // STEW-156: the last read of the budget picked shows at once; it reads again quietly each time Home
  // comes into view (D-6) and on a return from the background. Not while the plan is being edited, so
  // nothing typed is lost.
  const { data: home, reload: readAgain } = usePageData<Home>(`home:${picked ?? ''}`, async () => loadBudgetHome(client, picked), !editing);

  // A new read shows the current month, unless another month was picked and is still there: that stays.
  useEffect(() => {
    if (home === null) return;
    setChosen((current) =>
      home.status !== 'ok'
        ? null
        : current !== null && current.id !== home.currentId && home.periods.some((p) => p.id === current.id)
          ? current
          : { id: home.currentId, lines: home.lines, spent: home.spent, received: home.received },
    );
    onShown?.('budget' in home ? home.budget : null);
  }, [home, onShown]);

  const reload = useCallback(async () => {
    await readAgain();
    setEditing(false);
    setPicking(false);
    setPickingBudget(false);
  }, [readAgain]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void loadHouseholdId(supabase).then((id) => {
        if (active) setHouseholdId(id);
      });
      return () => {
        active = false;
      };
    }, [supabase]),
  );

  // DIP-STEW-139 D-1: a pull reloads the budget shown, but leaves a plan being edited alone, so nothing
  // typed is lost.
  useEffect(() => {
    if (!onRefreshReady) return;
    onRefreshReady(async () => {
      if (editing) return;
      await readAgain();
    });
    return () => onRefreshReady(null);
  }, [onRefreshReady, editing, readAgain]);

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

  // --- First setup (S6.5 AC1; a finished step reopens, S6.9): FirstSetup ----------------------
  if (home.status === 'setup') {
    return (
      <FirstSetup
        key={home.budget.id}
        supabase={supabase}
        home={home}
        householdId={householdId}
        header={budgetPicker}
        message={message}
        onMessage={setMessage}
        onReload={() => reload()}
        onBusyChange={setBusy}
      />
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
  const month = period ? periodLabel(period.startDate) : '';
  const figures: MonthFigures = {
    currency: budget.currency,
    categories: home.categories,
    lines: shown.lines,
    spent: shown.spent,
    received: shown.received,
    period,
    timeZone: home.timeZone,
  };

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
      <LeftToSpendBlock
        figures={figures}
        top={
          <View style={{ ...ROW, justifyContent: 'space-between' }}>
            <Arrow glyph="‹" label={PERIOD_TEXT.previous} disabled={!older || busy} onPress={() => void choose(older)} />
            <Chip
              label={month}
              accessibilityLabel={`${PERIOD_TEXT.choosePeriod}, ${month}`}
              onPress={() => setPicking((open) => !open)}
            />
            <Arrow glyph="›" label={PERIOD_TEXT.next} disabled={!newer || busy} onPress={() => void choose(newer)} />
          </View>
        }
      />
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
        <CategoriesCard figures={figures} />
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
      {/* STEW-171: the budgets wrap across the screen instead of stacking. */}
      {open ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignSelf: 'stretch' }}>
          {budgets.map((b) => (
            <Button
              key={b.id}
              label={budgetLabel(b)}
              variant={b.id === shownId ? 'primary' : 'secondary'}
              onPress={() => onPick(b.id)}
            />
          ))}
        </View>
      ) : null}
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
