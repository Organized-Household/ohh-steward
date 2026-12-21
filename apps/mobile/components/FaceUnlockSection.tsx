// The Face ID section of Settings, under the idle timeout (S11.10 AC1; DIP-S11.10 B-4 (a), B-5 (a),
// D-4, build note 1). Shown only on a phone with a strong face or fingerprint set up. Turning it on
// needs one pass first. The small print says anyone set up on the phone can reopen Steward.
// DIP-STEW-146 (owner, Dec 14): on an iPhone where Face ID is turned off for Steward, the section stays,
// with a line saying how to turn it back on and a button to the iPhone's Settings (D-2). It reads the
// phone again when the app comes back to the front and after a turn-on try that didn't pass (D-3).
import { Banner, Button, Text } from '@ohh/shared/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, View } from 'react-native';
import { phoneBiometrics } from '../lib/biometrics';
import { FACE_TEXT, readFace, turnOffFace, turnOnFace, type BiometricKind } from '../lib/face-unlock';
import { useAuth } from '../lib/session';
import { faceStorage } from '../lib/supabase';

export function FaceUnlockSection({ userId }: { userId: string }) {
  const { faceOn, setFaceOn } = useAuth();
  const [kind, setKind] = useState<BiometricKind | null | 'loading'>('loading');
  const [blocked, setBlocked] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const active = useRef(true);

  const readPhone = useCallback(async () => {
    const [found, isBlocked, face] = await Promise.all([
      phoneBiometrics.available().catch(() => null),
      phoneBiometrics.blocked().catch(() => false),
      readFace(faceStorage(), userId),
    ]);
    if (!active.current) return;
    setKind(found);
    setBlocked(found === null && isBlocked);
    setFaceOn(found !== null && face !== null);
  }, [userId, setFaceOn]);

  useEffect(() => {
    active.current = true;
    void readPhone();
    // D-3: back from the iPhone's Settings, the row shows what is true now.
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') void readPhone();
    });
    return () => {
      active.current = false;
      sub.remove();
    };
  }, [readPhone]);

  if (kind === 'loading') return null;
  if (kind === null && !blocked) return null;

  if (kind === null) {
    // D-2: Face ID is turned off for Steward in the iPhone's Settings.
    return (
      <View style={{ gap: 12 }}>
        <Text variant="section" level={2}>
          {FACE_TEXT.heading['face-id']}
        </Text>
        <Text variant="small">{FACE_TEXT.about}</Text>
        <Text variant="small">{FACE_TEXT.warning}</Text>
        <Text variant="small">{FACE_TEXT.keptNote}</Text>
        <Text>{FACE_TEXT.blocked}</Text>
        <Button label={FACE_TEXT.openSettings} variant="secondary" onPress={() => void Linking.openSettings().catch(() => undefined)} />
      </View>
    );
  }

  async function change(on: boolean) {
    setBusy(true);
    setMessage(null);
    if (on) {
      const result = await turnOnFace({ storage: faceStorage(), biometrics: phoneBiometrics }, userId);
      if (result === 'on') setFaceOn(true);
      else {
        setMessage(result === 'not-passed' ? FACE_TEXT.notPassed : FACE_TEXT.failed);
        // D-3: a Don't Allow on iOS's prompt shows the blocked line at once.
        await readPhone();
      }
    } else if (await turnOffFace(faceStorage(), userId)) {
      setFaceOn(false);
    } else {
      setMessage(FACE_TEXT.failed);
    }
    setBusy(false);
  }

  return (
    <View style={{ gap: 12 }}>
      <Text variant="section" level={2}>
        {FACE_TEXT.heading[kind]}
      </Text>
      <Text variant="small">{FACE_TEXT.about}</Text>
      <Text variant="small">{FACE_TEXT.warning}</Text>
      <Text variant="small">{FACE_TEXT.keptNote}</Text>
      <Text>{faceOn ? FACE_TEXT.on : FACE_TEXT.off}</Text>
      {message ? <Banner tone="error" title={message} /> : null}
      <Button
        label={faceOn ? FACE_TEXT.turnOff[kind] : FACE_TEXT.turnOn[kind]}
        variant="secondary"
        disabled={busy}
        onPress={() => void change(!faceOn)}
      />
    </View>
  );
}
