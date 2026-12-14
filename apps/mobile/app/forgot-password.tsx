import { resetRedirectUrl } from '@ohh/shared';
import { Banner, Button, Input, Screen } from '@ohh/shared/ui';
import { Redirect, useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BackFooter, useKeyboardUp } from '../components/BackFooter';
import { PoweredByBlock } from '../components/PoweredByBlock';
import { SafeTop } from '../components/SafeTop';
import { TopRow } from '../components/TopRow';
import { requestPasswordReset } from '../lib/auth-actions';
import { estimatedFooterHeight, footerInset, showBackFooter } from '../lib/back-footer';
import { useAuth } from '../lib/session';
import { resetClientFor } from '../lib/supabase';

// DIP-UX1 D-2, D-5: the title, then the same "Powered by:" and wordmark as Sign in.
// DIP-STEW-147 D-6: Back is the bar at the bottom, as on the signed-in pages; it goes back to Sign in
// when there is no previous screen, and hides while the keyboard is up (B-3 a).
export default function ForgotPassword() {
  const { config } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const keyboardUp = useKeyboardUp();
  const [footerHeight, setFooterHeight] = useState<number | null>(null);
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
    <SafeTop>
      <View style={{ flex: 1 }}>
        <Screen contentBottomInset={footerInset(true, keyboardUp, footerHeight ?? estimatedFooterHeight(insets.bottom))}>
          <TopRow title="Reset your password" />
          <PoweredByBlock />
          <Input id="forgot-email" label="Email" type="email" value={email} onChangeText={setEmail} />
          {message ? <Banner title={message} /> : null}
          <Button label={busy ? 'Sending…' : 'Send reset link'} onPress={onSend} disabled={busy} />
        </Screen>
        {showBackFooter(true, keyboardUp) ? (
          <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}>
            <BackFooter
              onPress={() => (router.canGoBack() ? router.back() : router.replace('/sign-in'))}
              onLayout={(event) => {
                const next = Math.ceil(event.nativeEvent.layout.height);
                if (Number.isFinite(next) && next > 0) setFooterHeight(next);
              }}
            />
          </View>
        ) : null}
      </View>
    </SafeTop>
  );
}
