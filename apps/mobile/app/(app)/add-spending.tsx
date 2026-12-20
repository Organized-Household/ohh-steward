import { sizes } from '@ohh/shared';
import { Banner, Button, Card, Input, Text, useThemeColors } from '@ohh/shared/ui';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { Heart, X } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { CalendarPicker } from '../../components/CalendarPicker';
import { Chip } from '../../components/Chip';
import { ShellPage } from '../../components/ShellPage';
import { ACCOUNTS_PATH } from '../../lib/accounts';
import { readBudgetParam, readEntryParam } from '../../lib/add-spending';
import {
  asFavouritesClient,
  FAVOURITE_MESSAGES,
  FAVOURITE_TEXT,
  favouriteKey,
  fillFromFavourite,
  isFull,
  loadFavourites,
  matchKey,
  pillLabel,
  pillsFor,
  removeFavourite,
  saveFavourite,
  type Favourite,
} from '../../lib/favourites';
import { budgetLabel } from '../../lib/home';
import { formatMoney } from '../../lib/money';
import { useAuth } from '../../lib/session';
import {
  addPart,
  asSplitClient,
  canSplit,
  categoryWhenUnsplit,
  changePart,
  leftLabel,
  leftToSplit,
  partsFromSaved,
  readSplit,
  removePart,
  SPLIT_MAX,
  SPLIT_TEXT,
  startSplit,
  toSplitArgs,
  type SplitPart,
  type SplitPartInput,
} from '../../lib/splits';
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
  saveSplitEntry,
  setEntryDeleted,
  startingInput,
  type Direction,
  type FormField,
  type FormInput,
  type FormState,
} from '../../lib/transactions';
import { LoadProblem } from '../../components/LoadProblem';

// Add spending, and edit one entry (S6.3; DIP-S6.3 D-1 to D-6; pattern: AddSpending). "+" opens it
// with the budget being looked at; `?entry=<id>` opens one entry to change (B-2). Who added and who
// changed the entry is recorded by the database, never sent from here. Spending can be split
// across categories (S11.6; DIP-S11.6 D-7): the parts have to add up to the amount before Save.
// Favourites (STEW-160; DIP-STEW-160 D-5): pills at the top fill the form with today's date, and a
// heart beside "What was it" makes the saved entry a favourite. A save from a pill is an ordinary new
// entry, so a child's daily limit and Ask to buy are unchanged.
const ROW = { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' } as const;

type OkState = Extract<FormState, { status: 'ok' }>;

export default function AddSpending() {
  const { config, client: supabase, state } = useAuth();
  const client = useMemo(() => (supabase ? asEntryClient(supabase) : null), [supabase]);
  const splitClient = useMemo(() => (supabase ? asSplitClient(supabase) : null), [supabase]);
  const favClient = useMemo(() => (supabase ? asFavouritesClient(supabase) : null), [supabase]);
  const router = useRouter();
  const params = useLocalSearchParams<{ budget?: string | string[]; entry?: string | string[] }>();
  const budgetParam = readBudgetParam(params.budget);
  const entryParam = readEntryParam(params.entry);
  const [form, setForm] = useState<FormState | null>(null);
  const [budgetId, setBudgetId] = useState<string | null>(null);
  const [input, setInput] = useState<FormInput | null>(null);
  const [pickingBudget, setPickingBudget] = useState(false);
  const [pickingAccount, setPickingAccount] = useState(false);
  const [pickingDate, setPickingDate] = useState(false);
  const [fieldError, setFieldError] = useState<{ field: FormField; message: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  /** The parts while the entry is split (S11.6); null for one category. */
  const [parts, setParts] = useState<SplitPartInput[] | null>(null);
  const [splitError, setSplitError] = useState<string | null>(null);
  const [askingMoneyIn, setAskingMoneyIn] = useState(false);
  /** The person's own favourites (null until read, or when they can't be); none when editing. */
  const [favourites, setFavourites] = useState<Favourite[] | null>(null);
  const [heartOn, setHeartOn] = useState(false);
  const [favMessage, setFavMessage] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Favourite | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!client) return;
    const [result, favs] = await Promise.all([
      loadForm(client, { budgetId: budgetParam, entryId: entryParam }),
      favClient && !entryParam ? loadFavourites(favClient) : Promise.resolve(null),
    ]);
    setForm(result);
    setFavourites(favs);
    setHeartOn(false);
    setFavMessage(null);
    setRemoving(null);
    if (result.status !== 'ok') return;
    setBudgetId(result.budget.id);
    setParts(result.parts.length > 0 ? partsFromSaved(result.parts) : null);
    setSplitError(null);
    setAskingMoneyIn(false);
    setInput(startingInput(accountsFor(result.accounts, result.budget.id), result.categories, result.today, result.entry));
  }, [client, favClient, budgetParam, entryParam]);

  useEffect(() => {
    if (state.status !== 'signed-in') return;
    void load();
  }, [load, state.status]);

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  const title = entryParam ? ENTRY_TEXT.editTitle : ENTRY_TEXT.addTitle;
  if (state.status === 'loading' || form === null) return <ShellPage title={title} back="/home" state="loading" />;

  if (form.status !== 'ok' || input === null) {
    return (
      <ShellPage title={title} back="/home">
        {form.status === 'unavailable' ? <Text>{ENTRY_TEXT.unavailable}</Text> : null}
        {form.status === 'deleted' ? <Text>{ENTRY_TEXT.deleted}</Text> : null}
        {form.status === 'no-budget' ? <Text>{ENTRY_TEXT.noBudget}</Text> : null}
        {form.status === 'error' ? (
          <>
            <LoadProblem fallback={ENTRY_TEXT.loadFailed} onTryAgain={() => load()} />
          </>
        ) : null}
      </ShellPage>
    );
  }

  const ok = form;
  const budget = ok.budgets.find((b) => b.id === budgetId) ?? ok.budget;
  const offered = accountsFor(ok.accounts, budget.id);
  const account = offered.find((a) => a.id === input.accountId) ?? null;

  if (ok.readOnly && ok.entry) {
    return (
      <ShellPage title={title} back="/home">
        <Text tone="mid">{ENTRY_TEXT.readOnly}</Text>
        <ReadOnlyEntry state={ok} currency={budget.currency} />
      </ShellPage>
    );
  }

  function change(next: Partial<FormInput>) {
    setInput((current) => (current ? { ...current, ...next } : current));
    setFieldError(null);
    setMessage(null);
    setFavMessage(null);
  }

  const pills = favourites && !ok.entry ? pillsFor(favourites, ok.budgets) : [];
  // B-2 (b): no heart on a split entry, and none when changing an entry that already exists.
  const showHeart = !ok.entry && favourites !== null && parts === null;

  // D-5: a pill fills the form (its own budget, today's date) and shows the heart filled.
  function fillFromPill(favourite: Favourite) {
    if (!ok.budgets.some((b) => b.id === favourite.budgetId)) return;
    setBudgetId(favourite.budgetId);
    setPickingBudget(false);
    setPickingAccount(false);
    changeParts(null);
    setAskingMoneyIn(false);
    setInput(fillFromFavourite(favourite, accountsFor(ok.accounts, favourite.budgetId), ok.categories, ok.today));
    setFieldError(null);
    setMessage(null);
    setFavMessage(null);
    setHeartOn(true);
  }

  function toggleHeart() {
    if (!input || !favourites) return;
    if (heartOn) {
      setHeartOn(false);
      setFavMessage(null);
      return;
    }
    if (isFull(favourites, input.description, input.categoryId)) {
      setFavMessage(FAVOURITE_MESSAGES.full);
      return;
    }
    setFavMessage(null);
    setHeartOn(true);
  }

  async function confirmRemove() {
    if (!favClient || !removing || busy) return;
    const target = removing;
    setBusy(true);
    const removed = await removeFavourite(favClient, target.id);
    setBusy(false);
    setRemoving(null);
    if (!removed) {
      setFavMessage(FAVOURITE_MESSAGES.failed);
      return;
    }
    setFavourites((list) => (list ? list.filter((f) => f.id !== target.id) : list));
    if (input && matchKey(input.description, input.categoryId) === favouriteKey(target)) setHeartOn(false);
  }

  function changeParts(next: SplitPartInput[] | null) {
    setParts(next);
    setSplitError(null);
    setMessage(null);
  }

  // Money in can't be split (B-2): ask first, and keep the first part's category (D-7).
  function changeDirection(direction: Direction) {
    if (parts && !canSplit(direction)) {
      setAskingMoneyIn(true);
      return;
    }
    change({ direction });
  }

  function keepOneCategory() {
    const categoryId = parts ? categoryWhenUnsplit(parts) : input?.categoryId ?? null;
    changeParts(null);
    setAskingMoneyIn(false);
    change({ direction: 'income', categoryId });
  }

  function removeOnePart(key: string) {
    if (!parts) return;
    const next = removePart(parts, key);
    if (next.split) changeParts(next.parts);
    else {
      changeParts(null);
      change({ categoryId: next.categoryId });
    }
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
    let split: SplitPart[] | null = null;
    if (parts) {
      const read = readSplit(parts, checked.draft.amount, budget.currency);
      if (!read.ok) {
        setSplitError(read.message);
        return;
      }
      split = read.parts;
    }
    const target = ok.entry ? { entryId: ok.entry.id } : { budgetId: budget.id };
    setBusy(true);
    setMessage(null);
    // A split entry, or one that was split and goes back to one category, saves in one call (D-3).
    const result =
      split || ok.parts.length > 0
        ? splitClient
          ? await saveSplitEntry(splitClient, toSplitArgs(checked.draft, split ?? [], target), budget.currency)
          : { ok: false as const, message: ENTRY_TEXT.loadFailed }
        : ok.entry
          ? await changeEntry(client, ok.entry.id, checked.draft)
          : await addEntry(client, chosen, checked.draft);
    if (result.ok && !split && heartOn && favClient && 'id' in result && result.id) {
      // B-1 (a): the entry is saved either way; if Favourites refuses, say so briefly, then close.
      const fav = await saveFavourite(favClient, result.id);
      if (!fav.ok) {
        setSavedNote(fav.full ? FAVOURITE_MESSAGES.notAdded : fav.message);
        await new Promise((resolve) => setTimeout(resolve, 1800));
      }
    }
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
    <ShellPage title={title} back="/home">
      {pills.length > 0 ? (
        <FavouritePills
          pills={pills}
          currencyOf={(f) => ok.budgets.find((b) => b.id === f.budgetId)?.currency ?? budget.currency}
          onUse={fillFromPill}
          onRemove={(f) => setRemoving(f)}
        />
      ) : null}
      {removing ? (
        <Card>
          <View style={{ gap: 8 }}>
            <Text>{FAVOURITE_TEXT.removeQuestion(removing.description)}</Text>
            <Button label={FAVOURITE_TEXT.removeYes} variant="accent" disabled={busy} onPress={() => void confirmRemove()} />
            <Button label={FAVOURITE_TEXT.keep} variant="secondary" disabled={busy} onPress={() => setRemoving(null)} />
          </View>
        </Card>
      ) : null}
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
        {/* STEW-171: the budgets wrap across the screen instead of stacking. */}
        {pickingBudget ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignSelf: 'stretch' }}>
            {ok.budgets.map((b) => (
              <Chip key={b.id} label={budgetLabel(b)} selected={b.id === budget.id} onPress={() => pickBudget(b.id)} />
            ))}
          </View>
        ) : null}
      </View>

      <DirectionSwitch value={input.direction} onChange={changeDirection} />
      {askingMoneyIn ? (
        <Card>
          <View style={{ gap: 8 }}>
            <Text>{SPLIT_TEXT.moneyInQuestion}</Text>
            <Button label={SPLIT_TEXT.keepOne} onPress={keepOneCategory} />
            <Button label={SPLIT_TEXT.staySplit} variant="secondary" onPress={() => setAskingMoneyIn(false)} />
          </View>
        </Card>
      ) : null}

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
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Input
                id="entry-description"
                label={ENTRY_TEXT.whatWasIt}
                value={input.description}
                maxLength={DESCRIPTION_MAX}
                onChangeText={(description) => change({ description })}
                error={fieldError?.field === 'description' ? fieldError.message : undefined}
              />
            </View>
            {showHeart ? <HeartButton on={heartOn} onPress={toggleHeart} /> : null}
          </View>
          {favMessage ? <Text tone="warn">{favMessage}</Text> : null}

          {parts ? (
            <SplitParts
              parts={parts}
              categories={ok.categories}
              symbol={currencySymbol(budget.currency)}
              left={leftLabel(leftToSplit(input.amountText, parts), budget.currency)}
              error={splitError}
              onChange={changeParts}
              onRemove={removeOnePart}
            />
          ) : (
            <>
              <Text variant="label">{ENTRY_TEXT.category}</Text>
              {entryCategoryGone ? <Text tone="mid">{ENTRY_TEXT.categoryRemoved}</Text> : null}
              <View style={ROW}>
                {ok.categories.map((c) => (
                  <Chip key={c.id} label={c.name} selected={input.categoryId === c.id} onPress={() => change({ categoryId: c.id })} />
                ))}
                <Chip label={ENTRY_TEXT.noCategory} selected={input.categoryId === null} onPress={() => change({ categoryId: null })} />
              </View>
              {canSplit(input.direction) && ok.categories.length >= 2 ? (
                <Button
                  label={SPLIT_TEXT.split}
                  variant="secondary"
                  onPress={() => changeParts(startSplit(input.categoryId, input.amountText))}
                />
              ) : null}
            </>
          )}

          <View style={{ flexDirection: 'row', gap: 12 }}>
            <Tile
              label={moneyIn ? ENTRY_TEXT.into : ENTRY_TEXT.paidFrom}
              value={account?.name ?? ENTRY_TEXT.pickAccount}
              onPress={() => setPickingAccount((open) => !open)}
            />
            <Tile
              label={ENTRY_TEXT.date}
              value={dateLabel(input.occurredOn, ok.today)}
              onPress={() => setPickingDate((open) => !open)}
            />
          </View>
          {pickingDate ? (
            <CalendarPicker
              value={input.occurredOn}
              max={ok.today}
              today={ok.today}
              onChange={(picked) => {
                change({ occurredOn: picked });
                setPickingDate(false);
              }}
            />
          ) : null}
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
          {savedNote ? <Text tone="mid">{savedNote}</Text> : null}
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
    </ShellPage>
  );
}

// D-5: one sideways row of pills, most used first. A tap fills the form; a long press asks to remove.
function FavouritePills({
  pills,
  currencyOf,
  onUse,
  onRemove,
}: {
  pills: Favourite[];
  currencyOf: (favourite: Favourite) => string;
  onUse: (favourite: Favourite) => void;
  onRemove: (favourite: Favourite) => void;
}) {
  const colors = useThemeColors();
  return (
    <View style={{ gap: 4 }}>
      <Text variant="small" tone="mid">
        {FAVOURITE_TEXT.pills}
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {pills.map((f) => {
          const label = pillLabel(f, currencyOf(f));
          // STEW-170: an x at the right end of each pill asks to remove that favourite.
          return (
            <View
              key={f.id}
              style={{
                minHeight: sizes.minTouch,
                flexDirection: 'row',
                alignItems: 'center',
                borderRadius: sizes.minTouch / 2,
                borderWidth: 1,
                borderColor: colors.line,
                backgroundColor: colors.card,
              }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityHint={FAVOURITE_TEXT.removeQuestion(f.description)}
                onPress={() => onUse(f)}
                onLongPress={() => onRemove(f)}
                style={{ minHeight: sizes.minTouch, justifyContent: 'center', paddingLeft: 14, paddingRight: 6 }}
              >
                <Text variant="label">{label}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${FAVOURITE_TEXT.remove}, ${f.description}`}
                onPress={() => onRemove(f)}
                hitSlop={8}
                style={{ minHeight: sizes.minTouch, justifyContent: 'center', paddingLeft: 4, paddingRight: 12 }}
              >
                <X size={16} color={colors.mid} />
              </Pressable>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

// D-5: outline when off, filled in the person's main colour when on.
function HeartButton({ on, onPress }: { on: boolean; onPress: () => void }) {
  const colors = useThemeColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={on ? FAVOURITE_TEXT.remove : FAVOURITE_TEXT.add}
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={{ width: sizes.minTouch, height: sizes.minTouch, alignItems: 'center', justifyContent: 'center' }}
    >
      <Heart size={24} color={on ? colors.dark : colors.ink} fill={on ? colors.dark : 'none'} />
    </Pressable>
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

// The parts of a split entry (D-7): each with its category chips, amount box and Remove; the line
// under them says what is left to split (B-4).
function SplitParts({
  parts,
  categories,
  symbol,
  left,
  error,
  onChange,
  onRemove,
}: {
  parts: SplitPartInput[];
  categories: OkState['categories'];
  symbol: string;
  left: string | null;
  error: string | null;
  onChange: (parts: SplitPartInput[]) => void;
  onRemove: (key: string) => void;
}) {
  return (
    <View style={{ gap: 12 }}>
      <Text variant="label">{SPLIT_TEXT.split}</Text>
      {parts.map((part, index) => {
        const n = index + 1;
        return (
          <Card key={part.key}>
            <View style={{ gap: 8 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text variant="label">{SPLIT_TEXT.part(n)}</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={SPLIT_TEXT.removePart(n)}
                  onPress={() => onRemove(part.key)}
                  style={{ minHeight: sizes.minTouch, justifyContent: 'center', paddingHorizontal: 8 }}
                >
                  <Text tone="mid">{SPLIT_TEXT.remove}</Text>
                </Pressable>
              </View>
              <View style={ROW}>
                {categories.map((c) => (
                  <Chip
                    key={c.id}
                    label={c.name}
                    accessibilityLabel={`${c.name}, ${SPLIT_TEXT.part(n)}`}
                    selected={part.categoryId === c.id}
                    onPress={() => onChange(changePart(parts, part.key, { categoryId: c.id }))}
                  />
                ))}
              </View>
              <Input
                id={`split-amount-${n}`}
                label={SPLIT_TEXT.partAmount(n, symbol)}
                keyboard="decimal-pad"
                value={part.amountText}
                onChangeText={(amountText) => onChange(changePart(parts, part.key, { amountText }))}
              />
            </View>
          </Card>
        );
      })}
      {left ? <Text tone="mid">{left}</Text> : null}
      {error ? <Text tone="warn">{error}</Text> : null}
      {parts.length < SPLIT_MAX ? (
        <Button label={SPLIT_TEXT.addPart} variant="secondary" onPress={() => onChange(addPart(parts))} />
      ) : null}
    </View>
  );
}

function ReadOnlyEntry({ state, currency }: { state: OkState; currency: string }) {
  const entry = state.entry;
  if (!entry) return null;
  const account = state.accounts.find((a) => a.id === entry.accountId);
  const category = state.categories.find((c) => c.id === entry.categoryId);
  const nameOf = (id: string) => state.categories.find((c) => c.id === id)?.name ?? ENTRY_TEXT.noCategory;
  return (
    <Card>
      <Text>{entry.description}</Text>
      <Text variant="title" level={2}>
        {formatMoney(entry.amount, currency)}
      </Text>
      <Text tone="mid">{entry.direction === 'income' ? ENTRY_TEXT.moneyIn : ENTRY_TEXT.spent}</Text>
      {state.parts.length > 0 ? (
        state.parts.map((p) => (
          <Text key={p.categoryId} tone="mid">
            {`${nameOf(p.categoryId)} · ${formatMoney(p.amount, currency)}`}
          </Text>
        ))
      ) : (
        <Text tone="mid">{category?.name ?? ENTRY_TEXT.noCategory}</Text>
      )}
      {account ? <Text tone="mid">{account.name}</Text> : null}
      <Text tone="mid">{dateLabel(entry.occurredOn, state.today)}</Text>
    </Card>
  );
}
