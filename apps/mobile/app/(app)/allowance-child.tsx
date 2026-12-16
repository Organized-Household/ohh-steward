import { sizes } from '@ohh/shared';
import { Banner, Button, Card, Input, Text, useThemeColors } from '@ohh/shared/ui';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { CalendarPicker, DateField } from '../../components/CalendarPicker';
import { Chip } from '../../components/Chip';
import { ShellPage } from '../../components/ShellPage';
import { readBudgetParam } from '../../lib/add-spending';
import {
  ALLOWANCE_PATH,
  ALLOWANCE_TEXT,
  asAllowanceClient,
  dayFor,
  defaultDay,
  earliestStart,
  FREQUENCIES,
  FREQUENCY_LABELS,
  LIMIT_TEXT,
  limitLine,
  limitMode,
  loadAllowanceChild,
  markEntryReceived,
  needsLastDayNote,
  pickAccount,
  removeLimit,
  saveLimit,
  saveSchedule,
  setActive,
  WEEKDAY_SHORT,
  WEEKDAYS,
  type AllowanceChildState,
  type AllowanceClient,
  type Frequency,
} from '../../lib/allowance';
import { longDate } from '../../lib/goals';
import { formatMoney } from '../../lib/money';
import { useAuth } from '../../lib/session';
import { LoadProblem } from '../../components/LoadProblem';

// One child's allowance (S7.2 AC1, AC4; DIP-S7.2 D-1, D-5, B-3, B-4): amount, how often, the day,
// when it starts and which account it goes into, then Save. Under the form: Stop allowance or Start
// again, the daily limit (S7.3; DIP-S7.3 D-1), and the history with "Mark received" on an expected
// entry. Writes use the parent's own session; the database decides.
export default function AllowanceChild() {
  const { config, client: supabase, state } = useAuth();
  const client = useMemo(() => (supabase ? asAllowanceClient(supabase) : null), [supabase]);
  const params = useLocalSearchParams<{ budget?: string | string[] }>();
  const budgetId = readBudgetParam(params.budget);
  const [page, setPage] = useState<AllowanceChildState | null>(null);
  const [amount, setAmount] = useState('');
  const [frequency, setFrequency] = useState<Frequency>('weekly');
  const [day, setDay] = useState(6);
  const [startDate, setStartDate] = useState('');
  const [pickingStart, setPickingStart] = useState(false);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    async (fillForm: boolean) => {
      if (!client) return;
      const result = await loadAllowanceChild(client, budgetId);
      setPage(result);
      if (fillForm && result.status === 'ok') {
        const s = result.schedule;
        setAmount(s ? String(s.amount) : '');
        setFrequency(s ? s.frequency : 'weekly');
        setDay(s ? s.day : 6);
        setStartDate(s ? s.startDate : result.today);
        setAccountId(pickAccount(result.accounts, s ? s.destinationId : null));
      }
    },
    [client, budgetId],
  );

  useEffect(() => {
    if (state.status !== 'signed-in') return;
    void load(true);
  }, [load, state.status]);

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading' || page === null) return <ShellPage title={ALLOWANCE_TEXT.title} back={ALLOWANCE_PATH} state="loading" />;

  if (page.status !== 'ok') {
    return (
      <ShellPage title={ALLOWANCE_TEXT.title} back={ALLOWANCE_PATH} onRefresh={() => load(false)}>
        {page.status === 'unavailable' ? (
          <Text tone="mid">{ALLOWANCE_TEXT.unavailable}</Text>
        ) : (
          <>
            <LoadProblem fallback={ALLOWANCE_TEXT.loadFailed} onTryAgain={() => load(true)} />
          </>
        )}
      </ShellPage>
    );
  }

  const ok = page;
  const schedule = ok.schedule;

  async function run(action: () => Promise<{ ok: true } | { ok: false; message: string }>, done: string | null) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const result = await action();
    setBusy(false);
    if (!result.ok) setError(result.message);
    else {
      setNotice(done);
      await load(false);
    }
  }

  const save = () =>
    run(() => saveSchedule(client, ok, { amount, frequency, day, startDate, accountId }), ALLOWANCE_TEXT.saved);

  const limitSection = <DailyLimit client={client} page={ok} onChanged={() => load(false)} />;

  if (!ok.canEdit) {
    return (
      <ShellPage title={ok.name} back={ALLOWANCE_PATH} onRefresh={() => load(false)}>
        <Text tone="mid">{ALLOWANCE_TEXT.grownUp}</Text>
        {limitSection}
      </ShellPage>
    );
  }

  return (
    <ShellPage title={ok.name} back={ALLOWANCE_PATH} onRefresh={() => load(false)}>
      <Input
        id="allowance-amount"
        label={ALLOWANCE_TEXT.amountLabel(ok.currency)}
        keyboard="decimal-pad"
        maxLength={9}
        value={amount}
        onChangeText={(text) => {
          setAmount(text);
          setError(null);
        }}
      />

      <Text variant="label">{ALLOWANCE_TEXT.howOften}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {FREQUENCIES.map((f) => (
          <Chip
            key={f}
            label={FREQUENCY_LABELS[f]}
            selected={frequency === f}
            onPress={() => {
              setFrequency(f);
              setDay((d) => ((f === 'monthly') === (frequency === 'monthly') ? dayFor(f, d) : defaultDay(f)));
            }}
          />
        ))}
      </View>

      <Text variant="label">{ALLOWANCE_TEXT.dayLabel}</Text>
      {frequency === 'monthly' ? (
        <View style={{ gap: 4 }}>
          <Stepper
            label={ALLOWANCE_TEXT.dayOfMonth(day)}
            canGoEarlier={day > 1}
            canGoLater={day < 31}
            onStep={(n) => setDay((d) => Math.min(31, Math.max(1, d + n)))}
          />
          {needsLastDayNote(frequency, day) ? <Text variant="small">{ALLOWANCE_TEXT.lastDayNote}</Text> : null}
        </View>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {WEEKDAY_SHORT.map((label, i) => (
            <Chip key={label} label={label} accessibilityLabel={WEEKDAYS[i]} selected={day === i + 1} onPress={() => setDay(i + 1)} />
          ))}
        </View>
      )}

      <Text variant="label">{ALLOWANCE_TEXT.startsOn}</Text>
      <DateField label={ALLOWANCE_TEXT.startsOn} shown={longDate(startDate)} open={pickingStart} onToggle={() => setPickingStart((o) => !o)}>
        <CalendarPicker
          value={startDate}
          min={earliestStart(ok.today, schedule ? schedule.startDate : null)}
          today={ok.today}
          onChange={(picked) => {
            setStartDate(picked);
            setPickingStart(false);
          }}
        />
      </DateField>

      <Text variant="label">{ALLOWANCE_TEXT.intoAccount}</Text>
      {ok.accounts.length === 0 ? (
        <Text tone="mid">{ALLOWANCE_TEXT.noAccount}</Text>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {ok.accounts.map((a) => (
            <Chip
              key={a.id}
              label={a.isMainSpending ? `${a.name} · ${ALLOWANCE_TEXT.spendingMoney}` : a.name}
              selected={accountId === a.id}
              onPress={() => setAccountId(a.id)}
            />
          ))}
        </View>
      )}

      {error ? <Banner tone="error" title={error} /> : null}
      {notice ? <Banner tone="notice" title={notice} /> : null}
      <Button label={busy ? ALLOWANCE_TEXT.saving : ALLOWANCE_TEXT.save} onPress={() => void save()} disabled={busy} />

      {schedule ? (
        <View style={{ gap: 8 }}>
          {!schedule.active ? <Text tone="mid">{ALLOWANCE_TEXT.stoppedNote}</Text> : null}
          <Button
            label={schedule.active ? ALLOWANCE_TEXT.stop : ALLOWANCE_TEXT.startAgain}
            variant="secondary"
            disabled={busy}
            onPress={() => void run(() => setActive(client, ok, !schedule.active), null)}
          />
        </View>
      ) : null}

      {limitSection}

      <Text variant="section" level={2}>
        {ALLOWANCE_TEXT.history}
      </Text>
      {ok.history.length === 0 ? <Text tone="mid">{ALLOWANCE_TEXT.noHistory}</Text> : null}
      {ok.history.map((h) => (
        <Card key={h.id}>
          <View style={{ gap: 8 }}>
            <Text tone={h.received ? 'good' : 'ink'}>{h.line}</Text>
            {h.canMark ? (
              <Button
                label={ALLOWANCE_TEXT.markReceived}
                variant="accent"
                disabled={busy}
                onPress={() => void run(() => markEntryReceived(client, h.id), null)}
              />
            ) : null}
          </View>
        </Card>
      ))}
    </ShellPage>
  );
}

// The daily-limit section (S7.3 AC1, AC3; DIP-S7.3 D-1). Under 18: the limit, an amount, Save limit
// and Remove limit. 18 or over: a note, and Remove for an old limit the database already ignores.
function DailyLimit({
  client,
  page,
  onChanged,
}: {
  client: AllowanceClient;
  page: Extract<AllowanceChildState, { status: 'ok' }>;
  onChanged: () => Promise<void>;
}) {
  const [amount, setAmount] = useState(page.limit === null ? '' : String(page.limit));
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mode = limitMode(page);

  async function run(action: () => Promise<{ ok: true } | { ok: false; message: string }>, done: string, clear: boolean) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const result = await action();
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setNotice(done);
    if (clear) setAmount('');
    await onChanged();
  }

  const remove =
    page.limit !== null ? (
      <Button
        label={LIMIT_TEXT.remove}
        variant="secondary"
        disabled={busy}
        onPress={() => void run(() => removeLimit(client, page), LIMIT_TEXT.removed, true)}
      />
    ) : null;

  return (
    <View style={{ gap: 8 }}>
      <Text variant="section" level={2}>
        {LIMIT_TEXT.heading}
      </Text>
      {mode === 'form' ? (
        <>
          <Text tone="mid">{LIMIT_TEXT.intro}</Text>
          <Text>{limitLine(page.limit, page.currency)}</Text>
          <Input
            id="daily-limit-amount"
            label={LIMIT_TEXT.amountLabel(page.currency)}
            keyboard="decimal-pad"
            maxLength={9}
            value={amount}
            onChangeText={(text) => {
              setAmount(text);
              setError(null);
            }}
          />
          {error ? <Banner tone="error" title={error} /> : null}
          {notice ? <Banner tone="notice" title={notice} /> : null}
          <Button
            label={busy ? ALLOWANCE_TEXT.saving : LIMIT_TEXT.save}
            disabled={busy}
            onPress={() => void run(() => saveLimit(client, page, amount), LIMIT_TEXT.saved, false)}
          />
          {remove}
        </>
      ) : (
        <>
          <Text tone="mid">{LIMIT_TEXT.adultsOnly}</Text>
          {mode === 'adult-old-limit' && page.limit !== null ? (
            <Text tone="mid">{LIMIT_TEXT.oldLimit(formatMoney(page.limit, page.currency))}</Text>
          ) : null}
          {error ? <Banner tone="error" title={error} /> : null}
          {notice ? <Banner tone="notice" title={notice} /> : null}
          {remove}
        </>
      )}
    </View>
  );
}

function Stepper({
  label,
  canGoEarlier,
  canGoLater,
  onStep,
}: {
  label: string;
  canGoEarlier: boolean;
  canGoLater: boolean;
  onStep: (n: number) => void;
}) {
  const colors = useThemeColors();
  const arrow = (n: number, name: string, disabled: boolean) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => onStep(n)}
      style={{ width: sizes.minTouch, height: sizes.minTouch, alignItems: 'center', justifyContent: 'center' }}
    >
      {n < 0 ? <ChevronLeft size={22} color={disabled ? colors.line : colors.ink} /> : <ChevronRight size={22} color={disabled ? colors.line : colors.ink} />}
    </Pressable>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      {arrow(-1, ALLOWANCE_TEXT.earlier, !canGoEarlier)}
      <View style={{ flex: 1 }}>
        <Text variant="label" align="center">
          {label}
        </Text>
      </View>
      {arrow(1, ALLOWANCE_TEXT.later, !canGoLater)}
    </View>
  );
}
