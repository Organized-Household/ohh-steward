import { Screen, Text } from '@ohh/shared/ui';
import { Redirect } from 'expo-router';
import { SafeTop } from '../components/SafeTop';
import { TopRow } from '../components/TopRow';
import { ADD_SPENDING_PLACEHOLDER } from '../lib/add-spending';
import { useAuth } from '../lib/session';

// Placeholder Add spending (S6.1 AC2; DIP-S6.1 D-5, B-1). It reads nothing from the database.
// S6.3 replaces this file and reads the budget from the address with readBudgetParam.
// DIP-UX1 D-5: Back and the title on top, as on Settings.
export default function AddSpending() {
  const { config, client, state } = useAuth();
  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading') return <Screen state="loading" />;
  return (
    <SafeTop>
      <Screen>
        <TopRow title="Add spending" fallback="/home" />
        <Text>{ADD_SPENDING_PLACEHOLDER}</Text>
      </Screen>
    </SafeTop>
  );
}
