// Phone entry point (React Native). Text keeps React Native's default font scaling, and no box that
// holds text has a fixed height, so text grows with the phone's setting and is never cut off (AC4).
import { createContext, useContext, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, Text as RNText, TextInput, View } from 'react-native';
import { DEFAULT_COLOR_PAIR, sizes, themeColors, type ColorPairName, type ThemeColors } from '../tokens';
import {
  LOADING_TEXT,
  MENU_ICON_COLOR,
  PASSWORD_TOGGLE_ICON_COLOR,
  badgeSpecs,
  bannerSpecs,
  buttonSpecs,
  cardSpec,
  headerSpec,
  inputSpec,
  menuButtonSpec,
  passwordToggleLabel,
  screenSpec,
  screenStateText,
  textSpec,
} from './specs';
import { nativeBox, nativeText } from './style-native';
import {
  MENU_LABEL,
  type BadgeProps,
  type BannerProps,
  type ButtonProps,
  type CardProps,
  type HeaderBlockProps,
  type InputProps,
  type MenuButtonProps,
  type ScreenProps,
  type TextProps,
} from './types';

const ThemeContext = createContext<ThemeColors>(themeColors(DEFAULT_COLOR_PAIR));

/** Swaps the colour pair for everything inside. Without it, Evergreen is used. */
export function ThemeProvider({ pair, children }: { pair: ColorPairName; children: ReactNode }) {
  return <ThemeContext.Provider value={themeColors(pair)}>{children}</ThemeContext.Provider>;
}

export function useThemeColors(): ThemeColors {
  return useContext(ThemeContext);
}

export function Text({ variant = 'body', tone, level, children }: TextProps) {
  const colors = useThemeColors();
  return (
    <RNText accessibilityRole={level ? 'header' : undefined} style={nativeText(textSpec(variant, tone), colors)}>
      {children}
    </RNText>
  );
}

export function Card({ children }: CardProps) {
  const colors = useThemeColors();
  return <View style={nativeBox(cardSpec, colors)}>{children}</View>;
}

export function HeaderBlock({ children }: HeaderBlockProps) {
  const colors = useThemeColors();
  return <View style={nativeBox(headerSpec, colors)}>{children}</View>;
}

export function Button({ label, variant = 'primary', onPress, disabled = false }: ButtonProps) {
  const colors = useThemeColors();
  const spec = buttonSpecs[disabled ? 'disabled' : variant];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{ ...nativeBox(spec.box, colors), alignItems: 'center', justifyContent: 'center' }}
    >
      <RNText style={{ ...nativeText(spec.text, colors), textAlign: 'center' }}>{label}</RNText>
    </Pressable>
  );
}

export function Input({
  id,
  label,
  type = 'text',
  value,
  defaultValue,
  onChangeText,
  error,
  keyboard = 'default',
  maxLength,
  autoCapitalize,
  autoCorrect,
  autoComplete,
}: InputProps) {
  const colors = useThemeColors();
  const [shown, setShown] = useState(false);
  const isPassword = type === 'password';
  return (
    <View style={nativeBox(inputSpec.container, colors)}>
      <RNText nativeID={`${id}-label`} style={nativeText(inputSpec.label, colors)}>
        {label}
      </RNText>
      <View style={{ justifyContent: 'center' }}>
        <TextInput
          accessibilityLabel={label}
          accessibilityLabelledBy={`${id}-label`}
          value={value}
          defaultValue={defaultValue}
          onChangeText={onChangeText}
          secureTextEntry={isPassword && !shown}
          keyboardType={keyboard === 'number-pad' ? 'number-pad' : type === 'email' ? 'email-address' : 'default'}
          maxLength={maxLength}
          autoCapitalize={autoCapitalize ?? (type === 'text' ? 'sentences' : 'none')}
          autoCorrect={autoCorrect ?? type === 'text'}
          autoComplete={autoComplete}
          style={{
            ...nativeBox(inputSpec.field, colors),
            ...nativeText(inputSpec.text, colors),
            ...(isPassword ? { paddingRight: sizes.minTouch + 4 } : null),
          }}
        />
        {/* Password and PIN fields get the show/hide eye at their right side (owner rule, Dec 13). */}
        {isPassword ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={passwordToggleLabel(label, shown)}
            onPress={() => setShown((value) => !value)}
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              width: sizes.minTouch,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <EyeIcon crossed={shown} color={colors[PASSWORD_TOGGLE_ICON_COLOR]} />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <RNText accessibilityLiveRegion="polite" style={nativeText(inputSpec.error, colors)}>
          {error}
        </RNText>
      ) : null}
    </View>
  );
}

export function MenuButton({ label = MENU_LABEL, onPress }: MenuButtonProps) {
  const colors = useThemeColors();
  const bar = (width: number) => <View style={{ width, borderTopWidth: 2, borderTopColor: colors[MENU_ICON_COLOR] }} />;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{ ...nativeBox(menuButtonSpec, colors), alignSelf: 'flex-start', alignItems: 'center', justifyContent: 'center', gap: 4 }}
    >
      {bar(16)}
      {bar(16)}
      {bar(10)}
    </Pressable>
  );
}

export function Badge({ label, tone = 'neutral' }: BadgeProps) {
  const colors = useThemeColors();
  const spec = badgeSpecs[tone];
  return (
    <View style={{ ...nativeBox(spec.box, colors), alignSelf: 'flex-start' }}>
      <RNText style={nativeText(spec.text, colors)}>{label}</RNText>
    </View>
  );
}

export function Banner({ title, message, tone = 'notice' }: BannerProps) {
  const colors = useThemeColors();
  const spec = bannerSpecs[tone];
  return (
    <View accessibilityLiveRegion={tone === 'error' ? 'assertive' : 'polite'} style={nativeBox(spec.box, colors)}>
      <RNText style={nativeText(spec.title, colors)}>{title}</RNText>
      {message ? <RNText style={nativeText(spec.body, colors)}>{message}</RNText> : null}
    </View>
  );
}

export function Screen({ state = 'ready', message, children }: ScreenProps) {
  const colors = useThemeColors();
  const box = nativeBox(screenSpec, colors);
  let content: ReactNode = children;
  if (state === 'loading') {
    content = (
      <RNText accessibilityLiveRegion="polite" style={nativeText(screenStateText.loading, colors)}>
        {LOADING_TEXT}
      </RNText>
    );
  } else if (state === 'empty' || state === 'error') {
    content = (
      <RNText
        accessibilityLiveRegion={state === 'error' ? 'assertive' : 'polite'}
        style={nativeText(screenStateText[state], colors)}
      >
        {message}
      </RNText>
    );
  }
  return (
    <ScrollView
      accessibilityState={{ busy: state === 'loading' }}
      style={{ flex: 1, backgroundColor: box.backgroundColor }}
      contentContainerStyle={{ ...box, flexGrow: 1 }}
      keyboardShouldPersistTaps="handled"
    >
      {content}
    </ScrollView>
  );
}

// The eye drawn with plain views, so no icon library or new build is needed. Crossed out while the
// password is showing.
function EyeIcon({ crossed, color }: { crossed: boolean; color: string }) {
  return (
    <View
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={{ width: 22, height: 22, alignItems: 'center', justifyContent: 'center' }}
    >
      <View
        style={{
          width: 20,
          height: 12,
          borderRadius: 6,
          borderWidth: 1.5,
          borderColor: color,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} />
      </View>
      {crossed ? (
        <View style={{ position: 'absolute', width: 22, borderTopWidth: 1.5, borderTopColor: color, transform: [{ rotate: '-45deg' }] }} />
      ) : null}
    </View>
  );
}
