import { HeaderBlock, Screen, Text } from '@ohh/shared/ui';
import { Redirect } from 'expo-router';
import { ADD_SPENDING_PLACEHOLDER } from '../lib/add-spending';
import { useAuth } from '../lib/session';

// Placeholder Add spending (S6.1 AC2; DIP-S6.1 D-5, B-1). It reads nothing from the database.
// S6.3 replaces this file and reads the budget from the address with readBudgetParam.
export default function AddSpending() {
  const { config, client, state } = useAuth();
  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading') return <Screen state="loading" />;
  return (
    <Screen>
      <HeaderBlock>
        <Text variant="title" tone="onDark" level={1}>
          Add spending
        </Text>
      </HeaderBlock>
      <Text>{ADD_SPENDING_PLACEHOLDER}</Text>
    </Screen>
  );
}
