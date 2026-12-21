import {
  AUTH_MESSAGES,
  checkFirstPasswordForm,
  firstPasswordUrl,
  KID_MESSAGES,
  MEMBER_MESSAGES,
  memberSignInMessage,
  space,
  usernameSignInUrl,
  type MemberSignInResult,
} from '@ohh/shared';
import { Button, Banner, Input, Screen, Text } from '@ohh/shared/ui';
import { Link, Redirect } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Chip } from '../components/Chip';
import { PoweredByBlock } from '../components/PoweredByBlock';
import { SafeTop } from '../components/SafeTop';
import { signInWithEmail } from '../lib/auth-actions';
import { readHouseholdCode, rememberHouseholdCode } from '../lib/kid-sign-in';
import { afterSignIn, readRemembered, REMEMBER_ME_TEXT } from '../lib/remember-me';
import { FIRST_PASSWORD_TEXT, setFirstPassword, signInWithUsernameSecret, type PhoneMemberSignInResult } from '../lib/member-logins';
import { useAuth } from '../lib/session';
import { householdCodeStorage } from '../lib/supabase';

type Mode = 'email' | 'username' | 'set-password';

// The pause time in the phone's own clock format (DIP-S3.2 D-9).
const formatTime = (date: Date) => date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

function phoneMessage(result: PhoneMemberSignInResult): string | null {
  switch (result.kind) {
    case 'invalid_code':
      return KID_MESSAGES.householdCodeInvalid;
    case 'invalid_username':
      return KID_MESSAGES.usernameInvalid;
    case 'secret_missing':
      return MEMBER_MESSAGES.secretMissing;
    default:
      return memberSignInMessage(result, formatTime);
  }
}

// DIP-UX1 D-2: the FlockPulse layout. Environment label (non-production only), "Powered by:" and
// the wordmark, the fields, Sign in, "Forgot password?", then the switch to the other sign-in.
// S3.7 (DIP-S3.7 B-4, D-5): the Username mode takes a PIN or a password; the server works out which.
// An adult still on a temporary password gets Set your own password here, before any session
// exists. The temporary password stays in this screen's state only and is cleared on leaving.
export default function SignIn() {
  const { config, client, state, notice } = useAuth();
  const [mode, setMode] = useState<Mode>('email');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [householdCode, setHouseholdCode] = useState('');
  const [username, setUsername] = useState('');
  const [secret, setSecret] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [emailRepeat, setEmailRepeat] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [remember, setRemember] = useState(false);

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

  // STEW-182: fill in the email or username kept by Remember me, in its sign-in mode.
  useEffect(() => {
    let active = true;
    void readRemembered(householdCodeStorage()).then((kept) => {
      if (!active || !kept) return;
      setRemember(true);
      if (kept.mode === 'email') setEmail((current) => current || kept.email);
      else {
        setMode('username');
        setUsername((current) => current || kept.username);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-in') return <Redirect href="/home" />;
  // DIP-S3.6 D-3: two-step on, so the code comes next.
  if (state.status === 'needs-code') return <Redirect href="/two-step" />;
  const appEnv = config.config.appEnv;

  function switchMode(next: Mode) {
    setMode(next);
    setMessage(null);
    setPassword('');
    setSecret('');
    setNewPassword('');
    setRepeat('');
    setNewEmail('');
    setEmailRepeat('');
  }

  async function onEmailSignIn() {
    if (!client || busy) return;
    setBusy(true);
    setMessage(null);
    const result = await signInWithEmail(client.auth, email, password);
    if (result.ok) await afterSignIn(householdCodeStorage(), remember, { mode: 'email', email });
    setBusy(false);
    if (!result.ok) setMessage(result.message);
    else setPassword('');
  }

  // A session from either username route: kept on the phone and the household code remembered.
  async function keepSession(result: Extract<MemberSignInResult, { kind: 'signed_in' }>): Promise<boolean> {
    if (!client) return false;
    const { error } = await client.auth.setSession({ access_token: result.accessToken, refresh_token: result.refreshToken });
    if (error) {
      setMessage(memberSignInMessage({ kind: 'failed' }, formatTime));
      return false;
    }
    await rememberHouseholdCode(householdCodeStorage(), householdCode);
    await afterSignIn(householdCodeStorage(), remember, { mode: 'username', username });
    return true;
  }

  async function onUsernameSignIn() {
    if (!client || busy) return;
    setBusy(true);
    setMessage(null);
    const result = await signInWithUsernameSecret(fetch, usernameSignInUrl(appEnv), { householdCode, username, secret });
    if (result.kind === 'signed_in') {
      setSecret('');
      await keepSession(result);
      setBusy(false);
      return;
    }
    setBusy(false);
    if (result.kind === 'password_change_required') {
      // Keep the temporary password for the next step; it is sent once more with the new one.
      setMode('set-password');
      setMessage(null);
      return;
    }
    setSecret('');
    setMessage(phoneMessage(result));
  }

  async function onSetPassword() {
    if (!client || busy) return;
    const problem = checkFirstPasswordForm({ newPassword, repeat, email: newEmail, emailRepeat, temporaryPassword: secret });
    if (problem) {
      setMessage(problem);
      return;
    }
    setBusy(true);
    setMessage(null);
    const result = await setFirstPassword(fetch, firstPasswordUrl(appEnv), {
      householdCode,
      username,
      temporaryPassword: secret,
      newPassword,
      email: newEmail,
    });
    if (result.kind === 'signed_in') {
      const kept = await keepSession(result);
      setBusy(false);
      if (kept) switchMode('username');
      return;
    }
    setBusy(false);
    setMessage(memberSignInMessage(result, formatTime));
  }

  return (
    <SafeTop>
    <Screen>
      {/* STEW-152 follow-up (owner, Dec 15): the whole block, from "Powered by:" down to the last button,
          sits in the middle of the screen with even space above and below. When it is taller than the
          screen (keyboard up, first password), it starts at the top and scrolls as before. */}
      <View style={{ flexGrow: 1, justifyContent: 'center', gap: space.l }}>
      <PoweredByBlock />
      {/* DIP-STEW-184 D-8: a kept Face ID sign-in couldn't be reopened. */}
      {notice ? <Banner tone="notice" title={notice} /> : null}
      {mode === 'email' ? (
        <>
          <Input id="sign-in-email" label="Email" type="email" autoComplete="email" value={email} onChangeText={setEmail} />
          <Input id="sign-in-password" label="Password" type="password" autoComplete="current-password" value={password} onChangeText={setPassword} />
          <RememberMe on={remember} onToggle={() => setRemember((on) => !on)} />
          {message ? <Banner tone="error" title={message} /> : null}
          <Button label={busy ? 'Signing in…' : 'Sign in'} onPress={onEmailSignIn} disabled={busy} />
          <View style={{ alignItems: 'center' }}>
            <Link href="/forgot-password" style={{ paddingVertical: 12 }}>
              <Text tone="mid">Forgot password?</Text>
            </Link>
          </View>
          <Button label="Sign in with a username instead" variant="secondary" onPress={() => switchMode('username')} />
        </>
      ) : mode === 'username' ? (
        <>
          <Input
            id="sign-in-household-code"
            label="Household code"
            value={householdCode}
            onChangeText={setHouseholdCode}
            autoCapitalize="characters"
            autoCorrect={false}
            autoComplete="off"
            maxLength={6}
          />
          <Input
            id="sign-in-username"
            label="Username"
            value={username}
            onChangeText={setUsername}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="username"
          />
          <Input id="sign-in-secret" label="PIN or password" type="password" autoComplete="current-password" value={secret} onChangeText={setSecret} />
          <RememberMe on={remember} onToggle={() => setRemember((on) => !on)} />
          {message ? <Banner tone="error" title={message} /> : null}
          <Button label={busy ? 'Signing in…' : 'Sign in'} onPress={onUsernameSignIn} disabled={busy} />
          <Button label="Sign in with email instead" variant="secondary" onPress={() => switchMode('email')} />
        </>
      ) : (
        <>
          <Text variant="section" level={2}>
            {FIRST_PASSWORD_TEXT.title}
          </Text>
          <Text tone="mid">{FIRST_PASSWORD_TEXT.intro}</Text>
          <Input
            id="first-password-new"
            label={FIRST_PASSWORD_TEXT.newPassword}
            type="password"
            autoComplete="new-password"
            hint={AUTH_MESSAGES.passwordRule}
            value={newPassword}
            onChangeText={setNewPassword}
          />
          <Input
            id="first-password-repeat"
            label={FIRST_PASSWORD_TEXT.repeat}
            type="password"
            autoComplete="new-password"
            value={repeat}
            onChangeText={setRepeat}
          />
          <Input id="first-password-email" label={FIRST_PASSWORD_TEXT.emailLabel} type="email" value={newEmail} onChangeText={setNewEmail} />
          <Input id="first-password-email-repeat" label={FIRST_PASSWORD_TEXT.emailRepeat} type="email" value={emailRepeat} onChangeText={setEmailRepeat} />
          <Text tone="mid">{FIRST_PASSWORD_TEXT.emailHelp}</Text>
          {message ? <Banner tone="error" title={message} /> : null}
          <Button label={busy ? FIRST_PASSWORD_TEXT.saving : FIRST_PASSWORD_TEXT.save} onPress={onSetPassword} disabled={busy} />
          <Button label={FIRST_PASSWORD_TEXT.back} variant="secondary" onPress={() => switchMode('username')} disabled={busy} />
        </>
      )}
      </View>
    </Screen>
    </SafeTop>
  );
}

/** STEW-182: keeps the email or username on this phone after the next sign-in; never the password. */
function RememberMe({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <View style={{ alignItems: 'flex-start' }}>
      <Chip
        label={`${on ? '✓ ' : ''}${REMEMBER_ME_TEXT.label}`}
        accessibilityLabel={on ? REMEMBER_ME_TEXT.on : REMEMBER_ME_TEXT.off}
        selected={on}
        onPress={onToggle}
      />
    </View>
  );
}
