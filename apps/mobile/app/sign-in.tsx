import { KID_MESSAGES, kidSignInMessage, kidSignInUrl } from '@ohh/shared';
import { Button, Banner, Input, Screen, Text } from '@ohh/shared/ui';
import { Link, Redirect } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { EnvironmentLabel } from '../components/EnvironmentLabel';
import { PoweredByBlock } from '../components/PoweredByBlock';
import { SafeTop } from '../components/SafeTop';
import { signInWithEmail } from '../lib/auth-actions';
import { readHouseholdCode, rememberHouseholdCode, signInWithUsername, type PhoneKidSignInResult } from '../lib/kid-sign-in';
import { useAuth } from '../lib/session';
import { householdCodeStorage } from '../lib/supabase';

type Mode = 'email' | 'username';

// The pause time in the phone's own clock format (DIP-S3.2 D-9).
const formatTime = (date: Date) => date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

function phoneMessage(result: PhoneKidSignInResult): string | null {
  switch (result.kind) {
    case 'invalid_code':
      return KID_MESSAGES.householdCodeInvalid;
    case 'invalid_username':
      return KID_MESSAGES.usernameInvalid;
    case 'invalid_pin':
      return KID_MESSAGES.pinInvalid;
    default:
      return kidSignInMessage(result, formatTime);
  }
}

// DIP-UX1 D-2: the FlockPulse layout. Environment label (non-production only), "Powered by:" and
// the wordmark, the fields, Sign in, "Forgot password?", then the switch to the other sign-in.
export default function SignIn() {
  const { config, client, state } = useAuth();
  const [mode, setMode] = useState<Mode>('email');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [householdCode, setHouseholdCode] = useState('');
  const [username, setUsername] = useState('');
  const [pin, setPin] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Fill in the household code remembered after the last child sign-in on this phone (D-8).
  useEffect(() => {
    let active = true;
    void readHouseholdCode(householdCodeStorage()).then((code) => {
      if (active && code) setHouseholdCode((current) => current || code);
    });
    return () => {
      active = false;
    };
  }, []);

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-in') return <Redirect href="/home" />;
  const appEnv = config.config.appEnv;

  function switchMode(next: Mode) {
    setMode(next);
    setMessage(null);
    setPassword('');
    setPin('');
  }

  async function onEmailSignIn() {
    if (!client || busy) return;
    setBusy(true);
    setMessage(null);
    const result = await signInWithEmail(client.auth, email, password);
    setBusy(false);
    if (!result.ok) setMessage(result.message);
    else setPassword('');
  }

  async function onUsernameSignIn() {
    if (!client || busy) return;
    setBusy(true);
    setMessage(null);
    const result = await signInWithUsername(fetch, kidSignInUrl(appEnv), { householdCode, username, pin });
    if (result.kind === 'signed_in') {
      const { error } = await client.auth.setSession({
        access_token: result.accessToken,
        refresh_token: result.refreshToken,
      });
      setPin('');
      setBusy(false);
      if (error) setMessage(kidSignInMessage({ kind: 'failed' }, formatTime));
      else await rememberHouseholdCode(householdCodeStorage(), householdCode);
      return;
    }
    setBusy(false);
    setPin('');
    setMessage(phoneMessage(result));
  }

  return (
    <SafeTop>
    <Screen>
      <EnvironmentLabel label={config.label} />
      <PoweredByBlock />
      {mode === 'email' ? (
        <>
          <Input id="sign-in-email" label="Email" type="email" value={email} onChangeText={setEmail} />
          <Input id="sign-in-password" label="Password" type="password" value={password} onChangeText={setPassword} />
          {message ? <Banner tone="error" title={message} /> : null}
          <Button label={busy ? 'Signing in…' : 'Sign in'} onPress={onEmailSignIn} disabled={busy} />
          <View style={{ alignItems: 'center' }}>
            <Link href="/forgot-password" style={{ paddingVertical: 12 }}>
              <Text tone="mid">Forgot password?</Text>
            </Link>
          </View>
          <Button label="Sign in with a username instead" variant="secondary" onPress={() => switchMode('username')} />
        </>
      ) : (
        <>
          <Input
            id="sign-in-household-code"
            label="Household code"
            value={householdCode}
            onChangeText={setHouseholdCode}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={6}
          />
          <Input
            id="sign-in-username"
            label="Username"
            value={username}
            onChangeText={setUsername}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Input
            id="sign-in-pin"
            label="PIN"
            type="password"
            keyboard="number-pad"
            maxLength={6}
            value={pin}
            onChangeText={setPin}
          />
          {message ? <Banner tone="error" title={message} /> : null}
          <Button label={busy ? 'Signing in…' : 'Sign in'} onPress={onUsernameSignIn} disabled={busy} />
          <Button label="Sign in with email instead" variant="secondary" onPress={() => switchMode('email')} />
        </>
      )}
    </Screen>
    </SafeTop>
  );
}
