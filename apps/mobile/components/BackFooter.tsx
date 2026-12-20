// The Back bar at the bottom of the screen (DIP-STEW-147 D-1). One full-width row with a left arrow and
// the word Back; the whole row is the tap target. STEW-148: as slim as row 2, no hairline, smaller text. Under the row it leaves the phone's
// bottom safe-area space, so it sits above the home bar (that space is 0 while the environment footer
// shows, since that footer takes it; DIP-UX3 D-3). It uses the same 80% page-coloured fill as row 2,
// so text scrolling under it fades rather than shows through. The screen places it (pinned to the
// bottom, over the page) and leaves its height as space under the content.
import { useFontFamilies, useThemeColors, TITLE_ROW_FILL_OPACITY } from '@ohh/shared/ui';
import { ArrowLeft } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Keyboard, Platform, Pressable, Text as RNText, View, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { keptBottom } from '../lib/footer';
import { BACK_HIT_SLOP, BACK_ICON_SIZE, BACK_ROW_MIN_HEIGHT, BACK_TEXT, BACK_TEXT_LINE_HEIGHT, BACK_TEXT_SIZE, keyboardEvents } from '../lib/back-footer';

export function BackFooter({ onPress, onLayout }: { onPress: () => void; onLayout?: (event: LayoutChangeEvent) => void }) {
  const colors = useThemeColors();
  const fonts = useFontFamilies();
  const insets = useSafeAreaInsets();
  return (
    <View
      onLayout={onLayout}
      style={{ paddingBottom: keptBottom(insets.bottom) }}
    >
      <View
        pointerEvents="none"
        style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: colors.bg, opacity: TITLE_ROW_FILL_OPACITY }}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={BACK_TEXT.label}
        onPress={onPress}
        hitSlop={BACK_HIT_SLOP}
        style={({ pressed }) => ({
          minHeight: BACK_ROW_MIN_HEIGHT,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 16,
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <ArrowLeft size={BACK_ICON_SIZE} color={colors.ink} />
        <RNText style={{ fontFamily: fonts.body[500], fontSize: BACK_TEXT_SIZE, lineHeight: BACK_TEXT_LINE_HEIGHT, color: colors.ink }}>{BACK_TEXT.label}</RNText>
      </Pressable>
    </View>
  );
}

/** B-3 a: true while the keyboard is up, so the bar can step aside for the field being typed in. */
export function useKeyboardUp(): boolean {
  const [up, setUp] = useState(false);
  useEffect(() => {
    const events = keyboardEvents(Platform.OS);
    const shown = Keyboard.addListener(events.show, () => setUp(true));
    const hidden = Keyboard.addListener(events.hide, () => setUp(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return up;
}
