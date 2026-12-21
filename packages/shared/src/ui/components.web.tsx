// Web entry point (DOM). No hooks and no event wiring of its own, so it renders in server components too;
// the password field's show/hide eye is the one client component (password-toggle.web.tsx).
import { Menu } from 'lucide-react';
import { createElement } from 'react';
import { sizes, space } from '../tokens';
// The shell's row specs are plain numbers, so the web entry carries them too; the phone's logic modules
// (and their tests, which resolve the web entry) read them from either.
export { MENU_COMPACT_HIT_SLOP, TITLE_ROW_FILL_OPACITY, TITLE_ROW_MIN_HEIGHT, TITLE_ROW_TEXT } from './specs';
import {
  LOADING_TEXT,
  MENU_ICON_COLOR,
  MENU_ICON_SIZE,
  MENU_ICON_STROKE,
  badgeSpecs,
  bannerSpecs,
  buttonSpecs,
  cardSpec,
  headerSpec,
  inputSpec,
  menuButtonSpec,
  menuCountLabel,
  menuCountSpec,
  menuCountText,
  screenSpec,
  screenStateText,
  textSpec,
} from './specs';
import { PasswordField } from './password-toggle.web';
import { rem, webBox, webText } from './style-web';
import { cssColors } from '../tokens';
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

const column = { display: 'flex', flexDirection: 'column' } as const;

export function Text({ variant = 'body', tone, level, align = 'start', children }: TextProps) {
  const tag = level ? `h${level}` : 'p';
  const style = webText(textSpec(variant, tone));
  return createElement(tag, { style: align === 'center' ? { ...style, textAlign: 'center' } : style }, children);
}

export function Card({ children }: CardProps) {
  return <section style={{ ...column, ...webBox(cardSpec) }}>{children}</section>;
}

export function HeaderBlock({ children }: HeaderBlockProps) {
  return <header style={{ ...column, ...webBox(headerSpec) }}>{children}</header>;
}

export function Button({ label, variant = 'primary', onPress, disabled = false }: ButtonProps) {
  const spec = buttonSpecs[disabled ? 'disabled' : variant];
  return (
    <button
      type="button"
      onClick={onPress}
      disabled={disabled}
      style={{
        ...webBox(spec.box),
        ...webText(spec.text),
        border: spec.box.border ? webBox(spec.box).border : 'none',
        cursor: disabled ? 'not-allowed' : 'pointer',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        textAlign: 'center',
      }}
    >
      {label}
    </button>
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
  hint,
}: InputProps) {
  const errorId = error ? `${id}-error` : undefined;
  const hintId = hint ? `${id}-hint` : undefined;
  const inputProps = {
    id,
    value,
    defaultValue,
    onChange: onChangeText ? (event: { target: { value: string } }) => onChangeText(event.target.value) : undefined,
    inputMode: keyboard === 'number-pad' ? ('numeric' as const) : keyboard === 'decimal-pad' ? ('decimal' as const) : undefined,
    maxLength,
    autoCapitalize,
    autoCorrect: autoCorrect === undefined ? undefined : autoCorrect ? 'on' : 'off',
    autoComplete,
    spellCheck: autoCorrect,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': [hintId, errorId].filter(Boolean).join(' ') || undefined,
    style: { ...webBox(inputSpec.field), ...webText(inputSpec.text), width: '100%' },
  };
  return (
    <div style={{ ...column, ...webBox(inputSpec.container) }}>
      <label htmlFor={id} style={webText(inputSpec.label)}>
        {label}
      </label>
      {hint ? (
        <p id={hintId} style={{ ...webText(inputSpec.label), margin: 0 }}>
          {hint}
        </p>
      ) : null}
      {/* Password and PIN fields get the show/hide eye at their right side (owner rule, Dec 13). */}
      {type === 'password' ? <PasswordField inputProps={inputProps} label={label} /> : <input {...inputProps} type={type} />}
      {error ? (
        <p id={errorId} role="alert" style={webText(inputSpec.error)}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

// `compact` is for the phone's title row (DIP-UX6); the web has no such row, so it draws the usual button.
export function MenuButton({ label = MENU_LABEL, onPress, count }: MenuButtonProps) {
  const countText = menuCountText(count);
  return (
    <button
      type="button"
      aria-label={menuCountLabel(label, count)}
      onClick={onPress}
      style={{
        ...webBox(menuButtonSpec),
        background: 'transparent',
        border: 'none',
        padding: 0,
        cursor: 'pointer',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
      }}
    >
      <Menu aria-hidden="true" size={MENU_ICON_SIZE} strokeWidth={MENU_ICON_STROKE} color={cssColors[MENU_ICON_COLOR]} />
      {countText === null ? null : (
        <span
          aria-hidden="true"
          style={{ ...webBox(menuCountSpec.box), ...webText(menuCountSpec.text), position: 'absolute', top: -2, right: -2, textAlign: 'center' }}
        >
          {countText}
        </span>
      )}
    </button>
  );
}

export function Badge({ label, tone = 'neutral' }: BadgeProps) {
  const spec = badgeSpecs[tone];
  return <span style={{ ...webBox(spec.box), ...webText(spec.text), display: 'inline-block', alignSelf: 'flex-start' }}>{label}</span>;
}

export function Banner({ title, message, tone = 'notice' }: BannerProps) {
  const spec = bannerSpecs[tone];
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} style={{ ...column, ...webBox(spec.box) }}>
      <p style={webText(spec.title)}>{title}</p>
      {message ? <p style={webText(spec.body)}>{message}</p> : null}
    </div>
  );
}

export function Screen({ state = 'ready', message, contentTopInset = 0, contentBottomInset = 0, children }: ScreenProps) {
  const box = webBox(screenSpec);
  const top = box.paddingTop ?? box.padding ?? '0px';
  const style = {
    ...column,
    ...box,
    minHeight: '100vh',
    maxWidth: rem(sizes.webBase * 30),
    margin: '0 auto',
    width: '100%',
    paddingBottom: `${space.xxl + contentBottomInset}px`,
    ...(contentTopInset > 0 ? { paddingTop: `calc(${String(top)} + ${contentTopInset}px)` } : {}),
  };
  if (state === 'loading') {
    return (
      <main aria-busy="true" style={style}>
        <p role="status" style={webText(screenStateText.loading)}>
          {LOADING_TEXT}
        </p>
      </main>
    );
  }
  if (state === 'empty' || state === 'error') {
    return (
      <main style={style}>
        <p role={state === 'error' ? 'alert' : 'status'} style={webText(screenStateText[state])}>
          {message}
        </p>
      </main>
    );
  }
  return <main style={style}>{children}</main>;
}
