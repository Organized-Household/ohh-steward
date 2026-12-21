// Phone entry point (React Native). Text keeps React Native's default font scaling, and no box that
// holds text has a fixed height, so text grows with the phone's setting and is never cut off (AC4).
import { Eye, EyeClosed } from 'lucide-react-native';
import { Menu } from 'lucide-react-native';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Platform, Pressable, RefreshControl, ScrollView, Text as RNText, TextInput, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import {
  DEFAULT_BODY_FONT,
  DEFAULT_COLOR_PAIR,
  nativeFontFamiliesFor,
  sizes,
  themeColors,
  type BodyFontName,
  type ColorPairName,
  type FontRole,
  type FontWeight,
  type ThemeColors,
} from '../tokens';
import {
  LOADING_TEXT,
  MENU_ICON_COLOR,
  MENU_COMPACT_ICON_SIZE,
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
import { screenScrollLayout } from './screen-layout';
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

export { MENU_COMPACT_HIT_SLOP, TITLE_ROW_FILL_OPACITY, TITLE_ROW_MIN_HEIGHT, TITLE_ROW_TEXT } from './specs';

const ThemeContext = createContext<ThemeColors>(themeColors(DEFAULT_COLOR_PAIR));

/** Swaps the colour pair for everything inside. Without it, Evergreen is used. */
export function ThemeProvider({ pair, children }: { pair: ColorPairName; children: ReactNode }) {
  return <ThemeContext.Provider value={themeColors(pair)}>{children}</ThemeContext.Provider>;
}

export function useThemeColors(): ThemeColors {
  return useContext(ThemeContext);
}

const BodyFontContext = createContext<BodyFontName>(DEFAULT_BODY_FONT);

/** S1.7: the body font for everything inside. Without it, Inter is used. Headings stay in Fraunces. */
export function BodyFontProvider({ font, children }: { font: BodyFontName; children: ReactNode }) {
  return <BodyFontContext.Provider value={font}>{children}</BodyFontContext.Provider>;
}

export function useBodyFont(): BodyFontName {
  return useContext(BodyFontContext);
}

/** Family names for every role in the current body font (headings stay in Fraunces). */
export function useFontFamilies(): Readonly<Record<FontRole, Partial<Record<FontWeight, string>>>> {
  return nativeFontFamiliesFor(useBodyFont());
}

/** The family name for a role and weight in the current body font; throws if a weight is missing. */
export function useFontFamily(role: FontRole, weight: FontWeight): string {
  const family = nativeFontFamiliesFor(useBodyFont())[role][weight];
  if (!family) throw new Error('font_weight_not_bundled');
  return family;
}

export function Text({ variant = 'body', tone, level, align = 'start', children }: TextProps) {
  const colors = useThemeColors();
  const body = useBodyFont();
  const style = nativeText(textSpec(variant, tone), colors, body);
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
  const body = useBodyFont();
  const spec = buttonSpecs[disabled ? 'disabled' : variant];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{ ...nativeBox(spec.box, colors), alignItems: 'center', justifyContent: 'center' }}
    >
      <RNText style={{ ...nativeText(spec.text, colors, body), textAlign: 'center' }}>{label}</RNText>
    </Pressable>
  );
}

// The iPhone's name for each autoComplete value (STEW-180), so iCloud Keychain matches the fields too.
const TEXT_CONTENT_TYPE = {
  'current-password': 'password',
  'new-password': 'newPassword',
  'one-time-code': 'oneTimeCode',
  email: 'emailAddress',
  username: 'username',
  off: 'none',
} as const;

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
  hint,
}: InputProps) {
  const colors = useThemeColors();
  const body = useBodyFont();
  const [shown, setShown] = useState(false);
  const isPassword = type === 'password';
  return (
    <View style={nativeBox(inputSpec.container, colors)}>
      <RNText nativeID={`${id}-label`} style={nativeText(inputSpec.label, colors, body)}>
        {label}
      </RNText>
      {hint ? <RNText style={nativeText(inputSpec.label, colors, body)}>{hint}</RNText> : null}
      <View style={{ justifyContent: 'center' }}>
        <TextInput
          accessibilityLabel={label}
          accessibilityHint={hint}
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
          importantForAutofill={autoComplete === 'off' ? 'no' : undefined}
          textContentType={autoComplete ? TEXT_CONTENT_TYPE[autoComplete] : undefined}
          style={{
            ...nativeBox(inputSpec.field, colors),
            ...nativeText(inputSpec.text, colors, body),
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
            {/* STEW-185 (owner, Dec 21): the eye shows the field's state: closed (lid and lashes)
                while masked, open while shown. The label still says what a tap does. */}
            {shown ? (
              <Eye size={20} color={colors[PASSWORD_TOGGLE_ICON_COLOR]} />
            ) : (
              <EyeClosed size={20} color={colors[PASSWORD_TOGGLE_ICON_COLOR]} />
            )}
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <RNText accessibilityLiveRegion="polite" style={nativeText(inputSpec.error, colors, body)}>
          {error}
        </RNText>
      ) : null}
    </View>
  );
}

export function MenuButton({ label = MENU_LABEL, onPress, compact = false, count }: MenuButtonProps) {
  const colors = useThemeColors();
  const body = useBodyFont();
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
      <Menu size={compact ? MENU_COMPACT_ICON_SIZE : MENU_ICON_SIZE} strokeWidth={MENU_ICON_STROKE} color={colors[MENU_ICON_COLOR]} />
      {countText === null ? null : (
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{ ...nativeBox(menuCountSpec.box, colors), position: 'absolute', top: -2, right: -2, alignItems: 'center' }}
        >
          <RNText style={nativeText(menuCountSpec.text, colors, body)}>{countText}</RNText>
        </View>
      )}
    </Pressable>
  );
}

export function Badge({ label, tone = 'neutral' }: BadgeProps) {
  const colors = useThemeColors();
  const body = useBodyFont();
  const spec = badgeSpecs[tone];
  return (
    <View style={{ ...nativeBox(spec.box, colors), alignSelf: 'flex-start' }}>
      <RNText style={nativeText(spec.text, colors, body)}>{label}</RNText>
    </View>
  );
}

export function Banner({ title, message, tone = 'notice' }: BannerProps) {
  const colors = useThemeColors();
  const body = useBodyFont();
  const spec = bannerSpecs[tone];
  return (
    <View accessibilityLiveRegion={tone === 'error' ? 'assertive' : 'polite'} style={nativeBox(spec.box, colors)}>
      <RNText style={nativeText(spec.title, colors, body)}>{title}</RNText>
      {message ? <RNText style={nativeText(spec.body, colors, body)}>{message}</RNText> : null}
    </View>
  );
}

export function Screen({ state = 'ready', message, contentTopInset = 0, contentBottomInset = 0, onRefresh, children }: ScreenProps) {
  const colors = useThemeColors();
  const body = useBodyFont();
  const base = nativeBox(screenSpec, colors);
  const top = base.paddingVertical ?? base.padding ?? 0;
  const bottom = base.paddingVertical ?? base.padding ?? 0;
  // DIP-STEW-139 D-1: a page that can be pulled down to refresh keeps its spinner below row 2.
  const layout = screenScrollLayout(Platform.OS, top, contentTopInset, onRefresh !== undefined);
  const box = {
    ...base,
    paddingTop: layout.paddingTop,
    ...(contentBottomInset > 0 ? { paddingBottom: bottom + contentBottomInset } : {}),
  };
  const [refreshing, setRefreshing] = useState(false);
  const runRefresh = useCallback(() => {
    if (!onRefresh) return;
    setRefreshing(true);
    void Promise.resolve()
      .then(() => onRefresh())
      .catch(() => undefined)
      .finally(() => setRefreshing(false));
  }, [onRefresh]);
  // On iPhone the top space is a content inset (see screen-layout.ts). Row 2's height is measured after
  // the page first draws, so when it changes while the page is still at the top, the page moves to the
  // new resting place and its first line never sits under row 2.
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const offsetY = useRef(layout.restingOffsetY);
  const restingY = useRef(layout.restingOffsetY);
  useEffect(() => {
    const before = restingY.current;
    restingY.current = layout.restingOffsetY;
    if (layout.insetTop === 0 || before === layout.restingOffsetY) return;
    if (offsetY.current <= before + 1) scrollRef.current?.scrollTo({ y: layout.restingOffsetY, animated: false });
  }, [layout.insetTop, layout.restingOffsetY]);
  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    offsetY.current = event.nativeEvent.contentOffset.y;
  }, []);
  let content: ReactNode = children;
  if (state === 'loading') {
    content = (
      <RNText accessibilityLiveRegion="polite" style={nativeText(screenStateText.loading, colors, body)}>
        {LOADING_TEXT}
      </RNText>
    );
  } else if (state === 'empty' || state === 'error') {
    content = (
      <RNText
        accessibilityLiveRegion={state === 'error' ? 'assertive' : 'polite'}
        style={nativeText(screenStateText[state], colors, body)}
      >
        {message}
      </RNText>
    );
  }
  return (
    <ScrollView
      ref={scrollRef}
      accessibilityState={{ busy: state === 'loading' }}
      style={{ flex: 1, backgroundColor: box.backgroundColor }}
      contentContainerStyle={{ ...box, flexGrow: 1 }}
      keyboardShouldPersistTaps="handled"
      {...(layout.insetTop > 0
        ? {
            contentInset: { top: layout.insetTop },
            scrollIndicatorInsets: { top: layout.insetTop },
            contentOffset: { x: 0, y: layout.restingOffsetY },
            automaticallyAdjustContentInsets: false,
            onScroll,
            scrollEventThrottle: 32,
          }
        : {})}
      refreshControl={
        onRefresh ? (
          <RefreshControl refreshing={refreshing} onRefresh={runRefresh} tintColor={colors.muted} colors={[colors.ink]} progressViewOffset={layout.progressViewOffset} />
        ) : undefined
      }
      // DIP-UX7 D-4: with the banner on every page, the field being typed in scrolls up above the
      // keyboard on iPhone (Android already resizes the page for the keyboard).
      automaticallyAdjustKeyboardInsets
    >
      {content}
    </ScrollView>
  );
}
