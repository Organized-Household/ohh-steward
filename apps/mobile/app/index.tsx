import { Redirect } from 'expo-router';
import { ActivityIndicator, Text, View } from 'react-native';
import { SafeTop } from '../components/SafeTop';
import { APP_NAME } from '../lib/app-name';
import { useAuth } from '../lib/session';

// Start screen: a build without valid settings stops here (S1.3); otherwise go to Home
// when a stored session exists, or to Sign in (S3.1 AC4). A sign-in that still owes its two-step
// code goes to the code screen (DIP-S3.6 D-3).
export default function Index() {
  const { config, state } = useAuth();
  if (!config.ok) {
    return (
      <SafeTop>
        <View style={{ padding: 20 }}>
          <Text>{APP_NAME}</Text>
          <Text>This build is not configured</Text>
          <Text>{config.error}</Text>
        </View>
      </SafeTop>
    );
  }
  if (state.status === 'loading') return <ActivityIndicator accessibilityLabel="Loading" />;
  if (state.status === 'needs-code') return <Redirect href="/two-step" />;
  return <Redirect href={state.status === 'signed-in' ? '/home' : '/sign-in'} />;
}
