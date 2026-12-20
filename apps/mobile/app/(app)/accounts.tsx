import { Banner, Button, Card, Input, Text } from '@ohh/shared/ui';
import { Redirect, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { AccountCard } from '../../components/AccountCard';
import { Chip } from '../../components/Chip';
import { ShellPage } from '../../components/ShellPage';
import {
  ACCOUNT_KINDS,
  ACCOUNT_NAME_MAX,
  ACCOUNT_TEXT,
  asAccountsClient,
  addAccount,
  groupAccounts,
  KIND_LABELS,
  loadAccounts,
  pickSection,
  type Account,
  type AccountKind,
  type GoalRow,
  type Section,
} from '../../lib/accounts';
import { budgetLabel } from '../../lib/home';
import { goalHref } from '../../lib/goals';
import { formatMoney } from '../../lib/money';
import { MOVE_TEXT, moveBetween, toChoices, type MoveClient, type MovePlace } from '../../lib/move-money';
import { loadHouseholdId } from '../../lib/categories';
import { useAuth } from '../../lib/session';
import { usePageData } from '../../lib/use-page-data';
import { LoadProblem } from '../../components/LoadProblem';

// Accounts (S6.7 AC1–AC3; DIP-S6.7 D-2, D-3). One section per budget the person may view, their own
// first. Add account shows only where my_budgets() says the person may edit; the database refuses
// anything else anyway. Archived accounts sit in a collapsed row at the end of each section.
// STEW-172 (owner, Dec 18): one budget at a time, picked with the budget pills (wrapping, as STEW-171),
// the person's own first; its accounts grouped as Spending, Holding (STEW-168) and Savings goals.
type Message = { ok: boolean; text: string } | null;

const ROW = { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' } as const;

export default function Accounts() {
  const { config, client: supabase, state } = useAuth();
  const client = useMemo(() => (supabase ? asAccountsClient(supabase) : null), [supabase]);
  const router = useRouter();
  const [householdId, setHouseholdId] = useState<string | null>(null);
  const [addingTo, setAddingTo] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<AccountKind>('account');
  const [opening, setOpening] = useState('');
  const [openArchived, setOpenArchived] = useState<ReadonlySet<string>>(new Set());
  const [budgetId, setBudgetId] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  // STEW-168 D-6: Move money between two of the shown budget's accounts, holding accounts or goals.
  const [moving, setMoving] = useState(false);
  const [moveFrom, setMoveFrom] = useState<string | null>(null);
  const [moveTo, setMoveTo] = useState<string | null>(null);
  const [moveAmount, setMoveAmount] = useState('');
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);

  // STEW-156: the last list shows at once; it reads again quietly each time the screen comes back into
  // view, so an archive or restore on the detail shows here.
  const { data: sections, reload } = usePageData<Section[] | 'error'>(
    'accounts',
    async () => (client ? ((await loadAccounts(client)) ?? 'error') : null),
    state.status === 'signed-in',
  );

  useFocusEffect(
    useCallback(() => {
      if (!supabase || state.status !== 'signed-in') return;
      let active = true;
      void loadHouseholdId(supabase).then((id) => {
        if (active) setHouseholdId(id);
      });
      return () => {
        active = false;
      };
    }, [supabase, state.status]),
  );

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading' || sections === null) return <ShellPage title={ACCOUNT_TEXT.title} back="/home" state="loading" />;

  if (sections === 'error') {
    return (
      <ShellPage title={ACCOUNT_TEXT.title} back="/home" onRefresh={reload}>
        <LoadProblem fallback={ACCOUNT_TEXT.loadFailed} onTryAgain={() => reload()} />
      </ShellPage>
    );
  }

  function startAdding(budgetId: string) {
    setAddingTo(budgetId);
    setName('');
    setKind('account');
    setOpening('');
    setMessage(null);
  }

  async function save(section: Section) {
    if (!client || busy) return;
    setBusy(true);
    setMessage(null);
    const result = await addAccount(client, householdId, section.budget, { name, kind, opening });
    if (result.ok) {
      setAddingTo(null);
      await reload();
    }
    setMessage({ ok: result.ok, text: result.message });
    setBusy(false);
  }

  function toggleArchived(budgetId: string) {
    setOpenArchived((current) => {
      const next = new Set(current);
      if (next.has(budgetId)) next.delete(budgetId);
      else next.add(budgetId);
      return next;
    });
  }

  const banner = message ? <Banner tone={message.ok ? 'notice' : 'error'} title={message.text} /> : null;
  const open = (id: string) => router.push({ pathname: '/account', params: { id } });

  const current = pickSection(sections, budgetId);
  const shown = current ? [current] : [];
  const places: MovePlace[] = current
    ? [...current.live.map((a) => ({ id: a.id, name: a.name })), ...current.goals.map((g) => ({ id: g.id, name: g.name }))]
    : [];

  function startMoving() {
    setMoving(true);
    setMoveFrom(null);
    setMoveTo(null);
    setMoveAmount('');
    setAddingTo(null);
    setMessage(null);
  }

  async function saveMove() {
    if (!supabase || busy) return;
    setBusy(true);
    setMessage(null);
    const result = await moveBetween(supabase as unknown as MoveClient, moveFrom, moveTo, moveAmount);
    if (result.ok) {
      setMoving(false);
      await reload();
    }
    setMessage({ ok: result.ok, text: result.message });
    setBusy(false);
  }

  return (
    <ShellPage title={ACCOUNT_TEXT.title} back="/home" onRefresh={reload}>
      {current && sections.length > 1 ? (
        <View style={{ gap: 8, alignItems: 'flex-start' }}>
          <Chip
            label={`${budgetLabel(current.budget)} ⌄`}
            accessibilityLabel={`${ACCOUNT_TEXT.chooseBudget}, ${budgetLabel(current.budget)}`}
            selected={false}
            onPress={() => setPicking((o) => !o)}
          />
          {picking ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignSelf: 'stretch' }}>
              {sections.map((s) => (
                <Chip
                  key={s.budget.id}
                  label={budgetLabel(s.budget)}
                  selected={s.budget.id === current.budget.id}
                  onPress={() => {
                    setBudgetId(s.budget.id);
                    setPicking(false);
                    setMoving(false);
                    setAddingTo(null);
                    setMessage(null);
                  }}
                />
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
      {addingTo === null && !moving ? banner : null}
      {current && current.budget.canEdit && places.length > 1 && !moving ? (
        <Button label={MOVE_TEXT.open} variant="secondary" disabled={busy} onPress={startMoving} />
      ) : null}
      {current && moving ? (
        <Card>
          <View style={{ gap: 12 }}>
            <Text variant="section" level={2}>
              {MOVE_TEXT.title}
            </Text>
            <Text tone="mid">{MOVE_TEXT.hint}</Text>
            <Text variant="label">{MOVE_TEXT.from}</Text>
            <View style={ROW}>
              {places.map((p) => (
                <Chip
                  key={p.id}
                  label={p.name}
                  selected={moveFrom === p.id}
                  onPress={() => {
                    setMoveFrom(p.id);
                    if (moveTo === p.id) setMoveTo(null);
                    setMessage(null);
                  }}
                />
              ))}
            </View>
            <Text variant="label">{MOVE_TEXT.to}</Text>
            <View style={ROW}>
              {toChoices(places, moveFrom).map((p) => (
                <Chip
                  key={p.id}
                  label={p.name}
                  selected={moveTo === p.id}
                  onPress={() => {
                    setMoveTo(p.id);
                    setMessage(null);
                  }}
                />
              ))}
            </View>
            <Input
              id="move-money-amount"
              label={MOVE_TEXT.amount(current.budget.currency)}
              keyboard="decimal-pad"
              maxLength={12}
              value={moveAmount}
              onChangeText={(text) => {
                setMoveAmount(text);
                setMessage(null);
              }}
            />
            {banner}
            <View style={ROW}>
              <Button label={busy ? MOVE_TEXT.saving : MOVE_TEXT.save} onPress={() => void saveMove()} disabled={busy} />
              <Button
                label={MOVE_TEXT.cancel}
                variant="secondary"
                disabled={busy}
                onPress={() => {
                  setMoving(false);
                  setMessage(null);
                }}
              />
            </View>
          </View>
        </Card>
      ) : null}
      {shown.map((section) => {
        const { budget } = section;
        const adding = addingTo === budget.id;
        const showArchived = openArchived.has(budget.id);
        return (
          <View key={budget.id} style={{ gap: 12 }}>
            {section.live.length === 0 && section.goals.length === 0 ? <Text tone="mid">{ACCOUNT_TEXT.empty}</Text> : null}
            <AccountGroup title={ACCOUNT_TEXT.groups.account} accounts={groupAccounts(section.live).account} onOpen={open} />
            <AccountGroup
              title={ACCOUNT_TEXT.groups.savings}
              hint={ACCOUNT_TEXT.holdingHint}
              accounts={groupAccounts(section.live).savings}
              onOpen={open}
            />
            <GoalGroup goals={section.goals} onOpen={(id) => router.push(goalHref(id))} />
            {adding ? (
              <View style={{ gap: 12 }}>
                <Input
                  id={`account-name-${budget.id}`}
                  label={ACCOUNT_TEXT.nameLabel}
                  maxLength={ACCOUNT_NAME_MAX * 2}
                  value={name}
                  onChangeText={(text) => {
                    setName(text);
                    setMessage(null);
                  }}
                />
                <Text variant="label">{ACCOUNT_TEXT.typeLabel}</Text>
                <View style={ROW}>
                  {ACCOUNT_KINDS.map((k) => (
                    <Button
                      key={k}
                      label={KIND_LABELS[k]}
                      variant={kind === k ? 'primary' : 'secondary'}
                      onPress={() => setKind(k)}
                    />
                  ))}
                </View>
                <Input
                  id={`account-opening-${budget.id}`}
                  label={ACCOUNT_TEXT.openingLabel(budget.currency)}
                  keyboard="decimal-pad"
                  maxLength={12}
                  value={opening}
                  onChangeText={(text) => {
                    setOpening(text);
                    setMessage(null);
                  }}
                />
                {banner}
                <View style={ROW}>
                  <Button label={ACCOUNT_TEXT.add} onPress={() => void save(section)} disabled={busy} />
                  <Button
                    label={ACCOUNT_TEXT.cancel}
                    variant="secondary"
                    onPress={() => {
                      setAddingTo(null);
                      setMessage(null);
                    }}
                  />
                </View>
              </View>
            ) : budget.canEdit ? (
              <Button label={ACCOUNT_TEXT.add} variant="secondary" disabled={busy} onPress={() => startAdding(budget.id)} />
            ) : null}
            {section.archived.length > 0 ? (
              <Button
                label={ACCOUNT_TEXT.archivedRow(section.archived.length)}
                variant="secondary"
                onPress={() => toggleArchived(budget.id)}
              />
            ) : null}
            {showArchived
              ? section.archived.map((account) => (
                  <AccountCard key={account.id} account={account} onPress={() => open(account.id)} />
                ))
              : null}
          </View>
        );
      })}
    </ShellPage>
  );
}

/** STEW-172: one group of a budget's accounts under its heading; nothing when the group is empty. */
function AccountGroup({ title, hint, accounts, onOpen }: { title: string; hint?: string; accounts: Account[]; onOpen: (id: string) => void }) {
  if (accounts.length === 0) return null;
  return (
    <View style={{ gap: 8 }}>
      <Text variant="section" level={2}>
        {title}
      </Text>
      {hint ? <Text tone="mid">{hint}</Text> : null}
      {accounts.map((account) => (
        <AccountCard key={account.id} account={account} onPress={() => onOpen(account.id)} />
      ))}
    </View>
  );
}

/** STEW-172: the budget's savings goals, each opening on the Goal screen. */
function GoalGroup({ goals, onOpen }: { goals: GoalRow[]; onOpen: (id: string) => void }) {
  if (goals.length === 0) return null;
  return (
    <View style={{ gap: 8 }}>
      <Text variant="section" level={2}>
        {ACCOUNT_TEXT.groups.goal}
      </Text>
      {goals.map((goal) => {
        const line = ACCOUNT_TEXT.goalLine(formatMoney(goal.balance, goal.currency), formatMoney(goal.target, goal.currency));
        return (
          <Pressable key={goal.id} accessibilityRole="button" accessibilityLabel={`${goal.name}, ${line}`} onPress={() => onOpen(goal.id)}>
            <Card>
              <Text variant="lead" tone="ink">
                {goal.name}
              </Text>
              <Text tone="mid">{line}</Text>
            </Card>
          </Pressable>
        );
      })}
    </View>
  );
}
