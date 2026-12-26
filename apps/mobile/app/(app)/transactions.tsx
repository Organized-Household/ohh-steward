import { sizes } from '@ohh/shared';
import { Banner, Button, Card, Input, Text, useThemeColors } from '@ohh/shared/ui';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronLeft, ChevronRight, Heart } from 'lucide-react-native';
import { useContext, useMemo, useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AddSpendingButton } from '../../components/AddSpendingButton';
import { CalendarPicker, DateField } from '../../components/CalendarPicker';
import { BudgetResetSection } from '../../components/BudgetResetSection';
import { Chip } from '../../components/Chip';
import { ShellBottomInsetContext, ShellPage } from '../../components/ShellPage';
import { addSpendingHref, editEntryHref, readBudgetParam } from '../../lib/add-spending';
import {
  asFavouritesClient,
  canFavouriteEntry,
  FAVOURITE_MESSAGES,
  FAVOURITE_TEXT,
  findMatch,
  loadFavourites,
  onlyFavourites,
  removeFavourite,
  saveFavourite,
  type Favourite,
} from '../../lib/favourites';
import {
  accountChips,
  amountLabel,
  asListClient,
  categoryLabel,
  filterByAccount,
  groupByDay,
  LIST_TEXT,
  loadList,
  monthLabel,
  monthName,
  moveLabel,
  splitDeleted,
  stepMonth,
  tagsFor,
  type ListEntry,
  type ListState,
} from '../../lib/entries';
import type { BudgetResetClient } from '../../lib/budget-reset';
import { budgetLabel } from '../../lib/home';
import { useAuth } from '../../lib/session';
import { usePageData } from '../../lib/use-page-data';
import { asEntryClient, setEntryDeleted } from '../../lib/transactions';
import { asGoalsClient, changeGoalMove, GOAL_NOTE_MAX, GOAL_TEXT, longDate, setGoalMoveDeleted, targetText } from '../../lib/goals';
import { LoadProblem } from '../../components/LoadProblem';

// Transactions (S6.4; DIP-S6.4 B-1 to B-4, D-1 to D-7). One budget, one calendar month, all accounts
// or one, with who added and who changed each entry. A tap opens the entry on the Add spending
// screen (read-only when the person can only view; Delete lives there). Deleted entries of the month
// sit at the end with Restore, only for someone who can edit the budget. Moves (S6.8, STEW-167,
// STEW-168) open their own change form here, where someone who can edit the budget changes or
// deletes both halves at once, and a deleted move is restored; leftover moves stay fixed. Favourites (STEW-160; DIP-STEW-160 D-6): a heart
// on each card the person may favourite adds it at once; a filled heart removes the favourite only,
// never the entry.
// STEW-200 D-4, D-6: an entry a budget reset archived has no Restore (Undo reset brings the whole reset back),
// and Reset budget and Undo reset sit at the end for whoever may reset the budget on screen.
const ROW = { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' } as const;
/** STEW-168: a move's date isn't limited here beyond today; the database checks its first day. */
const MOVE_EARLIEST = '1900-01-01';

type OkState = Extract<ListState, { status: 'ok' }>;

/** Room under the last row so the round "+" never covers it (STEW-151). */
const ADD_BUTTON_SPACE = 72;

export default function Transactions() {
  const { config, client: supabase, state } = useAuth();
  const client = useMemo(() => (supabase ? asListClient(supabase) : null), [supabase]);
  const entryClient = useMemo(() => (supabase ? asEntryClient(supabase) : null), [supabase]);
  const favClient = useMemo(() => (supabase ? asFavouritesClient(supabase) : null), [supabase]);
  const router = useRouter();
  const params = useLocalSearchParams<{ budget?: string | string[] }>();
  const [budgetId, setBudgetId] = useState<string | null>(readBudgetParam(params.budget));
  const [month, setMonth] = useState<string | null>(null);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [pickingBudget, setPickingBudget] = useState(false);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [favNote, setFavNote] = useState<string | null>(null);
  const [favouritesOnly, setFavouritesOnly] = useState(false);
  // STEW-168 D-6: a move (Put in, Take out, Move money) opens here to change or delete both halves.
  const goalsClient = useMemo(() => (supabase ? asGoalsClient(supabase) : null), [supabase]);
  const [moveEntry, setMoveEntry] = useState<ListEntry | null>(null);
  const [moveAmount, setMoveAmount] = useState('');
  const [moveDate, setMoveDate] = useState('');
  const [moveNote, setMoveNote] = useState('');
  const [pickingMoveDate, setPickingMoveDate] = useState(false);
  const [moveBusy, setMoveBusy] = useState(false);
  const [favBusy, setFavBusy] = useState<string | null>(null);
  const insets = useSafeAreaInsets();
  // The Back bar sits at the bottom here (it includes the phone's own bottom space); My budget has none.
  const bottomInset = useContext(ShellBottomInsetContext);

  // STEW-156: the last list for this budget and month shows at once; it reads again quietly each time the
  // screen comes into view, so an edit or delete shows here.
  const { data: list, reload: load } = usePageData<ListState>(
    `transactions:${budgetId ?? ''}:${month ?? ''}`,
    async () => (client ? loadList(client, { budgetId, month }) : null),
    state.status === 'signed-in',
  );
  const { data: favourites, reload: loadFavs } = usePageData<Favourite[]>(
    'favourites',
    async () => (favClient ? loadFavourites(favClient) : null),
    state.status === 'signed-in',
  );

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading' || list === null) return <ShellPage title={LIST_TEXT.title} back="/home" state="loading" />;

  if (list.status !== 'ok') {
    return (
      <ShellPage title={LIST_TEXT.title} back="/home" onRefresh={load}>
        {list.status === 'no-budget' ? <Text tone="mid">{LIST_TEXT.noBudget}</Text> : null}
        {list.status === 'error' ? (
          <>
            <LoadProblem fallback={LIST_TEXT.loadFailed} onTryAgain={() => load()} />
          </>
        ) : null}
      </ShellPage>
    );
  }

  const ok = list;
  const canEdit = ok.budget.canEdit && ok.budget.archivedAt === null;
  const chosenAccount = ok.accounts.some((a) => a.id === accountId) ? accountId : null;
  // STEW-170: with Favourites ticked, only entries matching a favourite show, so a heart is easy to undo.
  const favOnly = favouritesOnly && favourites !== null;
  const accountEntries = filterByAccount(ok.entries, chosenAccount);
  const { live, deleted } = splitDeleted(favOnly ? onlyFavourites(accountEntries, favourites) : accountEntries, canEdit);
  const days = groupByDay(live, ok.today);
  const showAccount = chosenAccount === null && ok.accounts.length > 1;

  function pickBudget(id: string) {
    setPickingBudget(false);
    setAccountId(null);
    setMessage(null);
    setBudgetId(id);
  }

  function step(months: number) {
    setMessage(null);
    setMonth(stepMonth(ok.month, months, ok.currentMonth));
  }

  // D-6: an outline heart adds the entry at once; a filled one removes that favourite only.
  async function toggleFavourite(entry: ListEntry, current: Favourite | null) {
    if (!favClient || favBusy) return;
    setFavBusy(entry.id);
    setMessage(null);
    setFavNote(null);
    if (current) {
      const removed = await removeFavourite(favClient, current.id);
      if (removed) setFavNote(FAVOURITE_MESSAGES.removed);
      else setMessage(FAVOURITE_MESSAGES.failed);
    } else {
      const result = await saveFavourite(favClient, entry.id);
      if (result.ok) setFavNote(FAVOURITE_MESSAGES.added);
      else setMessage(result.message);
    }
    await loadFavs();
    setFavBusy(null);
  }

  function openMove(entry: ListEntry) {
    setMoveEntry(entry);
    setMoveAmount(targetText(entry.amount));
    setMoveDate(entry.occurredOn);
    setMoveNote(entry.description);
    setPickingMoveDate(false);
    setMessage(null);
  }

  async function saveMove() {
    if (!goalsClient || !moveEntry || moveBusy) return;
    setMoveBusy(true);
    setMessage(null);
    // The database checks the first day (a goal's, or the newer account's); the phone only stops future days.
    const result = await changeGoalMove(
      goalsClient,
      { transferId: moveEntry.transferId ?? null, editable: moveEntry.movable === true, description: moveEntry.description },
      canEdit,
      { amount: moveAmount, date: moveDate, note: moveNote },
      MOVE_EARLIEST,
      ok.today,
    );
    setMoveBusy(false);
    if (!result.ok) {
      setMessage(result.message);
      return;
    }
    setMoveEntry(null);
    await load();
  }

  async function setMoveDeleted(entry: ListEntry, deleted: boolean) {
    if (!goalsClient || moveBusy) return;
    setMoveBusy(true);
    setMessage(null);
    const result = await setGoalMoveDeleted(goalsClient, entry.transferId ?? null, canEdit, deleted);
    setMoveBusy(false);
    if (!result.ok) {
      setMessage(result.message);
      return;
    }
    setMoveEntry(null);
    await load();
  }

  async function restore(entry: ListEntry) {
    if (!entryClient || restoring) return;
    setRestoring(entry.id);
    setMessage(null);
    const result = await setEntryDeleted(entryClient, entry.id, false);
    setRestoring(null);
    if (!result.ok) setMessage(result.message);
    await load();
  }

  // STEW-151 (owner, Dec 15): the same round "+" as My budget, for the budget on screen, above the
  // Back bar. Only where this person can add to the budget (not read-only, not archived).
  return (
    <ShellPage
      title={LIST_TEXT.title}
      back="/home"
      onRefresh={load}
      after={canEdit ? <AddSpendingButton budgetId={ok.budget.id} bottom={Math.max(bottomInset, insets.bottom)} /> : undefined}
    >

      <View style={{ gap: 8, alignItems: 'flex-start' }}>
        <View style={ROW}>
          {ok.budgets.length > 1 ? (
            <Chip
              label={`${budgetLabel(ok.budget)} ⌄`}
              accessibilityLabel={`${LIST_TEXT.chooseBudget}, ${budgetLabel(ok.budget)}`}
              selected={false}
              onPress={() => setPickingBudget((open) => !open)}
            />
          ) : (
            <Text tone="mid">{budgetLabel(ok.budget)}</Text>
          )}
          {/* STEW-170: beside the budget, a toggle that shows only entries matching a favourite. */}
          {favourites && (favourites.length > 0 || favouritesOnly) ? (
            <Chip
              label={`${favouritesOnly ? '♥' : '♡'} ${FAVOURITE_TEXT.onlyFavourites}`}
              accessibilityLabel={FAVOURITE_TEXT.onlyFavouritesLabel(favouritesOnly)}
              selected={favouritesOnly}
              onPress={() => setFavouritesOnly((on) => !on)}
            />
          ) : null}
        </View>
        {/* STEW-171: the budgets wrap across the screen instead of stacking. */}
        {pickingBudget ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignSelf: 'stretch' }}>
            {ok.budgets.map((b) => (
              <Chip key={b.id} label={budgetLabel(b)} selected={b.id === ok.budget.id} onPress={() => pickBudget(b.id)} />
            ))}
          </View>
        ) : null}
      </View>

      <MonthStepper state={ok} onStep={step} />

      {ok.accounts.length > 1 ? (
        <View style={ROW}>
          <Chip label={LIST_TEXT.allAccounts} selected={chosenAccount === null} onPress={() => setAccountId(null)} />
          {accountChips(ok.accounts).map((a) => (
            <Chip key={a.id} label={a.label} selected={chosenAccount === a.id} onPress={() => setAccountId(a.id)} />
          ))}
        </View>
      ) : null}

      {message && moveEntry === null ? <Banner tone="error" title={message} /> : null}
      {favNote ? <Banner title={favNote} /> : null}

      {days.length === 0 ? (
        <View style={{ gap: 8 }}>
          <Text tone="mid">{favOnly ? FAVOURITE_TEXT.noneThisMonth(monthName(ok.month)) : LIST_TEXT.empty(monthName(ok.month))}</Text>
          {canEdit ? (
            <Button label={LIST_TEXT.addSpending} variant="secondary" onPress={() => router.push(addSpendingHref(ok.budget.id))} />
          ) : null}
        </View>
      ) : (
        days.map((day) => (
          <View key={day.day} style={{ gap: 8 }}>
            <Text variant="section">{day.label}</Text>
            {day.entries.map((entry) => (
              <View key={entry.id} style={{ gap: 8 }}>
              <EntryRow
                entry={entry}
                state={ok}
                showAccount={showAccount}
                onPress={
                  entry.isMove
                    ? canEdit && entry.movable
                      ? () => openMove(entry)
                      : undefined
                    : () => router.push(editEntryHref(entry.id))
                }
                heart={
                  favourites && canFavouriteEntry(entry, ok.budget, ok.splitCounts)
                    ? (() => {
                        const current = findMatch(favourites, entry.description, entry.categoryId);
                        return {
                          on: current !== null,
                          busy: favBusy === entry.id,
                          onPress: () => void toggleFavourite(entry, current),
                        };
                      })()
                    : undefined
                }
              />
              {moveEntry?.id === entry.id ? (
                <Card>
                  <View style={{ gap: 12 }}>
                    <Text variant="section" level={2}>
                      {GOAL_TEXT.entryTitle}
                    </Text>
                    <Input
                      id="move-entry-amount"
                      label={GOAL_TEXT.amountLabel(ok.budget.currency)}
                      keyboard="decimal-pad"
                      maxLength={12}
                      value={moveAmount}
                      onChangeText={(text) => {
                        setMoveAmount(text);
                        setMessage(null);
                      }}
                    />
                    <DateField
                      label={GOAL_TEXT.entryDate}
                      shown={longDate(moveDate)}
                      open={pickingMoveDate}
                      onToggle={() => setPickingMoveDate((o) => !o)}
                    >
                      <CalendarPicker
                        value={moveDate}
                        max={ok.today}
                        today={ok.today}
                        onChange={(picked) => {
                          setMoveDate(picked);
                          setPickingMoveDate(false);
                          setMessage(null);
                        }}
                      />
                    </DateField>
                    <Input
                      id="move-entry-note"
                      label={GOAL_TEXT.noteLabel}
                      maxLength={GOAL_NOTE_MAX}
                      value={moveNote}
                      onChangeText={(text) => {
                        setMoveNote(text);
                        setMessage(null);
                      }}
                    />
                    {message ? <Banner tone="error" title={message} /> : null}
                    <View style={ROW}>
                      <Button label={moveBusy ? GOAL_TEXT.saving : GOAL_TEXT.save} onPress={() => void saveMove()} disabled={moveBusy} />
                      <Button
                        label={moveBusy ? GOAL_TEXT.deleting : GOAL_TEXT.deleteEntry}
                        variant="secondary"
                        disabled={moveBusy}
                        onPress={() => void setMoveDeleted(entry, true)}
                      />
                      <Button label={GOAL_TEXT.cancel} variant="secondary" disabled={moveBusy} onPress={() => setMoveEntry(null)} />
                    </View>
                  </View>
                </Card>
              ) : null}
              </View>
            ))}
          </View>
        ))
      )}
      {ok.capped ? <Text tone="mid">{LIST_TEXT.capped}</Text> : null}

      {deleted.length > 0 ? (
        <View style={{ gap: 8 }}>
          <Text variant="section">{LIST_TEXT.deletedTitle}</Text>
          {deleted.map((entry) => (
            <EntryRow
              key={entry.id}
              entry={entry}
              state={ok}
              showAccount={showAccount}
              action={
                entry.isMove ? (
                  canEdit && entry.movable ? (
                    <Button
                      label={LIST_TEXT.restore}
                      variant="secondary"
                      disabled={moveBusy}
                      onPress={() => void setMoveDeleted(entry, false)}
                    />
                  ) : undefined
                ) : entry.fromReset ? undefined : (
                <Button
                  label={restoring === entry.id ? LIST_TEXT.restoring : LIST_TEXT.restore}
                  variant="secondary"
                  disabled={restoring !== null}
                  onPress={() => void restore(entry)}
                />
                )
              }
            />
          ))}
        </View>
      ) : null}
      {/* STEW-200 D-6: Reset budget and Undo reset, only for whoever may reset this budget. */}
      <BudgetResetSection
        client={client as unknown as BudgetResetClient}
        budgetId={ok.budget.id}
        currency={ok.budget.currency}
        reloadKey={ok}
        onChanged={() => void load()}
        household={ok.budget.kind === 'household'}
        allowReset={ok.budget.kind !== 'household'}
      />
      {canEdit ? <View style={{ height: ADD_BUTTON_SPACE }} /> : null}
    </ShellPage>
  );
}

function MonthStepper({ state, onStep }: { state: OkState; onStep: (months: number) => void }) {
  const colors = useThemeColors();
  const atCurrent = state.month >= state.currentMonth;
  const arrow = (months: number, label: string, disabled: boolean) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => onStep(months)}
      style={{ width: sizes.minTouch, height: sizes.minTouch, alignItems: 'center', justifyContent: 'center' }}
    >
      {months < 0 ? (
        <ChevronLeft size={22} color={colors.ink} />
      ) : (
        <ChevronRight size={22} color={disabled ? colors.line : colors.ink} />
      )}
    </Pressable>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      {arrow(-1, LIST_TEXT.earlier, false)}
      <View style={{ flex: 1 }}>
        <Text variant="title" level={2} align="center">
          {monthLabel(state.month)}
        </Text>
      </View>
      {arrow(1, LIST_TEXT.later, atCurrent)}
    </View>
  );
}

function EntryRow({
  entry,
  state,
  showAccount,
  onPress,
  action,
  heart,
}: {
  entry: ListEntry;
  state: OkState;
  showAccount: boolean;
  onPress?: () => void;
  action?: ReactNode;
  heart?: { on: boolean; busy: boolean; onPress: () => void };
}) {
  const colors = useThemeColors();
  const account = showAccount ? state.accounts.find((a) => a.id === entry.accountId) : undefined;
  // A savings goal move (S6.8 D-4) names its account or goal; an account move (STEW-177) names the
  // other side, From or To. A tap opens the move's own change form, not the entry form.
  const details = entry.isMove
    ? moveLabel(entry, state.accounts, state.goals, state.entries)
    : [categoryLabel(entry, state.categories, state.splitCounts), account?.name].filter(Boolean).join(' · ');
  const isDeleted = entry.deletedAt !== null;
  const body = (
    <Card>
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text tone={isDeleted ? 'mid' : 'ink'}>{entry.description}</Text>
          <Text variant="small" tone="mid">
            {details}
          </Text>
          {tagsFor(entry, state.people).map((tag) => (
            <Text key={tag} variant="small" tone="mid">
              {tag}
            </Text>
          ))}
        </View>
        <View style={{ alignItems: 'flex-end', gap: 2 }}>
          <Text variant="label" tone={isDeleted ? 'mid' : 'ink'}>
            {amountLabel(entry, state.budget.currency)}
          </Text>
          {entry.notApproved && !isDeleted ? (
            <Text variant="small" tone="warn">
              {LIST_TEXT.notApproved}
            </Text>
          ) : null}
        </View>
        {heart ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${heart.on ? FAVOURITE_TEXT.remove : FAVOURITE_TEXT.add}, ${entry.description}`}
            accessibilityState={{ selected: heart.on, disabled: heart.busy }}
            disabled={heart.busy}
            onPress={heart.onPress}
            style={{ width: sizes.minTouch, height: sizes.minTouch, alignItems: 'center', justifyContent: 'center', marginTop: -10, marginRight: -10 }}
          >
            <Heart size={22} color={heart.on ? colors.dark : colors.mid} fill={heart.on ? colors.dark : 'none'} />
          </Pressable>
        ) : null}
      </View>
      {action ? <View style={{ marginTop: 8 }}>{action}</View> : null}
    </Card>
  );
  if (!onPress) return body;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${entry.description}, ${amountLabel(entry, state.budget.currency)}`}
      onPress={onPress}
    >
      {body}
    </Pressable>
  );
}
