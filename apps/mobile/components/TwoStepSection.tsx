// The Two-step sign-in section of Settings (S3.6; DIP-S3.6 D-4). Adults only (B-1 (a)); Settings
// leaves it out for children. Off: one line and "Turn on". On: each authenticator by name with
// Remove, "Add a backup authenticator" while there is only one, and "Turn off" for all of them.
// Removing one, or turning it off, asks first. Set-up itself happens on its own page in the shell.
import { MAX_AUTHENTICATORS } from '@ohh/shared';
import { Banner, Button, Text } from '@ohh/shared/ui';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { useAuth } from '../lib/session';
import {
  TWO_STEP_SETUP_PATH,
  TWO_STEP_TEXT,
  loadAuthenticators,
  removeAuthenticator,
  turnOffTwoStep,
  type Authenticator,
  type AuthenticatorsResult,
} from '../lib/two-step';

type Confirming = { kind: 'remove'; authenticator: Authenticator } | { kind: 'off' } | null;

export function TwoStepSection() {
  const { client, state } = useAuth();
  const router = useRouter();
  const [list, setList] = useState<AuthenticatorsResult | null>(null);
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const signedIn = state.status === 'signed-in';

  const load = useCallback(async () => {
    if (!client) return;
    setList(await loadAuthenticators(client.auth.mfa));
  }, [client]);

  // Read again each time Settings comes into view, so a set-up just finished shows here.
  useFocusEffect(
    useCallback(() => {
      if (signedIn) void load();
    }, [load, signedIn]),
  );

  if (!client) return null;
  const mfa = client.auth.mfa;

  async function change(run: () => ReturnType<typeof turnOffTwoStep>) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const result = await run();
    setBusy(false);
    setConfirming(null);
    setMessage({ ok: result.ok, text: result.message });
    await load();
  }

  const heading = (
    <>
      <Text variant="section" level={2}>
        {TWO_STEP_TEXT.section}
      </Text>
      <Text variant="small">{TWO_STEP_TEXT.hint}</Text>
    </>
  );

  if (list === null) return <View style={{ gap: 12 }}>{heading}</View>;
  if (list.status === 'error') {
    return (
      <View style={{ gap: 12 }}>
        {heading}
        <Banner tone="error" title={TWO_STEP_TEXT.loadFailed} />
        <Button label={TWO_STEP_TEXT.tryAgain} variant="secondary" onPress={() => void load()} />
      </View>
    );
  }

  const authenticators = list.authenticators;
  const banner = message ? <Banner tone={message.ok ? 'notice' : 'error'} title={message.text} /> : null;

  if (authenticators.length === 0) {
    return (
      <View style={{ gap: 12 }}>
        {heading}
        <Text>{TWO_STEP_TEXT.off}</Text>
        {banner}
        <Button label={TWO_STEP_TEXT.turnOn} variant="secondary" onPress={() => router.push(TWO_STEP_SETUP_PATH)} />
      </View>
    );
  }

  if (confirming?.kind === 'off') {
    return (
      <View style={{ gap: 12 }}>
        {heading}
        <Text>{TWO_STEP_TEXT.turnOffConfirm}</Text>
        <Button
          label={busy ? TWO_STEP_TEXT.working : TWO_STEP_TEXT.turnOffYes}
          onPress={() => void change(() => turnOffTwoStep(mfa, authenticators))}
          disabled={busy}
        />
        <Button label={TWO_STEP_TEXT.cancel} variant="secondary" onPress={() => setConfirming(null)} disabled={busy} />
      </View>
    );
  }

  return (
    <View style={{ gap: 12 }}>
      {heading}
      <Text>{TWO_STEP_TEXT.on}</Text>
      {banner}
      {authenticators.map((authenticator) =>
        confirming?.kind === 'remove' && confirming.authenticator.id === authenticator.id ? (
          <View key={authenticator.id} style={{ gap: 8 }}>
            <Text>{TWO_STEP_TEXT.removeConfirm(authenticator.name)}</Text>
            <Button
              label={busy ? TWO_STEP_TEXT.working : TWO_STEP_TEXT.removeYes(authenticator.name)}
              onPress={() => void change(() => removeAuthenticator(mfa, authenticator))}
              disabled={busy}
            />
            <Button label={TWO_STEP_TEXT.cancel} variant="secondary" onPress={() => setConfirming(null)} disabled={busy} />
          </View>
        ) : (
          <View key={authenticator.id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <Text>{authenticator.name}</Text>
            {authenticators.length > 1 ? (
              <Button
                label={TWO_STEP_TEXT.remove}
                variant="secondary"
                onPress={() => {
                  setMessage(null);
                  setConfirming({ kind: 'remove', authenticator });
                }}
                disabled={busy}
              />
            ) : null}
          </View>
        ),
      )}
      {authenticators.length < MAX_AUTHENTICATORS ? (
        <Button label={TWO_STEP_TEXT.addBackup} variant="secondary" onPress={() => router.push(TWO_STEP_SETUP_PATH)} disabled={busy} />
      ) : null}
      <Button
        label={TWO_STEP_TEXT.turnOff}
        variant="secondary"
        onPress={() => {
          setMessage(null);
          setConfirming({ kind: 'off' });
        }}
        disabled={busy}
      />
    </View>
  );
}
