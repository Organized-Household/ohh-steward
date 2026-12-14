// The request card at the top of a parent's Home body, under the notice cards (DIP-S7.5 D-4;
// pattern: Main request card). One pending request: "{name} is asking to buy" / "{item}, {amount}";
// two or more: "{n} requests to answer" / "From {names}". Tapping it opens Requests to approve.
// With nothing to answer it shows nothing.
import { Card, Text } from '@ohh/shared/ui';
import { useRouter } from 'expo-router';
import { Pressable, View } from 'react-native';
import { APPROVALS_PATH, homeCardWords, type RequestSummary } from '../lib/approvals';

export function RequestCard({ summary }: { summary: RequestSummary | null }) {
  const router = useRouter();
  const words = homeCardWords(summary);
  if (!words) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${words.title}. ${words.body}`}
      onPress={() => router.push(APPROVALS_PATH)}
      style={{ marginBottom: 16 }}
    >
      <Card>
        <View style={{ gap: 4 }}>
          <Text variant="label">{words.title}</Text>
          <Text tone="mid">{words.body}</Text>
        </View>
      </Card>
    </Pressable>
  );
}
