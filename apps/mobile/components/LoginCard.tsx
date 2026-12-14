import type { MemberLogin } from '@ohh/shared';
import { Card, Text } from '@ohh/shared/ui';
import { View } from 'react-native';
import { ADD_ADULT_TEXT } from '../lib/member-logins';

// The "Login ready" card (DIP-S3.7 B-3, D-5): household code, username and temporary password,
// shown once after Add an adult or Reset password, to share in person. Nothing here is stored.
export function LoginCard({ name, login }: { name: string; login: MemberLogin }) {
  const rows: [string, string][] = [
    [ADD_ADULT_TEXT.householdCode, login.householdCode],
    [ADD_ADULT_TEXT.username, login.username],
    [ADD_ADULT_TEXT.temporaryPassword, login.temporaryPassword],
  ];
  return (
    <View style={{ gap: 8 }}>
      <Text variant="section" level={2}>
        {ADD_ADULT_TEXT.ready(name)}
      </Text>
      <Card>
        {rows.map(([label, value]) => (
          <View key={label} style={{ gap: 2, paddingVertical: 4 }}>
            <Text tone="mid">{label}</Text>
            <Text variant="label">{value}</Text>
          </View>
        ))}
      </Card>
      <Text tone="mid">{ADD_ADULT_TEXT.shownOnlyNow}</Text>
    </View>
  );
}
