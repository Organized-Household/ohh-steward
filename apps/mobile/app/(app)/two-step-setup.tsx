import { Banner, Button, Input, Text, useThemeColors } from '@ohh/shared/ui';
import { Redirect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { ShellPage } from '../../components/ShellPage';
import { loadMe } from '../../lib/me';
import { loadPeople } from '../../lib/people';
import { useAuth } from '../../lib/session';
import {
  TWO_STEP_CODE_TEXT,
  TWO_STEP_TEXT,
  cancelSetup,
  confirmSetup,
  isOnlyParent,
  startSetup,
  type PendingSetup,
} from '../../lib/two-step';

// Turning on two-step sign-in, or adding the backup (S3.6; DIP-S3.6 D-4, B-4 (a)). It renders through
// ShellPage, so it has the family banner and Back like every other page. The set-up key, the QR picture
// and the otpauth link live only in this page's state: they are dropped once the code confirms or the
// page closes, and an authenticator left unconfirmed is removed on the way out (build note 3).
type Phase =
  | { phase: 'starting' }
  | { phase: 'failed'; message: string }
  | { phase: 'waiting'; setup: PendingSetup; backup: boolean }
  | { phase: 'done'; backup: boolean };

// The key in groups of four, which is easier to type by hand; authenticator apps ignore the spaces.
const grouped = (secret: string) => secret.replace(/(.{4})(?=.)/g, '$1 ');

export default function TwoStepSetup() {
  const { config, client, state } = useAuth();
  const colors = useThemeColors();
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>({ phase: 'starting' });
  const [code, setCode] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [onlyParent, setOnlyParent] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // The authenticator started here and not yet confirmed; removed if the page closes first.
  const pending = useRef<string | null>(null);
  const signedIn = state.status === 'signed-in';

  const begin = useCallback(async () => {
    if (!client) return;
    const listed = await client.auth.mfa.listFactors();
    const backup = (listed.data?.totp.length ?? 0) > 0;
    const result = await startSetup(client.auth.mfa);
    if (!result.ok) {
      setPhase({ phase: 'failed', message: result.message });
      return;
    }
    pending.current = result.setup.factorId;
    setPhase({ phase: 'waiting', setup: result.setup, backup });
  }, [client]);

  useEffect(() => {
    if (!client || !signedIn) return;
    let active = true;
    setPhase({ phase: 'starting' });
    void begin().then(() => {
      if (!active && pending.current) {
        void cancelSetup(client.auth.mfa, pending.current);
        pending.current = null;
      }
    });
    void Promise.all([loadMe(client), loadPeople(client)]).then(([me, people]) => {
      if (active) setOnlyParent(isOnlyParent(me, people.status === 'ok' ? people.people : null));
    });
    return () => {
      active = false;
      if (pending.current) {
        void cancelSetup(client.auth.mfa, pending.current);
        pending.current = null;
      }
      setCode('');
    };
  }, [client, signedIn, begin, attempt]);

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status !== 'signed-in' || phase.phase === 'starting') {
    return <ShellPage title={TWO_STEP_TEXT.setupTitle} back="/settings" state="loading" />;
  }
  const mfa = client.auth.mfa;

  if (phase.phase === 'failed') {
    return (
      <ShellPage title={TWO_STEP_TEXT.setupTitle} back="/settings">
        <Banner tone="error" title={phase.message} />
        <Button label={TWO_STEP_TEXT.tryAgain} variant="secondary" onPress={() => setAttempt((n) => n + 1)} />
      </ShellPage>
    );
  }

  if (phase.phase === 'done') {
    return (
      <ShellPage title={phase.backup ? TWO_STEP_TEXT.backupTitle : TWO_STEP_TEXT.setupTitle} back="/settings">
        <Banner tone="notice" title={phase.backup ? TWO_STEP_TEXT.doneBackupTitle : TWO_STEP_TEXT.doneTitle} />
        <Text>{TWO_STEP_TEXT.doneBody}</Text>
        {phase.backup ? (
          <Button label={TWO_STEP_TEXT.done} onPress={() => router.back()} />
        ) : (
          <>
            <Text>{TWO_STEP_TEXT.backupOffer}</Text>
            {onlyParent ? <Text tone="mid">{TWO_STEP_TEXT.onlyParent}</Text> : null}
            <Button label={TWO_STEP_TEXT.addBackupNow} onPress={() => setAttempt((n) => n + 1)} />
            <Button label={TWO_STEP_TEXT.skip} variant="secondary" onPress={() => router.back()} />
          </>
        )}
      </ShellPage>
    );
  }

  const { setup, backup } = phase;

  async function onConfirm() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const result = await confirmSetup(mfa, setup.factorId, code);
    setBusy(false);
    setCode('');
    if (!result.ok) {
      setMessage(result.message);
      return;
    }
    // Confirmed: nothing to remove on the way out, and the key and picture leave the state.
    pending.current = null;
    setPhase({ phase: 'done', backup });
  }

  async function onOpenApp() {
    setMessage(null);
    try {
      await Linking.openURL(setup.uri);
    } catch {
      setMessage(TWO_STEP_TEXT.openFailed);
    }
  }

  return (
    <ShellPage title={backup ? TWO_STEP_TEXT.backupTitle : TWO_STEP_TEXT.setupTitle} back="/settings">
      <Text>{TWO_STEP_TEXT.step1}</Text>
      <Button label={TWO_STEP_TEXT.openApp} onPress={() => void onOpenApp()} />
      <Text variant="small">{TWO_STEP_TEXT.qrHint}</Text>
      <View
        accessible
        accessibilityLabel="QR code for your authenticator app"
        style={{ alignSelf: 'center', padding: 12, borderRadius: 12, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.hair }}
      >
        <SvgXml xml={setup.qrSvg} width={200} height={200} />
      </View>
      {/* Hidden until the eye is tapped (owner rule for secret fields); select it to copy by hand. */}
      <Input id="two-step-key" label={TWO_STEP_TEXT.keyLabel} type="password" autoCorrect={false} value={grouped(setup.secret)} onChangeText={() => undefined} />
      <Text>{TWO_STEP_TEXT.step2}</Text>
      <Input
        id="two-step-first-code"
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
      {onlyParent && !backup ? <Text tone="mid">{TWO_STEP_TEXT.onlyParent}</Text> : null}
      {message ? <Banner tone="error" title={message} /> : null}
      <Button label={busy ? TWO_STEP_CODE_TEXT.checking : TWO_STEP_TEXT.confirm} onPress={() => void onConfirm()} disabled={busy} />
    </ShellPage>
  );
}
