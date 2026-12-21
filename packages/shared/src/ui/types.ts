// One props interface per component; the web and native entry points both implement these (ATD DD-11).
import type { ReactNode } from 'react';
import type { ColorToken, TypeVariant } from '../tokens';
import type { BadgeTone, BannerTone, ButtonVariant, ScreenState } from './specs';

export interface TextProps {
  variant?: TypeVariant;
  tone?: ColorToken;
  /** Marks a heading: h1 to h3 on the web, the header role on the phone. */
  level?: 1 | 2 | 3;
  /** Text alignment; start (left) unless set. */
  align?: 'start' | 'center';
  children: ReactNode;
}

export interface CardProps {
  children: ReactNode;
}

export interface HeaderBlockProps {
  children: ReactNode;
}

export interface ButtonProps {
  label: string;
  variant?: ButtonVariant;
  onPress?: () => void;
  disabled?: boolean;
}

export interface InputProps {
  id: string;
  label: string;
  type?: 'text' | 'email' | 'password';
  value?: string;
  defaultValue?: string;
  onChangeText?: (text: string) => void;
  error?: string;
  /** STEW-181: a line under the label, shown before the person types (for example a password rule). */
  hint?: string;
  /** Number pad (whole numbers) or decimal pad (money) on phones; a numeric or decimal keypad hint on the web. */
  keyboard?: 'default' | 'number-pad' | 'decimal-pad';
  maxLength?: number;
  /** Overrides the type's default (sentences for text, none for email and password). */
  autoCapitalize?: 'none' | 'characters';
  /** Overrides the type's default (on for text, off for email and password). */
  autoCorrect?: boolean;
  /**
   * Tells password managers what the field holds, for example a new password, or a one-time code
   * (DIP-S3.6 D-3: iPhones then offer a code from the Passwords app when it is the authenticator).
   * STEW-180: 'email' and 'username' mark a sign-in's name field so a password manager (Samsung Pass,
   * Google, iCloud Keychain) can match and fill what it saved; 'off' keeps a field out of autofill.
   */
  autoComplete?: 'current-password' | 'new-password' | 'one-time-code' | 'email' | 'username' | 'off';
}

export interface MenuButtonProps {
  label?: string;
  onPress?: () => void;
  /** The slim title row's form: as tall as the row, with hitSlop keeping a 44 touch area (DIP-UX6 D-2). */
  compact?: boolean;
  /** Unread notices (and, from S7.5, pending requests): a small count on the corner when above 0 (DIP-S5.6 D-3). */
  count?: number;
}

export interface BadgeProps {
  label: string;
  tone?: BadgeTone;
}

export interface BannerProps {
  title: string;
  message?: string;
  tone?: BannerTone;
}

export interface ScreenProps {
  state?: ScreenState;
  /** Extra space above the content, for a row that floats over the top of the page (DIP-UX6 D-4). */
  contentTopInset?: number;
  /** Extra space below the content, for a bar that floats over the bottom of the page (DIP-STEW-147 D-3). */
  contentBottomInset?: number;
  /**
   * Pull down to refresh (DIP-STEW-139 D-1): the page's own reload. The spinner shows until it settles.
   * Phones only; the web ignores it.
   */
  onRefresh?: () => Promise<unknown> | void;
  /** Shown for the empty and error states. */
  message?: string;
  children?: ReactNode;
}

export const MENU_LABEL = 'Open menu';
