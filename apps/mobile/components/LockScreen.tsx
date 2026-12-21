// The lock screen (S11.10; DIP-S11.10 B-1 (a), D-4, build notes 3 and 6). It uses the sign-in
// screens' look and draws nothing from the household: no banner, no names, no reads.
// Unlock asks the phone's face or fingerprint check; "Sign in with password" signs out in full.
// STEW-184 (DIP-STEW-184 D-2): after Sign out with Face ID on, the same screen is the Sign in screen
// for that kept sign-in: "Sign in with Face ID", and "Sign out completely" for a password or another
// person. A cancel there stays on the screen.
import { Banner, Button, Screen, Text } from '@ohh/shared/ui';
import { useState } from 'react';
import { useAuth } from '../lib/session';
import { FACE_TEXT, type BiometricKind } from '../lib/face-unlock';
import { PoweredByBlock } from './PoweredByBlock';
import { SafeTop } from './SafeTop';

export function LockScreen({ kind, afterSignOut = false }: { kind: BiometricKind | null; afterSignOut?: boolean }) {
  const { unlock, signOutFromLock } = useAuth();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function onUnlock() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const outcome = await unlock();
    // On 'unlocked' or 'sign-out' this screen goes away; a non-match or a cancel stays.
    if (outcome === 'try-again') setMessage(FACE_TEXT.tryAgain);
    setBusy(false);
  }

  async function onPassword() {
    if (busy) return;
    setBusy(true);
    await signOutFromLock();
    setBusy(false);
  }

  return (
    <SafeTop>
      <Screen>
        <PoweredByBlock />
        <Text variant="section" level={1}>
          {afterSignOut ? FACE_TEXT.signedOutTitle : FACE_TEXT.lockTitle}
        </Text>
        <Text>{afterSignOut ? FACE_TEXT.signedOutBody : FACE_TEXT.lockBody}</Text>
        {message ? <Banner tone="error" title={message} /> : null}
        {kind ? (
          <Button
            label={busy ? FACE_TEXT.checking : afterSignOut ? FACE_TEXT.signInWith[kind] : FACE_TEXT.unlock[kind]}
            onPress={() => void onUnlock()}
            disabled={busy}
          />
        ) : null}
        <Button
          label={afterSignOut ? FACE_TEXT.signOutCompletely : FACE_TEXT.signIn}
          variant={kind ? 'secondary' : 'primary'}
          onPress={() => void onPassword()}
          disabled={busy}
        />
        {afterSignOut ? (
          <Text variant="small" tone="mid">
            {FACE_TEXT.signOutCompletelyNote}
          </Text>
        ) : null}
      </Screen>
    </SafeTop>
  );
}
