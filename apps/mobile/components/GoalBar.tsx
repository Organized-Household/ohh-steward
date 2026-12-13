// A goal's progress (DIP-S6.8 B-4, D-3): a thin bar on the Goals list and a ring on the Goal screen.
// Theme colours only: the light tint as the track, the accent as the fill. Both are decorative; the
// amounts beside them say the same in words.
import { useThemeColors } from '@ohh/shared/ui';
import { View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

/** share is from 0 to 1. */
export function GoalBar({ share }: { share: number }) {
  const colors = useThemeColors();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ height: 6, borderRadius: 3, backgroundColor: colors.tint, overflow: 'hidden' }}
    >
      <View style={{ width: `${Math.round(share * 100)}%`, height: 6, borderRadius: 3, backgroundColor: colors.accent }} />
    </View>
  );
}

const SIZE = 170;
const STROKE = 16;
const RADIUS = (SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/** share is from 0 to 1; the fill starts at the top and runs clockwise. */
export function GoalRing({ share }: { share: number }) {
  const colors = useThemeColors();
  const filled = Math.min(Math.max(share, 0), 1) * CIRCUMFERENCE;
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ alignItems: 'center' }}>
      <Svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`}>
        <Circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} stroke={colors.tint} strokeWidth={STROKE} fill="none" />
        {filled > 0 ? (
          <Circle
            cx={SIZE / 2}
            cy={SIZE / 2}
            r={RADIUS}
            stroke={colors.accent}
            strokeWidth={STROKE}
            fill="none"
            strokeLinecap={filled >= CIRCUMFERENCE ? 'butt' : 'round'}
            strokeDasharray={`${filled} ${CIRCUMFERENCE}`}
            transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
          />
        ) : null}
      </Svg>
    </View>
  );
}
