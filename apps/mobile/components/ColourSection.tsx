// The Colours section of Settings (S1.6 AC1, AC2, AC4; DIP-S1.6 D-6; pattern: the mockup's
// Preferences page). A preview card in the current pair, then the five pairs as a radio group.
// Parents choose; the whole app repaints under their finger, which is the live preview. Everyone
// else sees the same rows, disabled, with a line saying parents choose. The database refuses them
// anyway (D-3). Disabled rows keep full colour, so their text keeps its contrast. The preview's
// figures are sample text, never the family's money.
import { COLOR_PAIR_NAMES, colorPairs, type ColorPairName } from '@ohh/shared';
import { Banner, HeaderBlock, Text, useThemeColors } from '@ohh/shared/ui';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { COLOUR_PAIR_WORDS, COLOUR_TEXT } from '../lib/colour-pair';
import { useColourPair } from './ColourPairProvider';

export function ColourSection({ canChange }: { canChange: boolean }) {
  const colors = useThemeColors();
  const { pair, choose } = useColourPair();
  const [error, setError] = useState<string | null>(null);

  async function pick(next: ColorPairName) {
    if (!canChange || next === pair) return;
    setError(null);
    const result = await choose(next);
    if (result && !result.ok) setError(result.message);
  }

  return (
    <View style={{ gap: 12 }}>
      <Text variant="section" level={2}>
        {COLOUR_TEXT.title}
      </Text>
      <Text variant="small">{COLOUR_TEXT.previewLabel}</Text>
      <HeaderBlock>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text variant="label" tone="soft">
            {COLOUR_TEXT.previewTitle}
          </Text>
          <View
            style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' }}
          >
            <Text variant="label" tone="dark">
              {COLOUR_TEXT.previewInitial}
            </Text>
          </View>
        </View>
        <Text variant="title" tone="onDark">
          {COLOUR_TEXT.previewAmount}
        </Text>
        <Text variant="small" tone="soft">
          {COLOUR_TEXT.previewNote}
        </Text>
        <View style={{ height: 6, borderRadius: 3, backgroundColor: colors.track, marginTop: 12, overflow: 'hidden' }}>
          <View style={{ width: '73%', height: '100%', borderRadius: 3, backgroundColor: colors.accent }} />
        </View>
      </HeaderBlock>
      <View accessibilityRole="radiogroup" accessibilityLabel="Colour pair" style={{ gap: 8 }}>
        {COLOR_PAIR_NAMES.map((name) => {
          const words = COLOUR_PAIR_WORDS[name];
          const selected = name === pair;
          return (
            <Pressable
              key={name}
              accessibilityRole="radio"
              accessibilityLabel={`${words.name}, ${words.description}`}
              accessibilityState={{ checked: selected, disabled: !canChange }}
              disabled={!canChange}
              onPress={() => void pick(name)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 14,
                minHeight: 64,
                paddingHorizontal: 14,
                borderRadius: 16,
                backgroundColor: colors.card,
                borderWidth: selected ? 2 : 1,
                borderColor: selected ? colors.dark : colors.hair,
              }}
            >
              <View style={{ width: 52, height: 32 }}>
                <View style={{ position: 'absolute', left: 0, top: 0, width: 32, height: 32, borderRadius: 16, backgroundColor: colorPairs[name].dark }} />
                <View
                  style={{
                    position: 'absolute',
                    left: 20,
                    top: 0,
                    width: 32,
                    height: 32,
                    borderRadius: 16,
                    borderWidth: 2,
                    borderColor: colors.card,
                    backgroundColor: colorPairs[name].accent,
                  }}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text variant="label" tone="ink">{words.name}</Text>
                <Text variant="small">{words.description}</Text>
              </View>
              {selected ? (
                <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: colors.dark, alignItems: 'center', justifyContent: 'center' }}>
                  <Text variant="label" tone="onDark">
                    ✓
                  </Text>
                </View>
              ) : (
                <View style={{ width: 26, height: 26, borderRadius: 13, borderWidth: 1.5, borderColor: colors.hair }} />
              )}
            </Pressable>
          );
        })}
      </View>
      {canChange ? null : <Text variant="small">{COLOUR_TEXT.parentsOnly}</Text>}
      {error ? <Banner tone="error" title={error} /> : null}
    </View>
  );
}
