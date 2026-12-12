// The "+" button (S6.1 AC2; DIP-S6.1 D-5): bottom right of a main screen, opens Add spending
// for the budget being looked at. S6.2 passes budgetId; until then it opens Add spending alone.
import { space } from '@ohh/shared';
import { useThemeColors } from '@ohh/shared/ui';
import { useRouter } from 'expo-router';
import { Pressable, View } from 'react-native';
import { addSpendingHref } from '../lib/add-spending';

const SIZE = 60;

export function AddSpendingButton({ budgetId, bottom = 0 }: { budgetId?: string | null; bottom?: number }) {
  const colors = useThemeColors();
  const router = useRouter();
  const bar = (vertical: boolean) => (
    <View
      style={{
        position: 'absolute',
        width: vertical ? 2.5 : 24,
        height: vertical ? 24 : 2.5,
        borderRadius: 1.25,
        backgroundColor: colors.accent,
      }}
    />
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Add spending"
      onPress={() => router.push(addSpendingHref(budgetId))}
      style={{
        position: 'absolute',
        right: space.page,
        bottom: bottom + 26,
        width: SIZE,
        height: SIZE,
        borderRadius: SIZE / 2,
        backgroundColor: colors.dark,
        alignItems: 'center',
        justifyContent: 'center',
        elevation: 6,
        shadowColor: colors.dark,
        shadowOpacity: 0.28,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 10 },
      }}
    >
      {bar(false)}
      {bar(true)}
    </Pressable>
  );
}
