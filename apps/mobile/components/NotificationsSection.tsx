// The Notifications section of Settings (S11.1 AC1, AC2; DIP-S11.1 B-3 (a), D-4). Parents only; off
// until the parent turns it on on this phone, which asks the phone's permission. If the phone says
// no, the section says how to allow it and only the in-app badge shows. Turning off clears the
// app icon's number.
import { Banner, Button, Text } from '@ohh/shared/ui';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { NOTIFICATIONS_SECTION, readNotifyState, turnOff, turnOn } from '../lib/local-notifications';
import { phoneNotifier } from '../lib/notifier';
import { notifyStorage } from '../lib/supabase';

type Shown = 'loading' | 'on' | 'off';

export function NotificationsSection({ userId }: { userId: string }) {
  const [shown, setShown] = useState<Shown>('loading');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void readNotifyState(notifyStorage(), userId).then((state) => {
      if (active) setShown(state === null ? 'off' : 'on');
    });
    return () => {
      active = false;
    };
  }, [userId]);

  async function change(on: boolean) {
    setBusy(true);
    setMessage(null);
    if (on) {
      const result = await turnOn(notifyStorage(), phoneNotifier, userId);
      if (result === 'on') setShown('on');
      else setMessage(result === 'denied' ? NOTIFICATIONS_SECTION.denied : NOTIFICATIONS_SECTION.failed);
    } else if (await turnOff(notifyStorage(), phoneNotifier, userId)) {
      setShown('off');
    } else {
      setMessage(NOTIFICATIONS_SECTION.failed);
    }
    setBusy(false);
  }

  return (
    <View style={{ gap: 12 }}>
      <Text variant="section" level={2}>
        {NOTIFICATIONS_SECTION.heading}
      </Text>
      <Text variant="small">{NOTIFICATIONS_SECTION.about}</Text>
      {shown === 'loading' ? null : (
        <>
          <Text>{shown === 'on' ? NOTIFICATIONS_SECTION.on : NOTIFICATIONS_SECTION.off}</Text>
          {message ? <Banner tone="error" title={message} /> : null}
          <Button
            label={shown === 'on' ? NOTIFICATIONS_SECTION.turnOff : NOTIFICATIONS_SECTION.turnOn}
            variant="secondary"
            disabled={busy}
            onPress={() => void change(shown !== 'on')}
          />
        </>
      )}
    </View>
  );
}
