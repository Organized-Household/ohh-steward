// Keeps a screen below the status bar now that no screen has expo-router's header (DIP-UX1 D-1).
import { useThemeColors } from '@ohh/shared/ui';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export function SafeTop({ children }: { children: ReactNode }) {
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  return <View style={{ flex: 1, paddingTop: insets.top, backgroundColor: colors.bg }}>{children}</View>;
}
