import { resetRedirectUrl } from '@ohh/shared';
import { Banner, Button, Input, Screen } from '@ohh/shared/ui';
import { Redirect } from 'expo-router';
import { useState } from 'react';
import { EnvironmentLabel } from '../components/EnvironmentLabel';
import { PoweredByBlock } from '../components/PoweredByBlock';
import { SafeTop } from '../components/SafeTop';
import { TopRow } from '../components/TopRow';
import { requestPasswordReset } from '../lib/auth-actions';
import { useAuth } from '../lib/session';
import { resetClientFor } from '../lib/supabase';

// DIP-UX1 D-2, D-5: Back and the title, then the same "Powered by:" and wordmark as Sign in.
export default function ForgotPassword() {
  const { config } = useAuth();
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!config.ok) return <Redirect href="/" />;
  const settings = config.config;

  async function onSend() {
    if (busy) return;
    setBusy(true);
    const result = await requestPasswordReset(
      resetClientFor(settings).auth,
      email,
      resetRedirectUrl(settings.appEnv),
    );
    setBusy(false);
    setMessage(result.message);
  }

  return (
    <SafeTop>
    <Screen>
      <TopRow title="Reset your password" fallback="/sign-in" />
      <EnvironmentLabel label={config.label} />
      <PoweredByBlock />
      <Input id="forgot-email" label="Email" type="email" value={email} onChangeText={setEmail} />
      {message ? <Banner title={message} /> : null}
      <Button label={busy ? 'Sending…' : 'Send reset link'} onPress={onSend} disabled={busy} />
    </Screen>
    </SafeTop>
  );
}
