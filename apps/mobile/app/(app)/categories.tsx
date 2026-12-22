import { Banner, Button, Card, Input, Text } from '@ohh/shared/ui';
import { Redirect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { KindSwitch } from '../../components/KindSwitch';
import { ShellPage } from '../../components/ShellPage';
import {
  addCategories,
  addDefaultCategories,
  CATEGORY_MESSAGES,
  CATEGORY_NAME_MAX,
  CATEGORY_TEXT,
  deleteCategory,
  loadCategories,
  loadDefaultCategories,
  loadDeletedCategories,
  loadHouseholdId,
  renameCategory,
  restoreCategory,
  setCategoryKind,
  showSuggestion,
  type Category,
  type DefaultCategoriesClient,
  type SaveResult,
} from '../../lib/categories';
import type { CategoryKind } from '../../lib/home';
import { loadMe, type MeResult } from '../../lib/me';
import { useAuth } from '../../lib/session';
import { LoadProblem } from '../../components/LoadProblem';

// Categories (S5.4 AC1–AC4; DIP-S5.4 D-4, D-5). One list for the household, used by every budget.
// Parents add, rename and delete (delete only hides the category; past spending keeps its label).
// With no live categories a parent first sees the suggested starter list (B-1 a). Anyone else who
// opens this address sees the list read-only; the database refuses their changes anyway (D-2).
// S5.5 (DIP-S5.5 B-1 a): parents also see "Deleted categories" with Restore, inside the same page.
// STEW-149 (DIP-STEW-149 D-5): adding asks Money out or Money in (Money out picked); each row shows
// its type, and a parent can switch it. Children see the type without a way to change it.
type Message = { ok: boolean; text: string } | null;
type RowMode = { id: string; kind: 'rename' | 'delete' } | null;

const ROW = { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' } as const;

export default function Categories() {
  const { config, client, state } = useAuth();
  const [me, setMe] = useState<MeResult | null>(null);
  const [householdId, setHouseholdId] = useState<string | null>(null);
  const [list, setList] = useState<Category[] | null | 'error'>(null);
  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState<CategoryKind>('expense');
  // STEW-188: the suggested names come from the database's default list; 'none' when it can't be
  // read or is empty, so no suggestions show.
  const [suggested, setSuggested] = useState<string[] | null | 'none'>(null);
  const [dismissed, setDismissed] = useState(false);
  const [rowMode, setRowMode] = useState<RowMode>(null);
  const [renameText, setRenameText] = useState('');
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);
  const [deleted, setDeleted] = useState<Category[]>([]);

  const reload = useCallback(async () => {
    if (!client) return;
    const [result, gone] = await Promise.all([loadCategories(client), loadDeletedCategories(client)]);
    setList(result ?? 'error');
    setDeleted(gone ?? []);
  }, [client]);

  useEffect(() => {
    if (!client || state.status !== 'signed-in') return;
    let active = true;
    void loadMe(client).then((result) => {
      if (active) setMe(result);
    });
    void loadHouseholdId(client).then((id) => {
      if (active) setHouseholdId(id);
    });
    void loadCategories(client).then((result) => {
      if (active) setList(result ?? 'error');
    });
    void loadDeletedCategories(client).then((gone) => {
      if (active) setDeleted(gone ?? []);
    });
    void loadDefaultCategories(client as unknown as DefaultCategoriesClient).then((defaults) => {
      if (active) setSuggested(defaults && defaults.length > 0 ? defaults.map((d) => d.name) : 'none');
    });
    return () => {
      active = false;
    };
  }, [client, state.status]);

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading' || list === null || me === null || suggested === null) return <ShellPage title={CATEGORY_TEXT.title} back="/home" state="loading" />;

  const isParent = me.status === 'ok' && me.me.role === 'parent';
  const live = list === 'error' ? [] : list;

  async function run(action: () => Promise<SaveResult>, after?: () => void) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const result = await action();
    if (result.ok) after?.();
    if (result.ok || ('reload' in result && result.reload)) await reload();
    setMessage({ ok: result.ok, text: result.message });
    setBusy(false);
  }

  function add() {
    if (!client) return;
    if (!householdId) {
      setMessage({ ok: false, text: CATEGORY_MESSAGES.failed });
      return;
    }
    void run(
      () => addCategories(client, householdId, [newName], live, newKind),
      () => {
        setNewName('');
        setNewKind('expense');
      },
    );
  }

  function addSuggested() {
    // The database picks the household from the caller (STEW-188), so no household id is sent.
    if (!client || !Array.isArray(suggested)) return;
    const picked = suggested;
    void run(() => addDefaultCategories(client as unknown as DefaultCategoriesClient, picked));
  }

  function rename(category: Category) {
    if (!client) return;
    void run(
      () => renameCategory(client, category, renameText, live),
      () => setRowMode(null),
    );
  }

  function switchKind(category: Category) {
    if (!client) return;
    void run(() => setCategoryKind(client, category, category.kind === 'income' ? 'expense' : 'income'));
  }

  function remove(category: Category) {
    if (!client) return;
    void run(
      () => deleteCategory(client, category),
      () => setRowMode(null),
    );
  }

  function restore(category: Category) {
    if (!client) return;
    void run(() => restoreCategory(client, category, live));
  }

  // Only parents may restore, so only parents see the list (the database refuses anyone else).
  const deletedCard =
    isParent && deleted.length > 0 ? (
      <>
        <Text variant="section" level={2}>
          {CATEGORY_TEXT.deletedTitle}
        </Text>
        <Card>
          {deleted.map((category) => (
            <View key={category.id} style={{ ...ROW, justifyContent: 'space-between' }}>
              <View style={{ flexShrink: 1 }}>
                <Text tone="mid">{category.name}</Text>
              </View>
              <Button label={CATEGORY_TEXT.restore} variant="secondary" disabled={busy} onPress={() => restore(category)} />
            </View>
          ))}
        </Card>
      </>
    ) : null;

  const banner = message ? <Banner tone={message.ok ? 'notice' : 'error'} title={message.text} /> : null;

  if (list === 'error') {
    return (
      <ShellPage title={CATEGORY_TEXT.title} back="/home" onRefresh={reload}>
        <LoadProblem fallback={CATEGORY_TEXT.loadFailed} onTryAgain={() => reload()} />
      </ShellPage>
    );
  }

  if (Array.isArray(suggested) && showSuggestion(isParent, live, dismissed)) {
    return (
      <ShellPage title={CATEGORY_TEXT.title} back="/home" onRefresh={reload}>
        <Text variant="section" level={2}>
          {CATEGORY_TEXT.suggestedTitle}
        </Text>
        <Text tone="mid">{CATEGORY_TEXT.suggestedHelp}</Text>
        {banner}
        <Card>
          {suggested.map((name) => (
            <View key={name} style={{ ...ROW, justifyContent: 'space-between' }}>
              <Text>{name}</Text>
              <Button
                label={CATEGORY_TEXT.remove}
                variant="secondary"
                disabled={busy}
                onPress={() => setSuggested((current) => (Array.isArray(current) ? current.filter((n) => n !== name) : current))}
              />
            </View>
          ))}
        </Card>
        <Button
          label={CATEGORY_TEXT.addSuggested}
          onPress={addSuggested}
          disabled={busy || suggested.length === 0}
        />
        <Button
          label={CATEGORY_TEXT.startEmpty}
          variant="secondary"
          disabled={busy}
          onPress={() => {
            setDismissed(true);
            setMessage(null);
          }}
        />
        {deletedCard}
      </ShellPage>
    );
  }

  return (
    <ShellPage title={CATEGORY_TEXT.title} back="/home" onRefresh={reload}>
      {isParent ? (
        <>
          <Input
            id="new-category"
            label={CATEGORY_TEXT.newLabel}
            maxLength={CATEGORY_NAME_MAX * 2}
            value={newName}
            onChangeText={(text) => {
              setNewName(text);
              setMessage(null);
            }}
          />
          <KindSwitch value={newKind} onChange={setNewKind} />
          <Button label={CATEGORY_TEXT.add} onPress={add} disabled={busy} />
        </>
      ) : (
        <Text tone="mid">{CATEGORY_TEXT.readOnly}</Text>
      )}
      {banner}
      {live.length === 0 ? <Text tone="mid">{CATEGORY_TEXT.empty}</Text> : null}
      {live.length > 0 ? (
        <Card>
          {live.map((category) => {
            const mode = rowMode?.id === category.id ? rowMode.kind : null;
            if (isParent && mode === 'rename') {
              return (
                <View key={category.id} style={{ gap: 8 }}>
                  <Input
                    id={`rename-${category.id}`}
                    label={CATEGORY_TEXT.renameLabel(category.name)}
                    maxLength={CATEGORY_NAME_MAX * 2}
                    value={renameText}
                    onChangeText={(text) => {
                      setRenameText(text);
                      setMessage(null);
                    }}
                  />
                  <View style={ROW}>
                    <Button label={CATEGORY_TEXT.save} onPress={() => rename(category)} disabled={busy} />
                    <Button label={CATEGORY_TEXT.cancel} variant="secondary" onPress={() => setRowMode(null)} />
                  </View>
                </View>
              );
            }
            if (isParent && mode === 'delete') {
              return (
                <View key={category.id} style={{ gap: 8 }}>
                  <Text>{CATEGORY_TEXT.confirmDelete(category.name)}</Text>
                  <View style={ROW}>
                    <Button label={CATEGORY_TEXT.delete} onPress={() => remove(category)} disabled={busy} />
                    <Button label={CATEGORY_TEXT.cancel} variant="secondary" onPress={() => setRowMode(null)} />
                  </View>
                </View>
              );
            }
            return (
              <View key={category.id} style={{ ...ROW, justifyContent: 'space-between' }}>
                <View style={{ flexShrink: 1 }}>
                  <Text>{category.name}</Text>
                  <Text variant="small" tone="mid">
                    {CATEGORY_TEXT.kindOf(category.kind ?? 'expense')}
                  </Text>
                </View>
                {isParent ? (
                  <View style={ROW}>
                    <Button
                      label={category.kind === 'income' ? CATEGORY_TEXT.makeMoneyOut : CATEGORY_TEXT.makeMoneyIn}
                      variant="secondary"
                      disabled={busy}
                      onPress={() => {
                        setRowMode(null);
                        switchKind(category);
                      }}
                    />
                    <Button
                      label={CATEGORY_TEXT.rename}
                      variant="secondary"
                      disabled={busy}
                      onPress={() => {
                        setRowMode({ id: category.id, kind: 'rename' });
                        setRenameText(category.name);
                        setMessage(null);
                      }}
                    />
                    <Button
                      label={CATEGORY_TEXT.delete}
                      variant="secondary"
                      disabled={busy}
                      onPress={() => {
                        setRowMode({ id: category.id, kind: 'delete' });
                        setMessage(null);
                      }}
                    />
                  </View>
                ) : null}
              </View>
            );
          })}
        </Card>
      ) : null}
      {deletedCard}
    </ShellPage>
  );
}
