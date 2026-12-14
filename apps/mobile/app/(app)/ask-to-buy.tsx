import { Banner, Button, Card, Input, Text } from '@ohh/shared/ui';
import { Redirect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { Chip } from '../../components/Chip';
import { ShellPage } from '../../components/ShellPage';
import {
  afterYes,
  ASK_TEXT,
  ASK_TEXT_MAX,
  asAskClient,
  cancelRequest,
  checkAsk,
  EMPTY_ASK,
  headline,
  loadAskToBuy,
  sendLabel,
  sendRequest,
  sentLine,
  typedAmount,
  waitingText,
  type AskField,
  type AskInput,
  type AskState,
  type PendingRequest,
} from '../../lib/ask-to-buy';
import { formatMoney } from '../../lib/money';
import { useAuth } from '../../lib/session';
import { LoadProblem } from '../../components/LoadProblem';

// Ask to buy (S7.4; DIP-S7.4 D-2, B-2; pattern: AskParent). A child under 18 asks a parent before
// buying. The page sits inside the (app) shell like every other page. The database decides who may
// ask and fills the account; this page only says what it decided. Parents answer in S7.5.
const ROW = { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' } as const;

type OkState = Extract<AskState, { status: 'ok' }>;

export default function AskToBuy() {
  const { config, client: supabase, state } = useAuth();
  const client = useMemo(() => (supabase ? asAskClient(supabase) : null), [supabase]);
  const router = useRouter();
  const [page, setPage] = useState<AskState | null>(null);
  const [input, setInput] = useState<AskInput>(EMPTY_ASK);
  const [fieldError, setFieldError] = useState<{ field: AskField; message: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sent, setSent] = useState<PendingRequest | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!client) return;
    setPage(await loadAskToBuy(client));
  }, [client]);

  useEffect(() => {
    if (state.status !== 'signed-in') return;
    void load();
  }, [load, state.status]);

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading' || page === null) return <ShellPage title={ASK_TEXT.title} back="/home" state="loading" />;

  if (page.status !== 'ok') {
    return (
      <ShellPage title={ASK_TEXT.title} back="/home" onRefresh={load}>
        {page.status === 'adult' ? <Text>{ASK_TEXT.adultsOnly}</Text> : null}
        {page.status === 'no-budget' ? <Text>{ASK_TEXT.noBudget}</Text> : null}
        {page.status === 'error' ? (
          <>
            <LoadProblem fallback={ASK_TEXT.loadFailed} onTryAgain={() => load()} />
          </>
        ) : null}
      </ShellPage>
    );
  }

  const ok: OkState = page;
  const currency = ok.budget.currency;
  const cash = (amount: number) => formatMoney(amount, currency);

  function change(next: Partial<AskInput>) {
    setInput((current) => ({ ...current, ...next }));
    setFieldError(null);
    setMessage(null);
    setNotice(null);
  }

  async function send() {
    if (!client || busy) return;
    const checked = checkAsk(input);
    if (!checked.ok) {
      setFieldError({ field: checked.field, message: checked.message });
      return;
    }
    setBusy(true);
    setMessage(null);
    setNotice(null);
    const result = await sendRequest(client, ok, checked.draft);
    setBusy(false);
    if (result.ok) {
      setSent(result.request);
      setInput(EMPTY_ASK);
      await load();
      return;
    }
    if (result.field) setFieldError({ field: result.field, message: result.message });
    else setMessage(result.message);
  }

  async function cancel(request: PendingRequest) {
    if (!client || busy) return;
    setBusy(true);
    setMessage(null);
    setNotice(null);
    const result = await cancelRequest(client, request.id);
    setBusy(false);
    if (result.ok) {
      setSent(null);
      setNotice(ASK_TEXT.cancelled);
      await load();
      return;
    }
    setMessage(result.message);
    if (result.reload) {
      setSent(null);
      await load();
    }
  }

  // After sending: who can see it, and the way back (AC1, AC2).
  if (sent) {
    return (
      <ShellPage title={ASK_TEXT.title} back="/home" onRefresh={load}>
        <Text variant="section" level={2}>
          {ASK_TEXT.waiting}
        </Text>
        <Text>{waitingText(ok.parents, sent.description, cash(sent.amount))}</Text>
        {message ? <Banner tone="error" title={message} /> : null}
        <Button label={ASK_TEXT.backHome} onPress={() => router.replace('/home')} />
        <Button
          label={busy ? ASK_TEXT.cancelling : ASK_TEXT.cancelMine}
          variant="secondary"
          disabled={busy}
          onPress={() => void cancel(sent)}
        />
      </ShellPage>
    );
  }

  const amount = typedAmount(input.amountText);

  return (
    <ShellPage title={ASK_TEXT.title} back="/home" onRefresh={load}>
      {notice ? <Banner tone="notice" title={notice} /> : null}
      {message ? <Banner tone="error" title={message} /> : null}

      {ok.pending.length > 0 ? (
        <View style={{ gap: 8 }}>
          <Text variant="section" level={2}>
            {ASK_TEXT.waiting}
          </Text>
          {ok.pending.map((request) => (
            <Card key={request.id}>
              <View style={{ gap: 4 }}>
                <Text variant="label">
                  {request.description}, {cash(request.amount)}
                </Text>
                <Text variant="small" tone="mid">
                  {sentLine(request)}
                </Text>
                <Button
                  label={busy ? ASK_TEXT.cancelling : ASK_TEXT.cancel}
                  variant="secondary"
                  disabled={busy}
                  onPress={() => void cancel(request)}
                />
              </View>
            </Card>
          ))}
        </View>
      ) : null}

      {ok.money === null ? (
        <Text>{ASK_TEXT.noAccount}</Text>
      ) : (
        <>
          <Text tone="mid">{headline(ok.limit, amount, currency)}</Text>
          <Input
            id="ask-item"
            label={ASK_TEXT.what}
            value={input.item}
            maxLength={ASK_TEXT_MAX}
            onChangeText={(item) => change({ item })}
            error={fieldError?.field === 'item' ? fieldError.message : undefined}
          />
          <Input
            id="ask-amount"
            label={ASK_TEXT.amount}
            keyboard="decimal-pad"
            value={input.amountText}
            onChangeText={(amountText) => change({ amountText })}
            error={fieldError?.field === 'amount' ? fieldError.message : undefined}
          />

          <Text variant="label">{ASK_TEXT.category}</Text>
          <View style={ROW}>
            {ok.categories.map((c) => (
              <Chip key={c.id} label={c.name} selected={input.categoryId === c.id} onPress={() => change({ categoryId: c.id })} />
            ))}
            <Chip label={ASK_TEXT.noCategory} selected={input.categoryId === null} onPress={() => change({ categoryId: null })} />
          </View>

          <Input
            id="ask-reason"
            label={ASK_TEXT.why}
            value={input.reason}
            maxLength={ASK_TEXT_MAX}
            onChangeText={(reason) => change({ reason })}
            error={fieldError?.field === 'reason' ? fieldError.message : undefined}
          />

          <Summary money={ok.money} amount={amount} currency={currency} />

          <Button label={busy ? ASK_TEXT.sending : sendLabel(ok.parents)} disabled={busy} onPress={() => void send()} />
        </>
      )}
    </ShellPage>
  );
}

function Summary({ money, amount, currency }: { money: number; amount: number | null; currency: string }) {
  const after = amount === null ? null : afterYes(money, amount, currency);
  return (
    <Card>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
        <View style={{ gap: 4 }}>
          <Text variant="small" tone="mid">
            {ASK_TEXT.moneyNow}
          </Text>
          <Text variant="label">{formatMoney(money, currency)}</Text>
        </View>
        <View style={{ gap: 4, alignItems: 'flex-end' }}>
          <Text variant="small" tone="mid">
            {ASK_TEXT.ifYes}
          </Text>
          <Text variant="label" tone={after?.short ? 'warn' : 'ink'}>
            {after ? after.text : '–'}
          </Text>
        </View>
      </View>
    </Card>
  );
}
