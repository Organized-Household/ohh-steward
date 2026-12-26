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
  household = false,
  allowReset = true,
  allowUndo = true,
  heading,
}: {
  client: BudgetResetClient;
  budgetId: string;
  currency: string;
  /** Changes whenever the list reads again, so the counts and Undo stay current. */
  reloadKey: unknown;
  onChanged: () => void;
  /** STEW-201: the Household budget (its own warning words). */
  household?: boolean;
  /** STEW-201 B-3 (a): the Transactions list offers no Reset for the Household budget, only Undo. */
  allowReset?: boolean;
  allowUndo?: boolean;
  /** STEW-201 D-5: "Step N of M: ..." over the warning on the do-over screen. */
  heading?: string;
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
      setPreview(result.ok ? { ...result.preview, household } : null);
    });
    return () => {
      live = false;
    };
  }, [client, budgetId, reloadKey, reload, household]);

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
            {heading ? <Text variant="label">{heading}</Text> : null}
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
        <View style={{ gap: 8 }}>
          {heading ? <Text variant="label">{heading}</Text> : null}
          <View style={ROW}>
          {allowUndo && preview.canUndo ? (
            <Button
              label={busy === 'undo' ? BUDGET_RESET_TEXT.undoing : BUDGET_RESET_TEXT.undo}
              variant="secondary"
              disabled={busy !== null}
              onPress={() => void undo()}
            />
          ) : null}
          {allowReset && !isEmpty(preview) ? (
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
        </View>
      )}
    </View>
  );
}
