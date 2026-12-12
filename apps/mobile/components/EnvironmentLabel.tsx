import { Text } from 'react-native';

// Shown on non-production builds only (S1.3 AC3); S3.1 also shows it on the sign-in screens.
export function EnvironmentLabel({ label }: { label: string | null }) {
  if (!label) return null;
  return <Text accessibilityRole="text">{label}</Text>;
}
