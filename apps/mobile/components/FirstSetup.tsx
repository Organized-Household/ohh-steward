// First setup's three steps (S6.5 AC1; DIP-S6.5 D-3; a finished step reopens, S6.9, DIP-S6.9),
// shown for a budget with no period yet. Moved out of Home's body unchanged so Child home can show
// the same steps for a child's own budget. The database is the real gate: set_up_budget refuses
// what the rules don't allow. The banner's message lives with the caller, so "This month is set up."
// still shows once the month view takes over.
import { Banner, Button, Card, Text } from '@ohh/shared/ui';
import type { SupabaseClient } from '@supabase/supabase-js';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { ACCOUNTS_PATH, asAccountsClient } from '../lib/accounts';
import { addDefaultCategories, CATEGORY_TEXT, loadDefaultCategories, type DefaultCategoriesClient } from '../lib/categories';
import {
  asPeriodsClient,
  linesFrom,
  PERIOD_TEXT,
  planRows,
  setUpBudget,
  setupSteps,
  setupView,
  type LineInput,
  type PlanRow,
  type ReopenableStep,
  type SaveResult,
  type SetupHome,
} from '../lib/periods';
import { AddAccountForm } from './AddAccountForm';
import { CurrencyCard } from './CurrencyCard';
import { PlanFields } from './PlanFields';

export type SetupMessage = { ok: boolean; text: string } | null;

const ROW = { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' } as const;

/**
 * Give it `key={budget.id}`: a new budget starts with no step reopened and nothing typed. The
 * reopened step is kept in memory only, across reloads of the same budget (DIP-S6.9 D-2).
 */
export function FirstSetup({
  supabase,
  home,
  householdId,
  header,
  message,
  onMessage,
  onReload,
  onBusyChange,
}: {
  supabase: SupabaseClient;
  home: SetupHome;
  householdId: string | null;
  /** Shown above the title, such as Home's budget picker. */
  header?: ReactNode;
  message: SetupMessage;
  onMessage: (message: SetupMessage) => void;
  /** Reads the screen again (after a save, or when the screen was stale). */
  onReload: () => Promise<void>;
  /** Told when a save starts and ends, so the caller can hold its own controls (the budget picker). */
  onBusyChange?: (busy: boolean) => void;
}) {
  const client = useMemo(() => asPeriodsClient(supabase), [supabase]);
  const accounts = useMemo(() => asAccountsClient(supabase), [supabase]);
  const router = useRouter();
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [fieldError, setFieldError] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusyHere] = useState(false);
  const setBusy = (next: boolean) => {
    setBusyHere(next);
    onBusyChange?.(next);
  };
  const [reopened, setReopened] = useState<ReopenableStep | null>(null);
  // STEW-188: the starter names come from the database's default list; 'error' when it can't be read.
  const defaultsClient = useMemo(() => supabase as unknown as DefaultCategoriesClient, [supabase]);
  const [starter, setStarter] = useState<string[] | null | 'error'>(null);
  useEffect(() => {
    let active = true;
    void loadDefaultCategories(defaultsClient).then((defaults) => {
      if (active) setStarter(defaults && defaults.length > 0 ? defaults.map((d) => d.name) : 'error');
    });
    return () => {
      active = false;
    };
  }, [defaultsClient]);

  const banner = message ? <Banner tone={message.ok ? 'notice' : 'error'} title={message.text} /> : null;

  function onType(id: string, text: string) {
    setTyped((current) => ({ ...current, [id]: text }));
    setFieldError(null);
  }

  // Checks the boxes, then saves; on success runs done, on a stale screen reads it again.
  async function run(rows: readonly PlanRow[], call: (lines: LineInput[]) => Promise<SaveResult>, done: () => Promise<void>) {
    if (busy) return;
    const checked = linesFrom(rows, typed);
    if (!checked.ok) {
      setFieldError({ id: checked.categoryId, text: checked.message });
      return;
    }
    setBusy(true);
    onMessage(null);
    const result = await call(checked.lines);
    if (result.ok) await done();
    else if (result.reload) await onReload();
    onMessage({ ok: result.ok, text: result.message });
    setBusy(false);
  }

  const live = home.categories.filter((c) => !c.deleted);
  const steps = setupSteps({ liveCategories: live.length, hasAccount: home.hasAccount, isParent: home.isParent });
  const view = setupView(steps, reopened, home.isParent);
  const rows = planRows(live, new Map());
  const { budget } = home;
  const liveNames = [...live].sort((a, b) => a.name.localeCompare(b.name)).map((c) => c.name);

  async function useStarter() {
    if (busy || !Array.isArray(starter)) return;
    setBusy(true);
    onMessage(null);
    const result = await addDefaultCategories(defaultsClient);
    if (result.ok || result.reload) await onReload();
    onMessage({ ok: result.ok, text: result.message });
    setBusy(false);
  }

  // Closing a reopened step shows it Done again; the next step still comes from the data (B-3).
  const closeStep = <Button label={PERIOD_TEXT.closeStep} variant="secondary" onPress={() => setReopened(null)} />;

  return (
    <View style={{ gap: 16 }}>
      {header}
      <Text variant="section" level={2}>
        {PERIOD_TEXT.setupTitle}
      </Text>
      <Text tone="mid">{PERIOD_TEXT.setupHelp}</Text>
      {banner}
      {/* STEW-189: the owner sees the family's currency before any money goes in (DIP-STEW-189 D-6). */}
      <CurrencyCard supabase={supabase} onMessage={onMessage} onChanged={onReload} disabled={busy} refreshKey={home} />
      <Step
        number={1}
        title={PERIOD_TEXT.stepCategories}
        state={steps.categories}
        open={view.categories.open}
        onReopen={view.categories.canReopen ? () => setReopened('categories') : undefined}
      >
        {steps.categories === 'todo' ? (
          <View style={{ gap: 12 }}>
            {Array.isArray(starter) ? (
              <Text>{starter.join(', ')}</Text>
            ) : starter === 'error' ? (
              <Text tone="mid">{CATEGORY_TEXT.defaultsFailed}</Text>
            ) : null}
            <View style={ROW}>
              {Array.isArray(starter) ? (
                <Button label={PERIOD_TEXT.useStarter} onPress={() => void useStarter()} disabled={busy} />
              ) : null}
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
          <AddAccountForm client={accounts} householdId={householdId} budget={budget} onAdded={() => void onReload()} />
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
            onPress={() => void run(rows, (lines) => setUpBudget(client, budget.id, lines), () => onReload())}
          />
        </View>
      </Step>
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
