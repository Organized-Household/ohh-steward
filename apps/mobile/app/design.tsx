import { Redirect } from 'expo-router';
import { View } from 'react-native';
import { Badge, Banner, Button, Card, HeaderBlock, Input, MenuButton, Screen, Text } from '@ohh/shared/ui';
import { SafeTop } from '../components/SafeTop';
import { TopRow } from '../components/TopRow';
import { designSampleEnabled } from '../lib/design-sample';

// S1.4 sample screen with invented content, for checking the look on a phone. Development and
// preview builds only. DIP-UX1 D-5: Back and the title on top; Back goes to Settings, where the link is.
export default function DesignSample() {
  if (!designSampleEnabled()) return <Redirect href="/" />;

  return (
    <SafeTop>
    <Screen>
      <TopRow title="Design sample" fallback="/settings" />
      <HeaderBlock>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <View style={{ flexShrink: 1 }}>
            <Text variant="appBar" tone="onDark">
              Sample household
            </Text>
          </View>
          <MenuButton />
        </View>
        <Text variant="small" tone="soft">
          Left to spend this week
        </Text>
        <Text variant="hero" tone="onDark" level={1}>
          $142.50
        </Text>
        <Badge label="On pace" tone="onDark" />
      </HeaderBlock>

      <Banner title="Allowance expected Friday" message="It shows as expected until it is marked received." />

      <Card>
        <Text variant="section" level={2}>
          Budgets
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 }}>
          <Text variant="body">Groceries</Text>
          <Badge label="$80 left" tone="accent" />
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 }}>
          <Text variant="body">Fun money</Text>
          <Badge label="$12 left" />
        </View>
        <Text variant="small">Shared with parents only</Text>
      </Card>

      <Card>
        <Text variant="section" level={2}>
          Sign in
        </Text>
        <Input id="sample-email" label="Email" type="email" defaultValue="sample@example.com" />
        <Input id="sample-password" label="Password" type="password" error="Enter your password." />
        <Button label="Sign in" />
        <Button label="Add a purchase" variant="accent" />
        <Button label="Forgot password" variant="secondary" />
        <Button label="Saving…" disabled />
      </Card>

      <Banner tone="error" title="Couldn't save" message="Check your connection and try again." />
    </Screen>
    </SafeTop>
  );
}
