import { sizes } from '@ohh/shared';
import { Banner, Button, Card, Input, Screen, Text, useThemeColors } from '@ohh/shared/ui';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Chip } from '../components/Chip';
import { SafeTop } from '../components/SafeTop';
import { TopRow } from '../components/TopRow';
import { ACCOUNTS_PATH } from '../lib/accounts';
import { readBudgetParam, readEntryParam } from '../lib/add-spending';
import { budgetLabel } from '../lib/home';
import { formatMoney } from '../lib/money';
import { useAuth } from '../lib/session';
import {
  accountsFor,
  addEntry,
  asEntryClient,
  budgetChipLabel,
  changeEntry,
  currencySymbol,
  dateLabel,
  defaultAccount,
  DESCRIPTION_MAX,
  ENTRY_TEXT,
  loadForm,
  readForm,
  setEntryDeleted,
  startingInput,
  stepDate,
  type Direction,
  type FormField,
  type FormInput,
  type FormState,
} from '../lib/transactions';

// Add spending, and edit one entry (S6.3; DIP-S6.3 D-1 to D-6; pattern: AddSpending). "+" opens it
// with the budget being looked at; `?entry=<id>` opens one entry to change (B-2). Who added and who
// changed the entry is recorded by the database, never sent from here.
const ROW = { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' } as const;

type OkState = Extract<FormState, { status: 'ok' }>;

export default function AddSpending() {
  const { config, client: supabase, state } = useAuth();
  const client = useMemo(() => (supabase ? asEntryClient(supabase) : null), [supabase]);
  const router = useRouter();
  const params = useLocalSearchParams<{ budget?: string | string[]; entry?: string | string[] }>();
  const budgetParam = readBudgetParam(params.budget);
  const entryParam = readEntryParam(params.entry);
  const [form, setForm] = useState<FormState | null>(null);
  const [budgetId, setBudgetId] = useState<string | null>(null);
  const [input, setInput] = useState<FormInput | null>(null);
  const [pickingBudget, setPickingBudget] = useState(false);
  const [pickingAccount, setPickingAccount] = useState(false);
  const [fieldError, setFieldError] = useState<{ field: FormField; message: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const load = useCallback(async () => {
    if (!client) return;
    const result = await loadForm(client, { budgetId: budgetParam, entryId: entryParam });
    setForm(result);
    if (result.status !== 'ok') return;
    setBudgetId(result.budget.id);
    setInput(startingInput(accountsFor(result.accounts, result.budget.id), result.categories, result.today, result.entry));
  }, [client, budgetParam, entryParam]);

  useEffect(() => {
    if (state.status !== 'signed-in') return;
    void load();
  }, [load, state.status]);

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading' || form === null) return <Screen state="loading" />;

  const title = entryParam ? ENTRY_TEXT.editTitle : ENTRY_TEXT.addTitle;

  if (form.status !== 'ok' || input === null) {
    return (
      <SafeTop>
        <Screen>
          <TopRow title={title} fallback="/home" />
          {form.status === 'unavailable' ? <Text>{ENTRY_TEXT.unavailable}</Text> : null}
          {form.status === 'deleted' ? <Text>{ENTRY_TEXT.deleted}</Text> : null}
          {form.status === 'no-budget' ? <Text>{ENTRY_TEXT.noBudget}</Text> : null}
          {form.status === 'error' ? (
            <>
              <Banner tone="error" title={ENTRY_TEXT.loadFailed} />
              <Button label={ENTRY_TEXT.tryAgain} variant="secondary" onPress={() => void load()} />
            </>
          ) : null}
        </Screen>
      </SafeTop>
    );
  }

  const ok = form;
  const budget = ok.budgets.find((b) => b.id === budgetId) ?? ok.budget;
  const offered = accountsFor(ok.accounts, budget.id);
  const account = offered.find((a) => a.id === input.accountId) ?? null;

  if (ok.readOnly && ok.entry) {
    return (
      <SafeTop>
        <Screen>
          <TopRow title={title} fallback="/home" />
          <Text tone="mid">{ENTRY_TEXT.readOnly}</Text>
          <ReadOnlyEntry state={ok} currency={budget.currency} />
        </Screen>
      </SafeTop>
    );
  }

  function change(next: Partial<FormInput>) {
    setInput((current) => (current ? { ...current, ...next } : current));
    setFieldError(null);
    setMessage(null);
  }

  function pickBudget(id: string) {
    setBudgetId(id);
    setPickingBudget(false);
    setPickingAccount(false);
    change({ accountId: defaultAccount(accountsFor(ok.accounts, id)) });
  }

  async function save() {
    if (!client || !input || busy) return;
    const checked = readForm(input);
    if (!checked.ok) {
      setFieldError({ field: checked.field, message: checked.message });
      return;
    }
    const chosen = offered.find((a) => a.id === checked.draft.accountId);
    if (!chosen) {
      setFieldError({ field: 'account', message: ENTRY_TEXT.pickAccount });
      return;
    }
    setBusy(true);
    setMessage(null);
    const result = ok.entry
      ? await changeEntry(client, ok.entry.id, checked.draft)
      : await addEntry(client, chosen, checked.draft);
    setBusy(false);
    if (result.ok) {
      if (router.canGoBack()) router.back();
      else router.replace('/home');
      return;
    }
    setMessage(result.message);
    if (result.reload) await load();
  }

  // Delete (S6.4 AC2; DIP-S6.4 B-4, D-4): only on an entry the person may change, after a confirm.
  async function remove() {
    if (!client || !ok.entry || busy) return;
    setBusy(true);
    setMessage(null);
    const result = await setEntryDeleted(client, ok.entry.id, true);
    setBusy(false);
    if (result.ok) {
      if (router.canGoBack()) router.back();
      else router.replace('/transactions');
      return;
    }
    setConfirmingDelete(false);
    setMessage(result.message);
  }

  const moneyIn = input.direction === 'income';
  const entryAccountGone = ok.entry !== null && input.accountId === null;
  const entryCategoryGone = ok.entry !== null && ok.entry.categoryId !== null && input.categoryId === null;

  return (
    <SafeTop>
      <Screen>
        <TopRow title={title} fallback="/home" />
        <View style={{ gap: 8, alignItems: 'flex-start' }}>
          {ok.budgets.length > 1 && !ok.entry ? (
            <Chip
              label={`${budgetChipLabel(budget, input.occurredOn)} ⌄`}
              accessibilityLabel={`${ENTRY_TEXT.chooseBudget}, ${budgetLabel(budget)}`}
              selected={false}
              onPress={() => setPickingBudget((open) => !open)}
            />
          ) : (
            <Text tone="mid">{budgetChipLabel(budget, input.occurredOn)}</Text>
          )}
          {pickingBudget
            ? ok.budgets.map((b) => (
                <Chip key={b.id} label={budgetLabel(b)} selected={b.id === budget.id} onPress={() => pickBudget(b.id)} />
              ))
            : null}
        </View>

        <DirectionSwitch value={input.direction} onChange={(direction) => change({ direction })} />

        {offered.length === 0 && !ok.entry ? (
          <View style={{ gap: 8 }}>
            <Text>{ENTRY_TEXT.noAccount}</Text>
            <Button label={ENTRY_TEXT.openAccounts} variant="secondary" onPress={() => router.push(ACCOUNTS_PATH)} />
          </View>
        ) : (
          <>
            <Input
              id="entry-amount"
              label={ENTRY_TEXT.amount(currencySymbol(budget.currency))}
              keyboard="decimal-pad"
              value={input.amountText}
              onChangeText={(amountText) => change({ amountText })}
              error={fieldError?.field === 'amount' ? fieldError.message : undefined}
            />
            <Input
              id="entry-description"
              label={ENTRY_TEXT.whatWasIt}
              value={input.description}
              maxLength={DESCRIPTION_MAX}
              onChangeText={(description) => change({ description })}
              error={fieldError?.field === 'description' ? fieldError.message : undefined}
            />

            <Text variant="label">{ENTRY_TEXT.category}</Text>
            {entryCategoryGone ? <Text tone="mid">{ENTRY_TEXT.categoryRemoved}</Text> : null}
            <View style={ROW}>
              {ok.categories.map((c) => (
                <Chip key={c.id} label={c.name} selected={input.categoryId === c.id} onPress={() => change({ categoryId: c.id })} />
              ))}
              <Chip label={ENTRY_TEXT.noCategory} selected={input.categoryId === null} onPress={() => change({ categoryId: null })} />
            </View>

            <View style={{ flexDirection: 'row', gap: 12 }}>
              <Tile
                label={moneyIn ? ENTRY_TEXT.into : ENTRY_TEXT.paidFrom}
                value={account?.name ?? ENTRY_TEXT.pickAccount}
                onPress={() => setPickingAccount((open) => !open)}
              />
              <DateTile
                date={input.occurredOn}
                today={ok.today}
                onStep={(days) => change({ occurredOn: stepDate(input.occurredOn, days, ok.today) })}
              />
            </View>
            {entryAccountGone ? <Text tone="mid">{ENTRY_TEXT.accountRemoved}</Text> : null}
            {fieldError?.field === 'account' ? <Text tone="warn">{fieldError.message}</Text> : null}
            {pickingAccount ? (
              <View style={ROW}>
                {offered.map((a) => (
                  <Chip
                    key={a.id}
                    label={a.name}
                    selected={a.id === input.accountId}
                    onPress={() => {
                      change({ accountId: a.id });
                      setPickingAccount(false);
                    }}
                  />
                ))}
              </View>
            ) : null}

            {message ? <Banner tone="error" title={message} /> : null}
            <Button label={busy ? ENTRY_TEXT.saving : ENTRY_TEXT.save} disabled={busy} onPress={() => void save()} />
            {ok.entry && !confirmingDelete ? (
              <Button label={ENTRY_TEXT.delete} variant="secondary" disabled={busy} onPress={() => setConfirmingDelete(true)} />
            ) : null}
            {ok.entry && confirmingDelete ? (
              <Card>
                <View style={{ gap: 8 }}>
                  <Text>{ENTRY_TEXT.confirmDelete}</Text>
                  <Button
                    label={busy ? ENTRY_TEXT.deleting : ENTRY_TEXT.deleteYes}
                    variant="accent"
                    disabled={busy}
                    onPress={() => void remove()}
                  />
                  <Button label={ENTRY_TEXT.keep} variant="secondary" disabled={busy} onPress={() => setConfirmingDelete(false)} />
                </View>
              </Card>
            ) : null}
          </>
        )}
      </Screen>
    </SafeTop>
  );
}

function DirectionSwitch({ value, onChange }: { value: Direction; onChange: (value: Direction) => void }) {
  const colors = useThemeColors();
  const part = (direction: Direction, label: string) => {
    const selected = value === direction;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected }}
        onPress={() => onChange(direction)}
        style={{
          flex: 1,
          minHeight: sizes.minTouch,
          justifyContent: 'center',
          borderRadius: sizes.minTouch / 2,
          backgroundColor: selected ? colors.card : 'transparent',
        }}
      >
        <Text variant="label" tone={selected ? 'ink' : 'mid'} align="center">
          {label}
        </Text>
      </Pressable>
    );
  };
  return (
    <View style={{ flexDirection: 'row', padding: 4, borderRadius: sizes.minTouch / 2 + 4, backgroundColor: colors.track }}>
      {part('expense', ENTRY_TEXT.spent)}
      {part('income', ENTRY_TEXT.moneyIn)}
    </View>
  );
}

const TILE = { flex: 1, padding: 12, borderRadius: 12, borderWidth: 1, gap: 4 } as const;

function Tile({ label, value, onPress }: { label: string; value: string; onPress: () => void }) {
  const colors = useThemeColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${value}`}
      onPress={onPress}
      style={{ ...TILE, minHeight: sizes.minTouch, borderColor: colors.line, backgroundColor: colors.card }}
    >
      <Text variant="small" tone="mid">
        {label}
      </Text>
      <Text variant="label">{value}</Text>
    </Pressable>
  );
}

function DateTile({ date, today, onStep }: { date: string; today: string; onStep: (days: number) => void }) {
  const colors = useThemeColors();
  const atToday = date >= today;
  const arrow = (days: number, label: string, disabled: boolean) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => onStep(days)}
      style={{ width: sizes.minTouch, height: sizes.minTouch, alignItems: 'center', justifyContent: 'center' }}
    >
      {days < 0 ? (
        <ChevronLeft size={20} color={colors.ink} />
      ) : (
        <ChevronRight size={20} color={disabled ? colors.line : colors.ink} />
      )}
    </Pressable>
  );
  return (
    <View style={{ ...TILE, borderColor: colors.line, backgroundColor: colors.card }}>
      <Text variant="small" tone="mid">
        {ENTRY_TEXT.date}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        {arrow(-1, ENTRY_TEXT.earlier, false)}
        <View style={{ flex: 1 }}>
          <Text variant="label" align="center">
            {dateLabel(date, today)}
          </Text>
        </View>
        {arrow(1, ENTRY_TEXT.later, atToday)}
      </View>
    </View>
  );
}

function ReadOnlyEntry({ state, currency }: { state: OkState; currency: string }) {
  const entry = state.entry;
  if (!entry) return null;
  const account = state.accounts.find((a) => a.id === entry.accountId);
  const category = state.categories.find((c) => c.id === entry.categoryId);
  return (
    <Card>
      <Text>{entry.description}</Text>
      <Text variant="title" level={2}>
        {formatMoney(entry.amount, currency)}
      </Text>
      <Text tone="mid">{entry.direction === 'income' ? ENTRY_TEXT.moneyIn : ENTRY_TEXT.spent}</Text>
      <Text tone="mid">{category?.name ?? ENTRY_TEXT.noCategory}</Text>
      {account ? <Text tone="mid">{account.name}</Text> : null}
      <Text tone="mid">{dateLabel(entry.occurredOn, state.today)}</Text>
    </Card>
  );
}
