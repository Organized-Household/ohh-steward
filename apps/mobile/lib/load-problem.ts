// What the "couldn't load" panel says (DIP-STEW-139 D-2, B-1 (a)). No raw error text is ever shown.
import { CONNECTION_TEXT } from '@ohh/shared';
import type { CheckKind } from './connection';

export const LOAD_PROBLEM_TEXT = {
  offline: CONNECTION_TEXT.offline,
  refused: 'Steward couldn’t open your account just now. Try again, or sign out and sign in again.',
  tryAgain: CONNECTION_TEXT.tryAgain,
  signOut: 'Sign out',
} as const;

/** Preferences' own text for sections that couldn't load (DIP-STEW-139 D-4). */
export const PREFERENCES_LOAD_FAILED = 'Couldn’t load all of your preferences. Check your connection and try again.';

/** While the check runs the panel shows the page's own text, so nothing flickers on a slow line. */
export type ProblemKind = CheckKind | 'checking';

export interface LoadProblemView {
  text: string;
  /** Sign out shows only when the session was refused, and only ever runs on the person's tap. */
  signOut: boolean;
}

export function loadProblemView(kind: ProblemKind, fallback: string): LoadProblemView {
  if (kind === 'offline') return { text: LOAD_PROBLEM_TEXT.offline, signOut: false };
  if (kind === 'refused') return { text: LOAD_PROBLEM_TEXT.refused, signOut: true };
  return { text: fallback, signOut: false };
}
