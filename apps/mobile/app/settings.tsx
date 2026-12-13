import { IDLE_TIMEOUT_MINUTES } from '@ohh/shared';
import { Banner, Button, Input, Screen, Text } from '@ohh/shared/ui';
import { Link, Redirect } from 'expo-router';
import { useEffect, useState } from 'react';
import { EnvironmentLabel } from '../components/EnvironmentLabel';
import { SafeTop } from '../components/SafeTop';
import { TopRow } from '../components/TopRow';
import { settingsDeveloperLinks } from '../lib/design-sample';
import { loadIdleMinutes, saveIdleMinutes } from '../lib/idle-settings';
import { useAuth } from '../lib/session';

// Settings (S3.3 AC3, AC4; DIP-S3.3 D-6). For now it holds the idle timeout only; later
// stories add password, sign out and account deletion to this menu. DIP-UX1: Back and the title on
// top (D-5); the Design sample link at the bottom, on development and preview builds only (D-2).
export default function Settings() {
  const { config, client, state, idle } = useAuth();
  const [minutes, setMinutes] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!client || state.status !== 'signed-in') return;
    let active = true;
    void loadIdleMinutes(client).then((value) => {
      if (active) setMinutes((current) => current || String(value ?? IDLE_TIMEOUT_MINUTES.default));
    });
    return () => {
      active = false;
    };
  }, [client, state.status]);

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading') return <Screen state="loading" />;

  async function save() {
    if (busy || !client) return;
    setBusy(true);
    const result = await saveIdleMinutes(client, minutes);
    if (result.ok) {
      setMinutes(String(result.minutes));
      await idle?.minutesChanged(result.minutes);
    }
    setMessage({ ok: result.ok, text: result.message });
    setBusy(false);
  }

  return (
    <SafeTop>
    <Screen>
      <TopRow title="Settings" fallback="/home" />
      <EnvironmentLabel label={config.label} />
      <Input
        id="idle-timeout"
        label={`Sign me out after this many minutes without use (${IDLE_TIMEOUT_MINUTES.min} to ${IDLE_TIMEOUT_MINUTES.max})`}
        keyboard="number-pad"
        maxLength={3}
        value={minutes}
        onChangeText={(text) => {
          setMinutes(text);
          setMessage(null);
        }}
      />
      {message ? <Banner tone={message.ok ? 'notice' : 'error'} title={message.text} /> : null}
      <Button label="Save" onPress={() => void save()} disabled={busy} />
      {settingsDeveloperLinks(process.env.EXPO_PUBLIC_APP_ENV).map((link) => (
        <Link key={link.href} href={link.href} style={{ paddingVertical: 12 }}>
          <Text tone="mid">{link.label}</Text>
        </Link>
      ))}
    </Screen>
    </SafeTop>
  );
}
