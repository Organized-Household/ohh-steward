import { Banner, Button, Text } from '@ohh/shared/ui';
import { Redirect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { Chip } from '../../components/Chip';
import { ImportPreview, TemplateCard } from '../../components/ImportPreview';
import { ImportReview } from '../../components/ImportReview';
import { ShellPage } from '../../components/ShellPage';
import {
  asImportClient,
  IMPORT_TEXT,
  importEntries,
  pickImportFile,
  readImportFile,
  type DateOrder,
  type ImportRead,
} from '../../lib/csv-import';
import { transactionsHref } from '../../lib/entries';
import { budgetLabel } from '../../lib/home';
import { phoneImportFiles } from '../../lib/import-files';
import {
  approveRows,
  asReviewClient,
  loadReview,
  removeRows,
  REVIEW_TEXT,
  setRowCategory,
  addCategoryForRow,
  type ReviewRow,
} from '../../lib/import-review';
import type { CategoryTableClient } from '../../lib/categories';
import { useAuth } from '../../lib/session';
import {
  accountsFor,
  asEntryClient,
  defaultAccount,
  ENTRY_TEXT,
  loadForm,
  type FormState,
} from '../../lib/transactions';
import { LoadProblem } from '../../components/LoadProblem';

// Import (S11.7; DIP-S11.7 D-3, pattern AddSpending form; STEW-140 D-3). A parent picks a CSV file
// written to the template; it is read and checked on the phone and shown as a preview. Only Add puts
// the good rows in the household's review list, in one insert; Cancel and leaving save nothing (AC3).
// The review list below shows every waiting row: a parent picks categories (some come remembered),
// then approves rows into entries one by one or with Approve all, or removes them.
// The budgets and accounts offered are the ones Add spending offers: the budgets this person can edit.

export default function Import() {
  const { config, client: supabase, state } = useAuth();
  const client = useMemo(() => (supabase ? asEntryClient(supabase) : null), [supabase]);
  const importClient = useMemo(() => (supabase ? asImportClient(supabase) : null), [supabase]);
  const reviewClient = useMemo(() => (supabase ? asReviewClient(supabase) : null), [supabase]);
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
  const [review, setReview] = useState<ReviewRow[] | null>(null);
  const [reviewMessage, setReviewMessage] = useState<string | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [approvedBudget, setApprovedBudget] = useState<string | null>(null);

  const load = useCallback(async (): Promise<FormState | null> => {
    if (!client) return null;
    const result = await loadForm(client, { budgetId: null, entryId: null });
    setForm(result);
    return result;
  }, [client]);

  const loadList = useCallback(async () => {
    if (!reviewClient) return;
    const rows = await loadReview(reviewClient);
    if (rows) setReview(rows);
    else setReviewError(REVIEW_TEXT.loadFailed);
  }, [reviewClient]);

  useEffect(() => {
    if (state.status !== 'signed-in') return;
    void loadList();
    void load().then((result) => {
      if (result?.status !== 'ok') return;
      setBudgetId(result.budget.id);
      setAccountId(defaultAccount(accountsFor(result.accounts, result.budget.id)));
    });
  }, [load, loadList, state.status]);

  if (!config.ok || !client || !importClient || !reviewClient) return <Redirect href="/" />;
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
            <LoadProblem fallback={ENTRY_TEXT.loadFailed} onTryAgain={() => load()} />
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
    setRead(readImportFile(result.text, ok.today));
  }

  // STEW-176: the file couldn't show its date order, so the person picks it (or changes the pick).
  function readWithOrder(order: DateOrder | null) {
    if (!file) return;
    setMessage(null);
    setRead(readImportFile(file.text, ok.today, order));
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
      setReviewError(null);
      setApprovedBudget(null);
      setReviewMessage(null);
      await loadList();
      return;
    }
    setMessage(result.message);
    if (result.reload) {
      // An account changed since the file was read: load the lists again.
      await load();
    }
  }

  function currencyOf(id: string): string {
    return ok.budgets.find((b) => b.id === id)?.currency ?? budget.currency;
  }

  async function pickCategory(row: ReviewRow, categoryId: string | null) {
    if (!reviewClient) return;
    setReview((rows) => rows?.map((r) => (r.id === row.id ? { ...r, categoryId } : r)) ?? rows);
    const result = await setRowCategory(reviewClient, row.id, categoryId);
    if (!result.ok) {
      setReviewError(result.message);
      await loadList();
    }
  }

  // STEW-169: a new category from a review row, of the row's type, picked on the row at once.
  async function addCategory(row: ReviewRow, name: string): Promise<boolean> {
    if (!supabase || !reviewClient) return false;
    setReviewError(null);
    const householdId = ok.accounts[0]?.householdId ?? null;
    const result = await addCategoryForRow(supabase as unknown as CategoryTableClient, reviewClient, householdId, name, row, ok.categories);
    if (!result.ok) {
      setReviewError(result.message);
      return false;
    }
    setForm({ ...ok, categories: result.categories });
    setReview((rows) => rows?.map((r) => (r.id === row.id ? { ...r, categoryId: result.categoryId } : r)) ?? rows);
    return true;
  }

  async function approve(ids: string[]) {
    if (!reviewClient || busy || ids.length === 0) return;
    const first = review?.find((r) => r.id === ids[0]);
    setBusy(true);
    setReviewError(null);
    setReviewMessage(null);
    const result = await approveRows(reviewClient, ids);
    setBusy(false);
    if (result.ok) {
      setReviewMessage(result.message);
      setApprovedBudget(first?.budgetId ?? null);
    } else {
      setReviewError(result.message);
    }
    await loadList();
  }

  async function remove(ids: string[]) {
    if (!reviewClient || busy || ids.length === 0) return;
    setBusy(true);
    setReviewError(null);
    setReviewMessage(null);
    const result = await removeRows(reviewClient, ids);
    setBusy(false);
    if (result.ok) setReviewMessage(result.message);
    else setReviewError(result.message);
    setApprovedBudget(null);
    await loadList();
  }

  return (
    <ShellPage title={IMPORT_TEXT.title} back="/home">
      <Text tone="mid">{IMPORT_TEXT.intro}</Text>
      <TemplateCard />
      <Text tone="mid">{IMPORT_TEXT.driveHelp}</Text>

      <Button
        label={file ? IMPORT_TEXT.pickAnother : IMPORT_TEXT.pickFile}
        variant={file ? 'secondary' : 'primary'}
        disabled={picking || busy}
        onPress={() => void pick()}
      />
      {file ? <Text tone="mid">{IMPORT_TEXT.fileLine(file.name)}</Text> : null}
      {read && !read.ok && read.dateQuestion ? (
        <View style={{ gap: 8, alignItems: 'flex-start' }}>
          <Text>{IMPORT_TEXT.dateQuestion}</Text>
          <Text tone="mid">{IMPORT_TEXT.dateExample(read.dateQuestion.example)}</Text>
          <Button
            label={IMPORT_TEXT.monthFirstOption(read.dateQuestion.monthFirst)}
            variant="secondary"
            onPress={() => readWithOrder('month-first')}
          />
          <Button
            label={IMPORT_TEXT.dayFirstOption(read.dateQuestion.dayFirst)}
            variant="secondary"
            onPress={() => readWithOrder('day-first')}
          />
        </View>
      ) : read && !read.ok ? (
        <Banner tone="error" title={read.message} />
      ) : null}
      {!read?.ok && message ? <Banner tone="error" title={message} /> : null}

      {read?.ok ? (
        <>
          {read.dates?.picked ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <Text tone="mid">{IMPORT_TEXT.dateOrderLine(read.dates.order)}</Text>
              <Chip label={IMPORT_TEXT.dateOrderChange} selected={false} onPress={() => readWithOrder(null)} />
            </View>
          ) : null}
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
            {/* STEW-171: the budgets wrap across the screen instead of stacking. */}
            {pickingBudget ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignSelf: 'stretch' }}>
                {ok.budgets.map((b) => (
                  <Chip key={b.id} label={budgetLabel(b)} selected={b.id === budget.id} onPress={() => pickBudget(b.id)} />
                ))}
              </View>
            ) : null}
          </View>
          <ImportPreview
            drafts={read.drafts}
            refused={read.refused}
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

      {review ? (
        <ImportReview
          rows={review}
          categories={ok.categories}
          currencyOf={currencyOf}
          busy={busy}
          message={reviewMessage}
          error={reviewError}
          onPickCategory={(row, id) => void pickCategory(row, id)}
          onAddCategory={addCategory}
          onApprove={(ids) => void approve(ids)}
          onRemove={(ids) => void remove(ids)}
        />
      ) : reviewError ? (
        <LoadProblem fallback={reviewError} onTryAgain={() => loadList()} />
      ) : null}
      {approvedBudget ? (
        <Button
          label={REVIEW_TEXT.seeEntries}
          variant="secondary"
          onPress={() => router.push(transactionsHref(approvedBudget))}
        />
      ) : null}
    </ShellPage>
  );
}
