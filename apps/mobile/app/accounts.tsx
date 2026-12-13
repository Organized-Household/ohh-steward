import { Banner, Button, Input, Screen, Text } from '@ohh/shared/ui';
import { Redirect, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';
import { AccountCard } from '../components/AccountCard';
import { SafeTop } from '../components/SafeTop';
import { TopRow } from '../components/TopRow';
import {
  ACCOUNT_KINDS,
  ACCOUNT_NAME_MAX,
  ACCOUNT_TEXT,
  asAccountsClient,
  addAccount,
  KIND_LABELS,
  loadAccounts,
  type AccountKind,
  type Section,
} from '../lib/accounts';
import { loadHouseholdId } from '../lib/categories';
import { useAuth } from '../lib/session';

// Accounts (S6.7 AC1–AC3; DIP-S6.7 D-2, D-3). One section per budget the person may view, their own
// first. Add account shows only where my_budgets() says the person may edit; the database refuses
// anything else anyway. Archived accounts sit in a collapsed row at the end of each section.
type Message = { ok: boolean; text: string } | null;

const ROW = { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' } as const;

export default function Accounts() {
  const { config, client: supabase, state } = useAuth();
  const client = useMemo(() => (supabase ? asAccountsClient(supabase) : null), [supabase]);
  const router = useRouter();
  const [sections, setSections] = useState<Section[] | null | 'error'>(null);
  const [householdId, setHouseholdId] = useState<string | null>(null);
  const [addingTo, setAddingTo] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<AccountKind>('account');
  const [opening, setOpening] = useState('');
  const [openArchived, setOpenArchived] = useState<ReadonlySet<string>>(new Set());
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    if (!client) return;
    const result = await loadAccounts(client);
    setSections(result ?? 'error');
  }, [client]);

  // Reload whenever the screen comes back into view, so an archive or restore on the detail shows here.
  useFocusEffect(
    useCallback(() => {
      if (!client || !supabase || state.status !== 'signed-in') return;
      let active = true;
      void loadAccounts(client).then((result) => {
        if (active) setSections(result ?? 'error');
      });
      void loadHouseholdId(supabase).then((id) => {
        if (active) setHouseholdId(id);
      });
      return () => {
        active = false;
      };
    }, [client, supabase, state.status]),
  );

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading' || sections === null) return <Screen state="loading" />;

  if (sections === 'error') {
    return (
      <SafeTop>
        <Screen>
          <TopRow title={ACCOUNT_TEXT.title} fallback="/home" />
          <Banner tone="error" title={ACCOUNT_TEXT.loadFailed} />
          <Button label={ACCOUNT_TEXT.tryAgain} variant="secondary" onPress={() => void reload()} />
        </Screen>
      </SafeTop>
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

  return (
    <SafeTop>
      <Screen>
        <TopRow title={ACCOUNT_TEXT.title} fallback="/home" />
        {addingTo === null ? banner : null}
        {sections.map((section) => {
          const { budget } = section;
          const adding = addingTo === budget.id;
          const showArchived = openArchived.has(budget.id);
          return (
            <View key={budget.id} style={{ gap: 12 }}>
              <Text variant="section" level={2}>
                {section.title}
              </Text>
              {section.live.length === 0 ? <Text tone="mid">{ACCOUNT_TEXT.empty}</Text> : null}
              {section.live.map((account) => (
                <AccountCard key={account.id} account={account} onPress={() => open(account.id)} />
              ))}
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
      </Screen>
    </SafeTop>
  );
}
