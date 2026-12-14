import { Banner, Button, Card, Text } from '@ohh/shared/ui';
import { useState } from 'react';
import { View } from 'react-native';
import {
  changeButtonLabel,
  confirmButtonLabel,
  confirmText,
  savedMessage,
  setParentVisibility,
  stateLine,
  VISIBILITY_TEXT,
  type VisibilityCardMode,
  type VisibilityClient,
} from '../lib/visibility';

// "Privacy between parents" on People (S5.3; DIP-S5.3 B-1 a, D-1, D-2). The owner sees the state
// and a button that names what it does, then an inline confirm; any other parent sees the state
// read-only. It renders inside People's ShellPage, so it sits in the fixed app shell.
type Message = { ok: boolean; text: string } | null;

export function VisibilityCard({
  mode,
  client,
  householdId,
  parentVisibility,
  otherParent,
  onSaved,
}: {
  mode: VisibilityCardMode;
  client: VisibilityClient;
  householdId: string;
  parentVisibility: boolean;
  otherParent: string | null;
  onSaved: (parentVisibility: boolean) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  if (mode === 'hidden') return null;

  async function save() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const result = await setParentVisibility(client, householdId, !parentVisibility);
    setBusy(false);
    setConfirming(false);
    if (result.ok) {
      setMessage({ ok: true, text: savedMessage(result.parentVisibility) });
      onSaved(result.parentVisibility);
    } else {
      setMessage({ ok: false, text: result.message });
    }
  }

  return (
    <>
      <Text variant="section" level={2}>
        {VISIBILITY_TEXT.heading}
      </Text>
      <Card>
        <View style={{ gap: 8, paddingVertical: 6 }}>
          <Text>{stateLine(parentVisibility)}</Text>
          {message ? <Banner tone={message.ok ? 'notice' : 'error'} title={message.text} /> : null}
          {mode === 'read-only' ? <Text tone="mid">{VISIBILITY_TEXT.ownerOnly}</Text> : null}
          {mode === 'owner' && confirming ? (
            <View style={{ gap: 8 }}>
              <Text>{confirmText(parentVisibility, otherParent)}</Text>
              <Button label={busy ? VISIBILITY_TEXT.saving : confirmButtonLabel(parentVisibility)} onPress={() => void save()} disabled={busy} />
              <Button label={VISIBILITY_TEXT.cancel} variant="secondary" onPress={() => setConfirming(false)} disabled={busy} />
            </View>
          ) : null}
          {mode === 'owner' && !confirming ? (
            <Button
              label={changeButtonLabel(parentVisibility)}
              variant="secondary"
              onPress={() => {
                setMessage(null);
                setConfirming(true);
              }}
            />
          ) : null}
        </View>
      </Card>
    </>
  );
}
