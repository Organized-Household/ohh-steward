import { Badge, Banner, Button, Card, Input, Text } from '@ohh/shared/ui';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { ShellPage } from '../../components/ShellPage';
import {
  ACCOUNT_NAME_MAX,
  ACCOUNT_TEXT,
  amountText,
  asAccountsClient,
  changeAccount,
  formatDate,
  isSpendingMoney,
  KIND_LABELS,
  loadAccount,
  setArchived,
  type AccountDetail,
} from '../../lib/accounts';
import { formatMoney, formatSigned } from '../../lib/money';
import { useAuth } from '../../lib/session';
import { LoadProblem } from '../../components/LoadProblem';

// One account (S6.7 AC1, AC2; DIP-S6.7 D-4; pattern: Goal history): current and opening balance,
// the latest entries, and Archive or Restore where the person may edit. Archive asks in place first.
// An unknown id, or one the person can't view, shows "This account isn't available." (AC3).
// STEW-159: the same people can change a live account's name and opening balance (Edit account);
// the type and the spending-money flag stay as they are. The database's update rule is the gate.
type Message = { ok: boolean; text: string } | null;

const ROW = { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' } as const;

export default function AccountScreen() {
  const { config, client: supabase, state } = useAuth();
  const client = useMemo(() => (supabase ? asAccountsClient(supabase) : null), [supabase]);
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const id = typeof params.id === 'string' ? params.id : '';
  const [detail, setDetail] = useState<AccountDetail | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [opening, setOpening] = useState('');
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    if (!client) return;
    setDetail(await loadAccount(client, id));
  }, [client, id]);

  useEffect(() => {
    if (!client || state.status !== 'signed-in') return;
    let active = true;
    void loadAccount(client, id).then((result) => {
      if (active) setDetail(result);
    });
    return () => {
      active = false;
    };
  }, [client, id, state.status]);

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading' || detail === null) return <ShellPage title={ACCOUNT_TEXT.title} back="/accounts" state="loading" />;

  if (detail.status !== 'ok') {
    return (
      <ShellPage title={ACCOUNT_TEXT.title} back="/accounts" onRefresh={reload}>
        {detail.status === 'unavailable' ? (
          <Text>{ACCOUNT_TEXT.unavailable}</Text>
        ) : (
          <>
            <LoadProblem fallback={ACCOUNT_TEXT.loadFailed} onTryAgain={() => reload()} />
          </>
        )}
      </ShellPage>
    );
  }

  const { account, canEdit, entries } = detail;
  const archived = account.archivedAt !== null;

  async function change(toArchived: boolean) {
    if (!client || busy) return;
    setBusy(true);
    setMessage(null);
    const result = await setArchived(client, account.id, toArchived);
    setConfirming(false);
    if (result.ok) await reload();
    setMessage({ ok: result.ok, text: result.message });
    setBusy(false);
  }

  function startEdit() {
    setName(account.name);
    setOpening(amountText(account.openingBalance));
    setEditing(true);
    setMessage(null);
  }

  async function saveEdit() {
    if (!client || busy) return;
    setBusy(true);
    setMessage(null);
    const result = await changeAccount(client, account, canEdit, { name, opening });
    if (result.ok) {
      setEditing(false);
      await reload();
    }
    setMessage({ ok: result.ok, text: result.message });
    setBusy(false);
  }

  return (
    <ShellPage title={account.name} back="/accounts" onRefresh={reload}>
      <View style={ROW}>
        <Text tone="mid">{KIND_LABELS[account.kind]}</Text>
        {isSpendingMoney(account) ? <Badge label={ACCOUNT_TEXT.spendingMoney} tone="accent" /> : null}
      </View>
      {account.archivedAt !== null ? <Text tone="mid">{ACCOUNT_TEXT.archivedOn(formatDate(account.archivedAt))}</Text> : null}
      <Text variant="title" level={2}>
        {formatMoney(account.currentBalance, account.currency)}
      </Text>
      <Text tone="mid">{ACCOUNT_TEXT.opening(formatMoney(account.openingBalance, account.currency))}</Text>
      {message ? <Banner tone={message.ok ? 'notice' : 'error'} title={message.text} /> : null}
      {canEdit && confirming ? (
        <View style={{ gap: 8 }}>
          <Text>{ACCOUNT_TEXT.confirmArchive(account.name)}</Text>
          <View style={ROW}>
            <Button label={ACCOUNT_TEXT.archiveConfirm} onPress={() => void change(true)} disabled={busy} />
            <Button label={ACCOUNT_TEXT.cancel} variant="secondary" onPress={() => setConfirming(false)} />
          </View>
        </View>
      ) : null}
      {canEdit && !archived && editing ? (
        <Card>
          <View style={{ gap: 12 }}>
            <Text variant="section" level={2}>
              {ACCOUNT_TEXT.editTitle}
            </Text>
            <Input
              id="account-edit-name"
              label={ACCOUNT_TEXT.nameLabel}
              maxLength={ACCOUNT_NAME_MAX * 2}
              value={name}
              onChangeText={(text) => {
                setName(text);
                setMessage(null);
              }}
            />
            <Input
              id="account-edit-opening"
              label={ACCOUNT_TEXT.openingLabel(account.currency)}
              keyboard="decimal-pad"
              maxLength={12}
              value={opening}
              onChangeText={(text) => {
                setOpening(text);
                setMessage(null);
              }}
            />
            <Text variant="small">{ACCOUNT_TEXT.openingNote}</Text>
            <View style={ROW}>
              <Button label={busy ? ACCOUNT_TEXT.saving : ACCOUNT_TEXT.save} onPress={() => void saveEdit()} disabled={busy} />
              <Button label={ACCOUNT_TEXT.cancel} variant="secondary" disabled={busy} onPress={() => setEditing(false)} />
            </View>
          </View>
        </Card>
      ) : null}
      {canEdit && !archived && !confirming && !editing ? (
        <Button label={ACCOUNT_TEXT.edit} variant="secondary" disabled={busy} onPress={startEdit} />
      ) : null}
      {canEdit && !confirming && !editing ? (
        archived ? (
          <Button label={ACCOUNT_TEXT.restore} variant="secondary" disabled={busy} onPress={() => void change(false)} />
        ) : (
          <Button
            label={ACCOUNT_TEXT.archive}
            variant="secondary"
            disabled={busy}
            onPress={() => {
              setConfirming(true);
              setMessage(null);
            }}
          />
        )
      ) : null}
      <Text variant="section" level={2}>
        {ACCOUNT_TEXT.history}
      </Text>
      {entries.length === 0 ? (
        <Text tone="mid">{ACCOUNT_TEXT.noEntries}</Text>
      ) : (
        <Card>
          {entries.map((entry) => (
            <View key={entry.id} style={{ ...ROW, justifyContent: 'space-between' }}>
              <View style={{ flexShrink: 1 }}>
                <Text>{entry.description}</Text>
                <Text variant="small">{formatDate(entry.occurredOn)}</Text>
              </View>
              <Text tone={entry.moneyIn ? 'ink' : 'mid'}>
                {formatSigned(entry.amount, account.currency, entry.moneyIn)}
              </Text>
            </View>
          ))}
        </Card>
      )}
    </ShellPage>
  );
}
