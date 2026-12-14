import { Button, Banner, Input, Screen, Text } from '@ohh/shared/ui';
import { Redirect } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator } from 'react-native';
import { PoweredByBlock } from '../components/PoweredByBlock';
import { SafeTop } from '../components/SafeTop';
import { useAuth } from '../lib/session';
import { TWO_STEP_CODE_TEXT, verifyTwoStepCode } from '../lib/two-step';

// The two-step code after the password (S3.6; DIP-S3.6 D-3). Outside the (app) group, like Sign in:
// the family banner comes after sign-in finishes. The code is tried against each of the person's
// authenticators, so the backup works too; a good code moves the session to aal2 and the session
// code sends them on to Home. "Use a different account" signs this phone out (local).
export default function TwoStep() {
  const { config, client, state } = useAuth();
  const [code, setCode] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // The typed code goes when the screen does.
  useEffect(() => () => setCode(''), []);

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-in') return <Redirect href="/home" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading') return <ActivityIndicator accessibilityLabel="Loading" />;
  const auth = client.auth;

  async function onContinue() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const result = await verifyTwoStepCode(auth.mfa, code);
    setBusy(false);
    setCode('');
    if (!result.ok) setMessage(result.message);
  }

  async function onOtherAccount() {
    if (busy) return;
    setBusy(true);
    await auth.signOut({ scope: 'local' }).catch(() => undefined);
    setBusy(false);
  }

  return (
    <SafeTop>
      <Screen>
        <PoweredByBlock />
        <Text variant="section" level={1}>
          {TWO_STEP_CODE_TEXT.title}
        </Text>
        <Text>{TWO_STEP_CODE_TEXT.prompt}</Text>
        <Input
          id="two-step-code"
          label={TWO_STEP_CODE_TEXT.label}
          keyboard="number-pad"
          maxLength={9}
          autoCorrect={false}
          autoComplete="one-time-code"
          value={code}
          onChangeText={(text) => {
            setCode(text);
            setMessage(null);
          }}
        />
        {message ? <Banner tone="error" title={message} /> : null}
        <Button label={busy ? TWO_STEP_CODE_TEXT.checking : TWO_STEP_CODE_TEXT.submit} onPress={() => void onContinue()} disabled={busy} />
        <Button label={TWO_STEP_CODE_TEXT.otherAccount} variant="secondary" onPress={() => void onOtherAccount()} disabled={busy} />
      </Screen>
    </SafeTop>
  );
}
