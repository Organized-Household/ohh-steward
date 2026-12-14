import { Banner, Button, Text } from '@ohh/shared/ui';
import { Redirect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { Chip } from '../../components/Chip';
import { ImportPreview, TemplateCard } from '../../components/ImportPreview';
import { ShellPage } from '../../components/ShellPage';
import {
  asImportClient,
  IMPORT_TEXT,
  importEntries,
  pickImportFile,
  readImportFile,
  type ImportRead,
} from '../../lib/csv-import';
import { transactionsHref } from '../../lib/entries';
import { budgetLabel } from '../../lib/home';
import { phoneImportFiles } from '../../lib/import-files';
import { useAuth } from '../../lib/session';
import {
  accountsFor,
  asEntryClient,
  defaultAccount,
  ENTRY_TEXT,
  loadForm,
  type FormState,
} from '../../lib/transactions';

// Import (S11.7; DIP-S11.7 D-3, pattern AddSpending form). A parent picks a CSV file written to the
// template; it is read and checked on the phone, shown as a preview, and only Add saves the good rows,
// in one insert through the same rules as Add spending (D-1). Cancel and leaving save nothing (AC3).
// The budgets and accounts offered are the ones Add spending offers: the budgets this person can edit.

export default function Import() {
  const { config, client: supabase, state } = useAuth();
  const client = useMemo(() => (supabase ? asEntryClient(supabase) : null), [supabase]);
  const importClient = useMemo(() => (supabase ? asImportClient(supabase) : null), [supabase]);
  const router = useRouter();
  const [form, setForm] = useState<FormState | null>(null);
  const [budgetId, setBudgetId] = useState<string | null>(null);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [pickingBudget, setPickingBudget] = useState(false);
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [read, setRead] = useState<ImportRead | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (): Promise<FormState | null> => {
    if (!client) return null;
    const result = await loadForm(client, { budgetId: null, entryId: null });
    setForm(result);
    return result;
  }, [client]);

  useEffect(() => {
    if (state.status !== 'signed-in') return;
    void load().then((result) => {
      if (result?.status !== 'ok') return;
      setBudgetId(result.budget.id);
      setAccountId(defaultAccount(accountsFor(result.accounts, result.budget.id)));
    });
  }, [load, state.status]);

  if (!config.ok || !client || !importClient) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading' || state.status === 'locked' || form === null) {
    return <ShellPage title={IMPORT_TEXT.title} back="/home" state="loading" />;
  }

  if (form.status !== 'ok') {
    return (
      <ShellPage title={IMPORT_TEXT.title} back="/home">
        {form.status === 'no-budget' ? <Text>{ENTRY_TEXT.noBudget}</Text> : null}
        {form.status === 'error' || form.status === 'unavailable' || form.status === 'deleted' ? (
          <>
            <Banner tone="error" title={ENTRY_TEXT.loadFailed} />
            <Button label={ENTRY_TEXT.tryAgain} variant="secondary" onPress={() => void load()} />
          </>
        ) : null}
      </ShellPage>
    );
  }

  const ok = form;
  const budget = ok.budgets.find((b) => b.id === budgetId) ?? ok.budget;
  const offered = accountsFor(ok.accounts, budget.id);
  const account = offered.find((a) => a.id === accountId) ?? null;

  function clear() {
    setFile(null);
    setRead(null);
    setMessage(null);
  }

  async function pick() {
    setPicking(true);
    clear();
    const result = await pickImportFile(phoneImportFiles);
    setPicking(false);
    if (result.status === 'canceled') return;
    if (result.status === 'refused') {
      setMessage(result.message);
      return;
    }
    setFile({ name: result.name, text: result.text });
    setRead(readImportFile(result.text, ok.categories, ok.today));
  }

  function pickBudget(id: string) {
    setBudgetId(id);
    setAccountId(defaultAccount(accountsFor(ok.accounts, id)));
    setPickingBudget(false);
    setMessage(null);
  }

  async function add() {
    if (!importClient || !account || !read?.ok || busy) return;
    setBusy(true);
    setMessage(null);
    const result = await importEntries(importClient, account, read.drafts);
    setBusy(false);
    if (result.ok) {
      clear();
      router.replace(transactionsHref(account.budgetId));
      return;
    }
    setMessage(result.message);
    if (result.reload && file) {
      // A category or account changed since the file was read: read it again against the new lists.
      const fresh = await load();
      if (fresh?.status === 'ok') setRead(readImportFile(file.text, fresh.categories, fresh.today));
    }
  }

  return (
    <ShellPage title={IMPORT_TEXT.title} back="/home">
      <Text tone="mid">{IMPORT_TEXT.intro}</Text>
      <TemplateCard />

      <Button
        label={file ? IMPORT_TEXT.pickAnother : IMPORT_TEXT.pickFile}
        variant={file ? 'secondary' : 'primary'}
        disabled={picking || busy}
        onPress={() => void pick()}
      />
      {file ? <Text tone="mid">{IMPORT_TEXT.fileLine(file.name)}</Text> : null}
      {read && !read.ok ? <Banner tone="error" title={read.message} /> : null}
      {!read?.ok && message ? <Banner tone="error" title={message} /> : null}

      {read?.ok ? (
        <>
          <View style={{ gap: 8, alignItems: 'flex-start' }}>
            {ok.budgets.length > 1 ? (
              <Chip
                label={`${budgetLabel(budget)} ⌄`}
                accessibilityLabel={`${IMPORT_TEXT.chooseBudget}, ${budgetLabel(budget)}`}
                selected={false}
                onPress={() => setPickingBudget((open) => !open)}
              />
            ) : (
              <Text tone="mid">{budgetLabel(budget)}</Text>
            )}
            {pickingBudget
              ? ok.budgets.map((b) => (
                  <Chip key={b.id} label={budgetLabel(b)} selected={b.id === budget.id} onPress={() => pickBudget(b.id)} />
                ))
              : null}
          </View>
          <ImportPreview
            drafts={read.drafts}
            refused={read.refused}
            categories={ok.categories}
            currency={budget.currency}
            accounts={offered}
            accountId={account?.id ?? null}
            onPickAccount={(id) => {
              setAccountId(id);
              setMessage(null);
            }}
            busy={busy}
            message={message}
            onAdd={() => void add()}
            onCancel={clear}
          />
        </>
      ) : null}
    </ShellPage>
  );
}
