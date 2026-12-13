// Home's body for the person's own budget (S6.5 AC1–AC4; DIP-S6.5 B-1, D-3, D-4). With no period:
// first setup's three steps for someone who may edit, or a plain line for someone who may not.
// With a period: the period picker and that month's plan, with Edit plan where allowed. Spent,
// left to spend and the budget picker come with S6.2. The database is the real gate: ensure_period
// makes new months, set_up_budget and save_plan refuse what the rules don't allow.
import { Banner, Button, Card, Text } from '@ohh/shared/ui';
import type { SupabaseClient } from '@supabase/supabase-js';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { asAccountsClient } from '../lib/accounts';
import { addCategories, loadHouseholdId, STARTER_CATEGORIES } from '../lib/categories';
import { formatMoney } from '../lib/money';
import {
  asPeriodsClient,
  linesFrom,
  loadBudgetHome,
  loadPlan,
  PERIOD_TEXT,
  periodLabel,
  planRows,
  planTotal,
  savePlan,
  setUpBudget,
  setupSteps,
  stepPeriod,
  typedFrom,
  type BudgetHome as Home,
  type LineInput,
  type PlanRow,
  type SaveResult,
} from '../lib/periods';
import { AddAccountForm } from './AddAccountForm';
import { PlanFields } from './PlanFields';

type Message = { ok: boolean; text: string } | null;

const ROW = { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' } as const;

export function BudgetHome({ supabase }: { supabase: SupabaseClient }) {
  const client = useMemo(() => asPeriodsClient(supabase), [supabase]);
  const accounts = useMemo(() => asAccountsClient(supabase), [supabase]);
  const router = useRouter();
  const [home, setHome] = useState<Home | null>(null);
  const [householdId, setHouseholdId] = useState<string | null>(null);
  const [chosen, setChosen] = useState<{ id: string; lines: Map<string, number> } | null>(null);
  const [picking, setPicking] = useState(false);
  const [editing, setEditing] = useState(false);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [fieldError, setFieldError] = useState<{ id: string; text: string } | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    const result = await loadBudgetHome(client);
    setHome(result);
    setChosen(result.status === 'ok' ? { id: result.currentId, lines: result.lines } : null);
    setEditing(false);
    setPicking(false);
  }, [client]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void loadBudgetHome(client).then((result) => {
        if (!active) return;
        setHome(result);
        setChosen(result.status === 'ok' ? { id: result.currentId, lines: result.lines } : null);
      });
      void loadHouseholdId(supabase).then((id) => {
        if (active) setHouseholdId(id);
      });
      return () => {
        active = false;
      };
    }, [client, supabase]),
  );

  const banner = message ? <Banner tone={message.ok ? 'notice' : 'error'} title={message.text} /> : null;

  if (home === null) return <Text tone="mid">…</Text>;
  if (home.status === 'error') {
    return (
      <View style={{ gap: 12 }}>
        <Banner tone="error" title={PERIOD_TEXT.loadFailed} />
        <Button label={PERIOD_TEXT.tryAgain} variant="secondary" onPress={() => void reload()} />
      </View>
    );
  }
  if (home.status === 'no-budget') return <Text tone="mid">{PERIOD_TEXT.noBudget}</Text>;
  if (home.status === 'not-set-up') return <Text tone="mid">{PERIOD_TEXT.notSetUp}</Text>;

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

  // --- First setup (AC1) ---------------------------------------------------------------------
  if (home.status === 'setup') {
    const live = home.categories.filter((c) => !c.deleted);
    const steps = setupSteps({ liveCategories: live.length, hasAccount: home.hasAccount, isParent: home.isParent });
    const rows = planRows(live, new Map());
    const { budget } = home;

    async function useStarter() {
      if (busy || !householdId) return;
      setBusy(true);
      setMessage(null);
      const result = await addCategories(supabase, householdId, STARTER_CATEGORIES, [], true);
      if (result.ok || result.reload) await reload();
      setMessage({ ok: result.ok, text: result.message });
      setBusy(false);
    }

    return (
      <View style={{ gap: 16 }}>
        <Text variant="section" level={2}>
          {PERIOD_TEXT.setupTitle}
        </Text>
        <Text tone="mid">{PERIOD_TEXT.setupHelp}</Text>
        {banner}
        <Step number={1} title={PERIOD_TEXT.stepCategories} state={steps.categories}>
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
          ) : null}
        </Step>
        <Step number={2} title={PERIOD_TEXT.stepAccount} state={steps.account}>
          {steps.account === 'todo' ? (
            <View style={{ gap: 12 }}>
              <Text tone="mid">{PERIOD_TEXT.addAccountHelp}</Text>
              <AddAccountForm client={accounts} householdId={householdId} budget={budget} onAdded={() => void reload()} />
            </View>
          ) : null}
        </Step>
        <Step number={3} title={PERIOD_TEXT.stepAmounts} state={steps.amounts}>
          {steps.amounts === 'todo' ? (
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
                onPress={() => void run(rows, (lines) => setUpBudget(client, budget.id, lines), reload)}
              />
            </View>
          ) : null}
        </Step>
      </View>
    );
  }

  // --- A month and its plan (AC2, AC3, AC4) ---------------------------------------------------
  const { budget, periods } = home;
  const shown = chosen ?? { id: home.currentId, lines: home.lines };
  const period = periods.find((p) => p.id === shown.id) ?? periods[0];
  const rows = planRows(home.categories, shown.lines);
  // Edit plan offers the live categories only; a deleted one keeps its old line until S6.3's rules.
  const liveIds = new Set(home.categories.filter((c) => !c.deleted).map((c) => c.id));
  const liveRows = rows.filter((r) => liveIds.has(r.categoryId));
  const older = stepPeriod(periods, shown.id, -1);
  const newer = stepPeriod(periods, shown.id, 1);

  async function choose(id: string | null) {
    if (!id || busy) return;
    setBusy(true);
    setMessage(null);
    const lines = await loadPlan(client, id);
    if (lines) setChosen({ id, lines });
    else setMessage({ ok: false, text: PERIOD_TEXT.loadFailed });
    setPicking(false);
    setEditing(false);
    setBusy(false);
  }

  const label = period ? periodLabel(period.startDate) : '';

  return (
    <View style={{ gap: 16 }}>
      <View style={{ ...ROW, justifyContent: 'space-between' }}>
        <Arrow glyph="‹" label={PERIOD_TEXT.previous} disabled={!older || busy} onPress={() => void choose(older)} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${PERIOD_TEXT.choosePeriod}, ${label}`}
          onPress={() => setPicking((open) => !open)}
          style={{ minHeight: 44, justifyContent: 'center', flexShrink: 1 }}
        >
          <Text variant="lead" tone="ink" align="center">
            {label}
          </Text>
        </Pressable>
        <Arrow glyph="›" label={PERIOD_TEXT.next} disabled={!newer || busy} onPress={() => void choose(newer)} />
      </View>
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
      <Text variant="section" level={2}>
        {PERIOD_TEXT.plan}
      </Text>
      {editing ? (
        <View style={{ gap: 12 }}>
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
                    if (lines) setChosen({ id: shown.id, lines });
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
          {shown.lines.size === 0 ? (
            <Text tone="mid">{PERIOD_TEXT.noPlan}</Text>
          ) : (
            rows
              .filter((row) => row.amount !== null)
              .map((row) => (
                <View key={row.categoryId} style={{ ...ROW, justifyContent: 'space-between' }}>
                  <Text>{row.name}</Text>
                  <Text tone="ink">{formatMoney(row.amount ?? 0, budget.currency)}</Text>
                </View>
              ))
          )}
          <Text variant="lead" tone="ink">
            {PERIOD_TEXT.planned(formatMoney(planTotal(shown.lines), budget.currency))}
          </Text>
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

function Step({ number, title, state, children }: { number: number; title: string; state: string; children: ReactNode }) {
  return (
    <Card>
      <View style={{ ...ROW, justifyContent: 'space-between' }}>
        <Text variant="lead" tone={state === 'waiting' ? 'mid' : 'ink'}>{`${number}. ${title}`}</Text>
        {state === 'done' ? <Text tone="mid">{PERIOD_TEXT.done}</Text> : null}
      </View>
      {state === 'done' || state === 'waiting' ? null : children}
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
      <Text variant="title" tone="ink">
        {glyph}
      </Text>
    </Pressable>
  );
}
