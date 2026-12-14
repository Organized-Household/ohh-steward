import { Banner, Button, Card, Text, useThemeColors } from '@ohh/shared/ui';
import { Redirect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { Chip } from '../../components/Chip';
import { ShellPage } from '../../components/ShellPage';
import {
  APPROVALS_TEXT,
  approveRequest,
  asApprovalsClient,
  askedWhen,
  declineRequest,
  doneLine,
  itemLine,
  loadApprovals,
  startingPicks,
  type ApprovalsClient,
  type ApprovalsState,
  type PendingCard,
} from '../../lib/approvals';
import type { Category } from '../../lib/categories';
import { initialsOf } from '../../lib/me';
import { formatMoney } from '../../lib/money';
import { useAuth } from '../../lib/session';
import { LoadProblem } from '../../components/LoadProblem';

// Requests to approve (S7.5; DIP-S7.5 D-3; pattern: Approvals). A parent answers each child's
// request to buy: pick the category and the account it's paid from, then Approve or Decline. The
// page sits inside the (app) shell like every other page. The database decides who may answer and
// makes the one expense; this page only says what it decided.
const ROW = { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' } as const;

type OkState = Extract<ApprovalsState, { status: 'ok' }>;

export default function Approvals() {
  const { config, client: supabase, state } = useAuth();
  const client = useMemo(() => (supabase ? asApprovalsClient(supabase) : null), [supabase]);
  const [page, setPage] = useState<ApprovalsState | null>(null);
  // Answers given on this visit, by request id: the done line that replaces the card.
  const [done, setDone] = useState<Map<string, string>>(new Map());

  const load = useCallback(async () => {
    if (!client) return;
    setPage(await loadApprovals(client));
  }, [client]);

  useEffect(() => {
    if (state.status !== 'signed-in') return;
    void load();
  }, [load, state.status]);

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading' || page === null) return <ShellPage title={APPROVALS_TEXT.title} back="/home" state="loading" />;

  if (page.status !== 'ok') {
    return (
      <ShellPage title={APPROVALS_TEXT.title} back="/home" onRefresh={load}>
        {page.status === 'not-parent' ? <Text>{APPROVALS_TEXT.childOnly}</Text> : null}
        {page.status === 'error' ? (
          <>
            <LoadProblem fallback={APPROVALS_TEXT.loadFailed} onTryAgain={() => load()} />
          </>
        ) : null}
      </ShellPage>
    );
  }

  const ok: OkState = page;
  const answered = [...done.entries()].filter(([id]) => !ok.pending.some((c) => c.request.id === id));

  return (
    <ShellPage title={APPROVALS_TEXT.title} back="/home" onRefresh={load}>
      <Text tone="mid">{APPROVALS_TEXT.intro}</Text>

      {answered.map(([id, line]) => (
        <Banner key={id} tone="notice" title={line} />
      ))}

      {ok.pending.length === 0 ? <Text>{APPROVALS_TEXT.none}</Text> : null}
      {ok.pending.map((card) =>
        done.has(card.request.id) ? (
          <Banner key={card.request.id} tone="notice" title={done.get(card.request.id) as string} />
        ) : (
          <RequestToAnswer
            key={card.request.id}
            card={card}
            client={client}
            categories={ok.categories}
            timeZone={ok.timeZone}
            myName={ok.myName}
            onDone={(line) => setDone((current) => new Map(current).set(card.request.id, line))}
            onReload={load}
          />
        ),
      )}

      {ok.earlier.length > 0 ? (
        <View style={{ gap: 8 }}>
          <Text variant="section" level={2}>
            {APPROVALS_TEXT.earlier}
          </Text>
          {ok.earlier.map((row) => (
            <Card key={row.id}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <View style={{ flexShrink: 1, gap: 2 }}>
                  <Text variant="label">{row.what}</Text>
                  <Text variant="small" tone="mid">
                    {row.who}
                  </Text>
                </View>
                <Text variant="small" tone={row.status === 'approved' ? 'ink' : 'mid'}>
                  {APPROVALS_TEXT.status[row.status]}
                </Text>
              </View>
            </Card>
          ))}
        </View>
      ) : null}
    </ShellPage>
  );
}

function RequestToAnswer({
  card,
  client,
  categories,
  timeZone,
  myName,
  onDone,
  onReload,
}: {
  card: PendingCard;
  client: ApprovalsClient;
  categories: readonly Category[];
  timeZone: string | null;
  myName: string;
  onDone: (line: string) => void;
  onReload: () => Promise<void>;
}) {
  const colors = useThemeColors();
  const start = useMemo(() => startingPicks(card, categories), [card, categories]);
  const [categoryId, setCategoryId] = useState<string | null>(start.categoryId);
  const [accountId, setAccountId] = useState<string | null>(start.accountId);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const { request, currency } = card;
  const cash = (amount: number) => formatMoney(amount, currency);

  async function answer(kind: 'approved' | 'declined') {
    if (busy) return;
    if (kind === 'approved' && accountId === null) return;
    setBusy(true);
    setMessage(null);
    const result =
      kind === 'approved'
        ? await approveRequest(client, request.id, categoryId, accountId as string)
        : await declineRequest(client, request.id);
    setBusy(false);
    if (result.ok) {
      onDone(doneLine(card, kind, myName));
      return;
    }
    setMessage(result.message);
    if (result.reload) await onReload();
  }

  return (
    <Card>
      <View style={{ gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View
            accessible={false}
            style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center' }}
          >
            <Text variant="label" tone="ink">
              {initialsOf(card.childName).slice(0, 1)}
            </Text>
          </View>
          <View style={{ flexShrink: 1, flexGrow: 1, gap: 2 }}>
            <Text variant="label">{APPROVALS_TEXT.wantsToBuy(card.childName)}</Text>
            <Text variant="small" tone="mid">
              {APPROVALS_TEXT.asked(askedWhen(request.createdAt, timeZone))}
            </Text>
          </View>
          <Text variant="lead" tone="ink">
            {cash(request.amount)}
          </Text>
        </View>
        <Text>{itemLine(request, categories)}</Text>
        {request.reason ? <Text tone="mid">{`"${request.reason}"`}</Text> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16, borderTopWidth: 1, borderTopColor: colors.hair, paddingTop: 8 }}>
          {card.dailyLimit !== null ? (
            <Fact label={APPROVALS_TEXT.dailyLimit} value={cash(card.dailyLimit)} />
          ) : null}
          {card.moneyLeft !== null ? <Fact label={APPROVALS_TEXT.moneyLeft} value={cash(card.moneyLeft)} /> : null}
        </View>

        <Text variant="label">{APPROVALS_TEXT.category}</Text>
        <View style={ROW}>
          {categories.map((c) => (
            <Chip key={c.id} label={c.name} selected={categoryId === c.id} onPress={() => setCategoryId(c.id)} />
          ))}
          <Chip label={APPROVALS_TEXT.noCategory} selected={categoryId === null} onPress={() => setCategoryId(null)} />
        </View>

        {card.accounts.length > 0 ? (
          <>
            <Text variant="label">{APPROVALS_TEXT.paidFrom}</Text>
            <View style={ROW}>
              {card.accounts.map((a) => (
                <Chip key={a.id} label={a.name} selected={accountId === a.id} onPress={() => setAccountId(a.id)} />
              ))}
            </View>
          </>
        ) : null}

        {message ? <Banner tone="error" title={message} /> : null}
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Button
              label={busy ? APPROVALS_TEXT.saving : APPROVALS_TEXT.decline}
              variant="secondary"
              disabled={busy}
              onPress={() => void answer('declined')}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Button
              label={busy ? APPROVALS_TEXT.saving : APPROVALS_TEXT.approve}
              disabled={busy || accountId === null}
              onPress={() => void answer('approved')}
            />
          </View>
        </View>
      </View>
    </Card>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ gap: 2 }}>
      <Text variant="small" tone="mid">
        {label}
      </Text>
      <Text variant="label">{value}</Text>
    </View>
  );
}
