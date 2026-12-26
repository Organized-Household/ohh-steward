import { Banner, Button, Card, Input, Text } from '@ohh/shared/ui';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Chip } from '../../components/Chip';
import { GoalRing } from '../../components/GoalBar';
import { GoalDeletePanel } from '../../components/GoalDeletePanel';
import { GOAL_DELETE_TEXT, doneLine, type GoalDeleteClient } from '../../lib/goal-delete';
import { CalendarPicker, DateField } from '../../components/CalendarPicker';
import { ShellPage } from '../../components/ShellPage';
import { ACCOUNT_NAME_MAX, formatDate } from '../../lib/accounts';
import {
  addMonths,
  asGoalsClient,
  changeGoal,
  changeGoalMove,
  GOAL_TEXT,
  goalsHref,
  GOALS_PATH,
  longDate,
  loadGoal,
  moveMoney,
  progress,
  progressLine,
  savedPercent,
  setGoalMoveDeleted,
  targetDateLine,
  targetText,
  GOAL_NOTE_MAX,
  type GoalDetail,
  type GoalEntry,
  type MoveDirection,
} from '../../lib/goals';
import { formatMoney, formatSigned } from '../../lib/money';
import { useAuth } from '../../lib/session';
import { usePageData } from '../../lib/use-page-data';
import { LoadProblem } from '../../components/LoadProblem';

// One savings goal (S6.8 AC2 to AC4; DIP-S6.8 B-2, B-3, D-3): a ring of how much is saved, what's
// left or that it's reached, the date if there is one, and the latest money in and out. People who
// may edit the budget can put money in from one of its accounts or take money out to one; the phone
// refuses a take-out bigger than the goal first, and the database refuses it too. The same people
// can change the goal's name, target and target date (Edit goal, STEW-158, STEW-166); the database's
// update rule is the real gate. The date uses New goal's calendar, which never goes before today.
// The same people can tap a Put in or Take out under History to change its amount, date or note, or
// delete it, with Undo after (STEW-167 D-8); leftover moves stay fixed and aren't tappable.
type Panel = MoveDirection | 'edit' | 'entry' | 'delete';
type Message = { ok: boolean; text: string } | null;

const ROW = { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' } as const;

export default function GoalScreen() {
  const { config, client: supabase, state } = useAuth();
  const router = useRouter();
  const client = useMemo(() => (supabase ? asGoalsClient(supabase) : null), [supabase]);
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const id = typeof params.id === 'string' ? params.id : '';
  const [panel, setPanel] = useState<Panel | null>(null);
  const [amount, setAmount] = useState('');
  const [accountId, setAccountId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [date, setDate] = useState<string | null>(null);
  const [pickingDate, setPickingDate] = useState(false);
  const [entry, setEntry] = useState<GoalEntry | null>(null);
  const [note, setNote] = useState('');
  const [undo, setUndo] = useState<string | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);

  // STEW-156: the last read of this goal shows at once; it reads again quietly each time it comes into view.
  const { data: detail, reload } = usePageData<GoalDetail>(
    `goal:${id}`,
    async () => (client ? loadGoal(client, id) : null),
    state.status === 'signed-in',
  );

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading' || detail === null) return <ShellPage title={GOAL_TEXT.goalTitle} back={GOALS_PATH} state="loading" />;

  if (detail.status !== 'ok') {
    return (
      <ShellPage title={GOAL_TEXT.goalTitle} back={GOALS_PATH} onRefresh={reload}>
        {detail.status === 'unavailable' ? (
          <Text>{GOAL_TEXT.unavailable}</Text>
        ) : (
          <>
            <LoadProblem fallback={GOAL_TEXT.loadFailed} onTryAgain={() => reload()} />
          </>
        )}
      </ShellPage>
    );
  }

  const { goal, budget, accounts, history, canEdit, today, firstDay } = detail;
  const money = (value: number) => formatMoney(value, goal.currency);
  const p = progress(goal.balance, goal.target);
  // The account chosen, else the main spending account, else the first (B-2).
  const chosen = accounts.find((a) => a.id === accountId) ?? accounts[0] ?? null;

  function open(next: Panel) {
    setPanel(next);
    setAmount('');
    setAccountId(null);
    setName(goal.name);
    setTarget(targetText(goal.target));
    setDate(goal.targetDate);
    setPickingDate(false);
    setEntry(null);
    setMessage(null);
  }

  function openEntry(picked: GoalEntry) {
    open('entry');
    setEntry(picked);
    setAmount(targetText(picked.amount));
    setDate(picked.occurredOn);
    setNote(picked.description);
    setUndo(null);
  }

  // Delete (and Undo) of the entry being changed, on both halves together.
  async function setDeleted(transferId: string | null, deleted: boolean) {
    if (!client || busy) return;
    setBusy(true);
    setMessage(null);
    const result = await setGoalMoveDeleted(client, transferId, canEdit, deleted);
    if (result.ok) {
      setPanel(null);
      setEntry(null);
      setUndo(deleted ? transferId : null);
      await reload();
    }
    setMessage({ ok: result.ok, text: result.message });
    setBusy(false);
  }

  async function save() {
    if (!client || busy || !panel || panel === 'delete') return;
    setBusy(true);
    setMessage(null);
    const result =
      panel === 'edit'
        ? await changeGoal(client, goal, canEdit, { name, target, date }, today)
        : panel === 'entry'
          ? entry
            ? await changeGoalMove(client, entry, canEdit, { amount, date: date ?? '', note }, firstDay, today)
            : { ok: false as const, message: GOAL_TEXT.unavailable }
          : await moveMoney(client, goal, chosen?.id ?? null, amount, panel);
    if (result.ok) {
      setPanel(null);
      setEntry(null);
      setAmount('');
      setUndo(null);
      await reload();
    }
    setMessage({ ok: result.ok, text: result.message });
    setBusy(false);
  }

  return (
    <ShellPage title={GOAL_TEXT.goalTitle} back={goalsHref(goal.budgetId)} onRefresh={reload}>
      <Card>
        <View style={{ gap: 8, alignItems: 'center' }}>
          <GoalRing share={p.share} label={savedPercent(goal.balance, goal.target)} />
          <Text variant="title" level={2} align="center">
            {money(goal.balance)}
          </Text>
          <Text tone="mid" align="center">
            {GOAL_TEXT.of(money(goal.target))}
          </Text>
          <Text variant="label" align="center">
            {goal.name}
          </Text>
          <Text tone={p.reached ? 'accentInk' : 'ink'} align="center">
            {progressLine(goal)}
          </Text>
          {goal.targetDate ? (
            <Text tone="mid" align="center">
              {targetDateLine(goal.targetDate)}
            </Text>
          ) : null}
        </View>
      </Card>

      {message ? <Banner tone={message.ok ? 'notice' : 'error'} title={message.text} /> : null}
      {canEdit && undo ? (
        <View style={ROW}>
          <Button label={GOAL_TEXT.undo} variant="secondary" disabled={busy} onPress={() => void setDeleted(undo, false)} />
        </View>
      ) : null}

      {canEdit && accounts.length === 0 ? <Text tone="mid">{GOAL_TEXT.noAccount}</Text> : null}
      {canEdit && panel === null ? (
        <View style={ROW}>
          {accounts.length > 0 ? (
            <>
              <Button label={GOAL_TEXT.putIn} onPress={() => open('in')} />
              <Button label={GOAL_TEXT.takeOut} variant="secondary" onPress={() => open('out')} />
            </>
          ) : null}
          <Button label={GOAL_TEXT.edit} variant="secondary" onPress={() => open('edit')} />
          <Button label={GOAL_DELETE_TEXT.button} variant="secondary" onPress={() => setPanel('delete')} />
        </View>
      ) : null}
      {canEdit && panel === 'delete' ? (
        <GoalDeletePanel
          client={client as unknown as GoalDeleteClient}
          goalId={goal.id}
          budget={budget}
          currency={goal.currency}
          accounts={accounts}
          onCancel={() => setPanel(null)}
          onDeleted={(preview) =>
            router.replace(`${goalsHref(goal.budgetId)}&deleted=${encodeURIComponent(doneLine(preview, goal.currency))}`)
          }
        />
      ) : null}
      {canEdit && panel === 'edit' ? (
        <Card>
          <View style={{ gap: 12 }}>
            <Text variant="section" level={2}>
              {GOAL_TEXT.editTitle}
            </Text>
            <Input
              id="goal-edit-name"
              label={GOAL_TEXT.nameLabel}
              maxLength={ACCOUNT_NAME_MAX * 2}
              value={name}
              onChangeText={(text) => {
                setName(text);
                setMessage(null);
              }}
            />
            <Input
              id="goal-edit-target"
              label={GOAL_TEXT.targetLabel(goal.currency)}
              keyboard="decimal-pad"
              maxLength={12}
              value={target}
              onChangeText={(text) => {
                setTarget(text);
                setMessage(null);
              }}
            />
            <Text variant="label">{GOAL_TEXT.dateLabel}</Text>
            {date === null ? (
              <Button
                label={GOAL_TEXT.addDate}
                variant="secondary"
                onPress={() => {
                  setDate(addMonths(today, 1));
                  setPickingDate(true);
                  setMessage(null);
                }}
              />
            ) : (
              <View style={{ gap: 8 }}>
                <DateField label={GOAL_TEXT.dateLabel} shown={longDate(date)} open={pickingDate} onToggle={() => setPickingDate((o) => !o)}>
                  <CalendarPicker
                    value={date}
                    min={today}
                    today={today}
                    onChange={(picked) => {
                      setDate(picked);
                      setPickingDate(false);
                      setMessage(null);
                    }}
                  />
                </DateField>
                <Button
                  label={GOAL_TEXT.removeDate}
                  variant="secondary"
                  onPress={() => {
                    setDate(null);
                    setPickingDate(false);
                    setMessage(null);
                  }}
                />
              </View>
            )}
            <View style={ROW}>
              <Button label={busy ? GOAL_TEXT.saving : GOAL_TEXT.save} onPress={() => void save()} disabled={busy} />
              <Button label={GOAL_TEXT.cancel} variant="secondary" disabled={busy} onPress={() => setPanel(null)} />
            </View>
          </View>
        </Card>
      ) : null}
      {canEdit && panel === 'entry' && entry ? (
        <Card>
          <View style={{ gap: 12 }}>
            <Text variant="section" level={2}>
              {GOAL_TEXT.entryTitle}
            </Text>
            <Input
              id="goal-entry-amount"
              label={GOAL_TEXT.amountLabel(goal.currency)}
              keyboard="decimal-pad"
              maxLength={12}
              value={amount}
              onChangeText={(text) => {
                setAmount(text);
                setMessage(null);
              }}
            />
            {date !== null ? (
              <DateField label={GOAL_TEXT.entryDate} shown={longDate(date)} open={pickingDate} onToggle={() => setPickingDate((o) => !o)}>
                <CalendarPicker
                  value={date}
                  min={firstDay}
                  max={today}
                  today={today}
                  onChange={(picked) => {
                    setDate(picked);
                    setPickingDate(false);
                    setMessage(null);
                  }}
                />
              </DateField>
            ) : null}
            <Input
              id="goal-entry-note"
              label={GOAL_TEXT.noteLabel}
              maxLength={GOAL_NOTE_MAX}
              value={note}
              onChangeText={(text) => {
                setNote(text);
                setMessage(null);
              }}
            />
            <View style={ROW}>
              <Button label={busy ? GOAL_TEXT.saving : GOAL_TEXT.save} onPress={() => void save()} disabled={busy} />
              <Button
                label={busy ? GOAL_TEXT.deleting : GOAL_TEXT.deleteEntry}
                variant="secondary"
                disabled={busy}
                onPress={() => void setDeleted(entry.transferId, true)}
              />
              <Button
                label={GOAL_TEXT.cancel}
                variant="secondary"
                disabled={busy}
                onPress={() => {
                  setPanel(null);
                  setEntry(null);
                }}
              />
            </View>
          </View>
        </Card>
      ) : null}
      {canEdit && (panel === 'in' || panel === 'out') ? (
        <Card>
          <View style={{ gap: 12 }}>
            <Text variant="section" level={2}>
              {panel === 'in' ? GOAL_TEXT.putInTitle : GOAL_TEXT.takeOutTitle}
            </Text>
            <Input
              id="goal-move-amount"
              label={GOAL_TEXT.amountLabel(goal.currency)}
              keyboard="decimal-pad"
              maxLength={12}
              value={amount}
              onChangeText={(text) => {
                setAmount(text);
                setMessage(null);
              }}
            />
            <Text variant="label">{panel === 'in' ? GOAL_TEXT.from : GOAL_TEXT.to}</Text>
            <View style={ROW}>
              {accounts.map((a) => (
                <Chip
                  key={a.id}
                  label={`${a.name} · ${money(a.balance)}`}
                  selected={chosen?.id === a.id}
                  onPress={() => setAccountId(a.id)}
                />
              ))}
            </View>
            <View style={ROW}>
              <Button label={busy ? GOAL_TEXT.saving : GOAL_TEXT.save} onPress={() => void save()} disabled={busy} />
              <Button label={GOAL_TEXT.cancel} variant="secondary" disabled={busy} onPress={() => setPanel(null)} />
            </View>
          </View>
        </Card>
      ) : null}

      <Text tone="mid">{GOAL_TEXT.ownAccount}</Text>

      <Text variant="section" level={2}>
        {GOAL_TEXT.history}
      </Text>
      <Card>
        <View style={{ gap: 12 }}>
          {history.map((item) => {
            const row = (
              <View style={{ ...ROW, justifyContent: 'space-between' }}>
                <View style={{ flexShrink: 1 }}>
                  <Text>{item.description}</Text>
                  <Text variant="small">{formatDate(item.occurredOn)}</Text>
                </View>
                <Text tone={item.moneyIn ? 'ink' : 'mid'}>{formatSigned(item.amount, goal.currency, item.moneyIn)}</Text>
              </View>
            );
            return canEdit && item.editable ? (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityLabel={GOAL_TEXT.openEntry(item.description)}
                disabled={busy}
                onPress={() => openEntry(item)}
              >
                {row}
              </Pressable>
            ) : (
              <View key={item.id}>{row}</View>
            );
          })}
          <View>
            <Text>{GOAL_TEXT.started}</Text>
            <Text variant="small">{formatDate(goal.createdAt)}</Text>
          </View>
        </View>
      </Card>
    </ShellPage>
  );
}
