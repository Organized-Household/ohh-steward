// STEW-200 D-6: Reset budget and Undo reset, at the end of the Transactions list for the budget on screen.
// Shown only to whoever may reset that budget (the database's can_reset). Reset opens the warning Joseph
// asked for (Dec 26), with a red confirm that names the act next to Cancel.
import { Banner, Button, Card, Text } from '@ohh/shared/ui';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import {
  BUDGET_RESET_TEXT,
  confirmLabel,
  doneLine,
  isEmpty,
  loadResetPreview,
  resetBudget,
  undoReset,
  undoneLine,
  warningLines,
  warningTitle,
  type BudgetResetClient,
  type BudgetResetPreview,
} from '../lib/budget-reset';

const ROW = { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' } as const;

export function BudgetResetSection({
  client,
  budgetId,
  currency,
  reloadKey,
  onChanged,
}: {
  client: BudgetResetClient;
  budgetId: string;
  currency: string;
  /** Changes whenever the list reads again, so the counts and Undo stay current. */
  reloadKey: unknown;
  onChanged: () => void;
}) {
  const [preview, setPreview] = useState<BudgetResetPreview | null>(null);
  const [warning, setWarning] = useState(false);
  const [busy, setBusy] = useState<'reset' | 'undo' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    void loadResetPreview(client, budgetId).then((result) => {
      if (!live) return;
      setPreview(result.ok ? result.preview : null);
    });
    return () => {
      live = false;
    };
  }, [client, budgetId, reloadKey, reload]);

  useEffect(() => {
    setWarning(false);
    setMessage(null);
    setDone(null);
  }, [budgetId]);

  if (!preview || !preview.canReset) return null;

  async function reset() {
    if (!preview || busy) return;
    setBusy('reset');
    const result = await resetBudget(client, preview);
    setBusy(null);
    if (result.status === 'ok') {
      setWarning(false);
      setMessage(null);
      setDone(doneLine(preview));
      onChanged();
    } else {
      // Reviewer's condition on STEW-199 carried over: never reset other counts than the warning showed.
      setMessage(result.message);
      if (result.status === 'changed') setWarning(false);
    }
    setReload((n) => n + 1);
  }

  async function undo() {
    if (busy) return;
    setBusy('undo');
    const result = await undoReset(client, budgetId);
    setBusy(null);
    if (result.ok) {
      setMessage(null);
      setDone(undoneLine(result.entries));
      onChanged();
    } else {
      setDone(null);
      setMessage(result.message);
    }
    setReload((n) => n + 1);
  }

  return (
    <View style={{ gap: 12 }}>
      {message ? <Banner tone="error" title={message} /> : null}
      {done ? <Banner title={done} /> : null}
      {warning ? (
        <Card>
          <View style={{ gap: 12 }}>
            <Text variant="section" level={2}>
              {warningTitle(preview)}
            </Text>
            {warningLines(preview, currency).map((line) => (
              <Text key={line}>{line}</Text>
            ))}
            <View style={ROW}>
              <Button
                label={busy === 'reset' ? BUDGET_RESET_TEXT.resetting : confirmLabel(preview)}
                variant="danger"
                disabled={busy !== null}
                onPress={() => void reset()}
              />
              <Button label={BUDGET_RESET_TEXT.cancel} variant="secondary" disabled={busy !== null} onPress={() => setWarning(false)} />
            </View>
          </View>
        </Card>
      ) : (
        <View style={ROW}>
          {preview.canUndo ? (
            <Button
              label={busy === 'undo' ? BUDGET_RESET_TEXT.undoing : BUDGET_RESET_TEXT.undo}
              variant="secondary"
              disabled={busy !== null}
              onPress={() => void undo()}
            />
          ) : null}
          {!isEmpty(preview) ? (
            <Button
              label={BUDGET_RESET_TEXT.button}
              variant="secondary"
              disabled={busy !== null}
              onPress={() => {
                setDone(null);
                setMessage(null);
                setWarning(true);
              }}
            />
          ) : null}
        </View>
      )}
    </View>
  );
}
