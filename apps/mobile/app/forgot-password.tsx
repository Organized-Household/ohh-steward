import { resetRedirectUrl } from '@ohh/shared';
import { Banner, Button, HeaderBlock, Input, Screen, Text } from '@ohh/shared/ui';
import { Link, Redirect } from 'expo-router';
import { useState } from 'react';
import { EnvironmentLabel } from '../components/EnvironmentLabel';
import { requestPasswordReset } from '../lib/auth-actions';
import { useAuth } from '../lib/session';
import { resetClientFor } from '../lib/supabase';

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
    <Screen>
      <EnvironmentLabel label={config.label} />
      <HeaderBlock>
        <Text variant="hero" tone="onDark" level={1}>
          Reset your password
        </Text>
      </HeaderBlock>
      <Input id="forgot-email" label="Email" type="email" value={email} onChangeText={setEmail} />
      {message ? <Banner title={message} /> : null}
      <Button label={busy ? 'Sending…' : 'Send reset link'} onPress={onSend} disabled={busy} />
      <Link href="/sign-in">
        <Text>Back to sign in</Text>
      </Link>
    </Screen>
  );
}
