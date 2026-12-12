import { Link, Redirect } from 'expo-router';
import { useState } from 'react';
import { Button, Text, TextInput, View } from 'react-native';
import { EnvironmentLabel } from '../components/EnvironmentLabel';
import { APP_NAME } from '../lib/app-name';
import { designSampleEnabled } from '../lib/design-sample';
import { signInWithEmail } from '../lib/auth-actions';
import { useAuth } from '../lib/session';

export default function SignIn() {
  const { config, client, state } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-in') return <Redirect href="/home" />;

  async function onSignIn() {
    if (!client || busy) return;
    setBusy(true);
    setMessage(null);
    const result = await signInWithEmail(client.auth, email, password);
    setBusy(false);
    if (!result.ok) setMessage(result.message);
    else setPassword('');
  }

  return (
    <View>
      <EnvironmentLabel label={config.label} />
      <Text accessibilityRole="header">{APP_NAME}</Text>
      <Text>Email</Text>
      <TextInput
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        textContentType="username"
        accessibilityLabel="Email"
      />
      <Text>Password</Text>
      <TextInput
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoCapitalize="none"
        autoComplete="current-password"
        textContentType="password"
        accessibilityLabel="Password"
      />
      {message ? <Text accessibilityLiveRegion="polite">{message}</Text> : null}
      <Button title={busy ? 'Signing in…' : 'Sign in'} onPress={onSignIn} disabled={busy} />
      <Link href="/forgot-password">Forgot password?</Link>
      {designSampleEnabled() ? <Link href="/design">Design sample</Link> : null}
    </View>
  );
}
