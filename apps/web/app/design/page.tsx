import type { Metadata } from 'next';
import { Badge, Banner, Button, Card, HeaderBlock, Input, MenuButton, Screen, Text } from '@ohh/shared/ui';

// S1.4 sample screen: every component in its states, with invented content only. Not linked from
// anywhere and kept out of search results.
export const metadata: Metadata = {
  title: 'Design sample · OHh Steward',
  robots: { index: false, follow: false },
};

export default function DesignSamplePage() {
  return (
    <Screen>
      <HeaderBlock>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text variant="appBar" tone="onDark">
            Sample household
          </Text>
          <MenuButton />
        </div>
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
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
          <Text variant="body">Groceries</Text>
          <Badge label="$80 left" tone="accent" />
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
          <Text variant="body">Fun money</Text>
          <Badge label="$12 left" />
        </div>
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

      <Text variant="section" level={2}>
        Screen states
      </Text>
      <Text variant="bodySmall">Loading, empty and error each have their own message.</Text>
    </Screen>
  );
}
