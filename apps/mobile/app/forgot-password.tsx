import { resetRedirectUrl } from '@ohh/shared';
import { Link, Redirect } from 'expo-router';
import { useState } from 'react';
import { Button, Text, TextInput, View } from 'react-native';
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
    <View>
      <EnvironmentLabel label={config.label} />
      <Text accessibilityRole="header">Reset your password</Text>
      <Text>Email</Text>
      <TextInput
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        accessibilityLabel="Email"
      />
      {message ? <Text accessibilityLiveRegion="polite">{message}</Text> : null}
      <Button title={busy ? 'Sending…' : 'Send reset link'} onPress={onSend} disabled={busy} />
      <Link href="/sign-in">Back to sign in</Link>
    </View>
  );
}
