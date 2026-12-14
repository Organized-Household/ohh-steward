// The Font section of Settings (S1.7 AC1, AC2; DIP-S1.7 D-6). A one-line preview in the current
// font, then the six fonts as a radio group, each name drawn in its own face once its files load
// (until then, in the current font). Everyone signed in picks their own (B-1 (a)); the whole app
// redraws under their finger. Headings stay in Fraunces (B-2 (a)). The preview line is fixed sample
// text, never the family's money (build note 3).
import { BODY_FONT_NAMES, type BodyFontName } from '@ohh/shared';
import { Banner, BodyFontProvider as FontFace, Text, useThemeColors } from '@ohh/shared/ui';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { BODY_FONT_WORDS, FONT_TEXT } from '../lib/body-font';
import { useMyBodyFont } from './BodyFontProvider';

export function FontSection() {
  const colors = useThemeColors();
  const { font, choose, preload } = useMyBodyFont();
  const [faces, setFaces] = useState<ReadonlySet<BodyFontName>>(() => new Set([font]));
  const [error, setError] = useState<string | null>(null);

  // Load the other fonts' files so each row can show its own face (D-4).
  useEffect(() => {
    let active = true;
    for (const name of BODY_FONT_NAMES) {
      void preload(name).then((ok) => {
        if (ok && active) setFaces((current) => new Set(current).add(name));
      });
    }
    return () => {
      active = false;
    };
  }, [preload]);

  async function pick(next: BodyFontName) {
    if (next === font) return;
    setError(null);
    const result = await choose(next);
    if (result && !result.ok) setError(result.message);
  }

  return (
    <View style={{ gap: 12 }}>
      <Text variant="section" level={2}>
        {FONT_TEXT.title}
      </Text>
      <Text variant="small">{FONT_TEXT.hint}</Text>
      <View style={{ gap: 4, padding: 14, borderRadius: 16, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.hair }}>
        <Text variant="small">{FONT_TEXT.previewLabel}</Text>
        <Text>{FONT_TEXT.previewSample}</Text>
      </View>
      <View accessibilityRole="radiogroup" accessibilityLabel="Font" style={{ gap: 8 }}>
        {BODY_FONT_NAMES.map((name) => {
          const words = BODY_FONT_WORDS[name];
          const selected = name === font;
          return (
            <Pressable
              key={name}
              accessibilityRole="radio"
              accessibilityLabel={`${words.name}, ${words.description}`}
              accessibilityState={{ checked: selected }}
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
              <View style={{ flex: 1 }}>
                <FontFace font={faces.has(name) ? name : font}>
                  <Text variant="label" tone="ink">
                    {words.name}
                  </Text>
                  <Text variant="small">{words.description}</Text>
                </FontFace>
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
      {error ? <Banner tone="error" title={error} /> : null}
    </View>
  );
}
