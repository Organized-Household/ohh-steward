// The Face ID section of Settings, under the idle timeout (S11.10 AC1; DIP-S11.10 B-4 (a), B-5 (a),
// D-4, build note 1). Shown only on a phone with a strong face or fingerprint set up. Turning it on
// needs one pass first. The small print says anyone set up on the phone can reopen Steward.
import { Banner, Button, Text } from '@ohh/shared/ui';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { phoneBiometrics } from '../lib/biometrics';
import { FACE_TEXT, readFace, turnOffFace, turnOnFace, type BiometricKind } from '../lib/face-unlock';
import { useAuth } from '../lib/session';
import { faceStorage } from '../lib/supabase';

export function FaceUnlockSection({ userId }: { userId: string }) {
  const { faceOn, setFaceOn } = useAuth();
  const [kind, setKind] = useState<BiometricKind | null | 'loading'>('loading');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void Promise.all([phoneBiometrics.available().catch(() => null), readFace(faceStorage(), userId)]).then(([found, face]) => {
      if (!active) return;
      setKind(found);
      setFaceOn(found !== null && face !== null);
    });
    return () => {
      active = false;
    };
  }, [userId, setFaceOn]);

  if (kind === 'loading' || kind === null) return null;

  async function change(on: boolean) {
    setBusy(true);
    setMessage(null);
    if (on) {
      const result = await turnOnFace({ storage: faceStorage(), biometrics: phoneBiometrics }, userId);
      if (result === 'on') setFaceOn(true);
      else setMessage(result === 'not-passed' ? FACE_TEXT.notPassed : FACE_TEXT.failed);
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
