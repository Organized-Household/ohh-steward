// Phone entry point (React Native). Text keeps React Native's default font scaling, and no box that
// holds text has a fixed height, so text grows with the phone's setting and is never cut off (AC4).
import { Eye, EyeOff } from 'lucide-react-native';
import { Menu } from 'lucide-react-native';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, Text as RNText, TextInput, View } from 'react-native';
import { DEFAULT_COLOR_PAIR, sizes, themeColors, type ColorPairName, type ThemeColors } from '../tokens';
import {
  LOADING_TEXT,
  MENU_ICON_COLOR,
  MENU_ICON_SIZE,
  MENU_ICON_STROKE,
  MENU_COMPACT_HIT_SLOP,
  PASSWORD_TOGGLE_ICON_COLOR,
  badgeSpecs,
  bannerSpecs,
  buttonSpecs,
  cardSpec,
  headerSpec,
  inputSpec,
  menuButtonCompactSpec,
  menuButtonSpec,
  menuCountLabel,
  menuCountSpec,
  menuCountText,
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

export { MENU_COMPACT_HIT_SLOP, TITLE_ROW_FILL_OPACITY, TITLE_ROW_MIN_HEIGHT } from './specs';

const ThemeContext = createContext<ThemeColors>(themeColors(DEFAULT_COLOR_PAIR));

/** Swaps the colour pair for everything inside. Without it, Evergreen is used. */
export function ThemeProvider({ pair, children }: { pair: ColorPairName; children: ReactNode }) {
  return <ThemeContext.Provider value={themeColors(pair)}>{children}</ThemeContext.Provider>;
}

export function useThemeColors(): ThemeColors {
  return useContext(ThemeContext);
}

export function Text({ variant = 'body', tone, level, align = 'start', children }: TextProps) {
  const colors = useThemeColors();
  const style = nativeText(textSpec(variant, tone), colors);
  return (
    <RNText
      accessibilityRole={level ? 'header' : undefined}
      style={align === 'center' ? { ...style, textAlign: 'center' } : style}
    >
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
          keyboardType={keyboard !== 'default' ? keyboard : type === 'email' ? 'email-address' : 'default'}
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
            {shown ? (
              <EyeOff size={20} color={colors[PASSWORD_TOGGLE_ICON_COLOR]} />
            ) : (
              <Eye size={20} color={colors[PASSWORD_TOGGLE_ICON_COLOR]} />
            )}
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

export function MenuButton({ label = MENU_LABEL, onPress, compact = false, count }: MenuButtonProps) {
  const colors = useThemeColors();
  const countText = menuCountText(count);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={menuCountLabel(label, count)}
      onPress={onPress}
      hitSlop={compact ? MENU_COMPACT_HIT_SLOP : undefined}
      style={{
        ...nativeBox(compact ? menuButtonCompactSpec : menuButtonSpec, colors),
        alignSelf: compact ? 'center' : 'flex-start',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Menu size={MENU_ICON_SIZE} strokeWidth={MENU_ICON_STROKE} color={colors[MENU_ICON_COLOR]} />
      {countText === null ? null : (
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{ ...nativeBox(menuCountSpec.box, colors), position: 'absolute', top: -2, right: -2, alignItems: 'center' }}
        >
          <RNText style={nativeText(menuCountSpec.text, colors)}>{countText}</RNText>
        </View>
      )}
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

export function Screen({ state = 'ready', message, contentTopInset = 0, children }: ScreenProps) {
  const colors = useThemeColors();
  const base = nativeBox(screenSpec, colors);
  const top = base.paddingVertical ?? base.padding ?? 0;
  const box = contentTopInset > 0 ? { ...base, paddingTop: top + contentTopInset } : base;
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
      // DIP-UX7 D-4: with the banner on every page, the field being typed in scrolls up above the
      // keyboard on iPhone (Android already resizes the page for the keyboard).
      automaticallyAdjustKeyboardInsets
    >
      {content}
    </ScrollView>
  );
}
