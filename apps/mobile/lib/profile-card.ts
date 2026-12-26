// The profile card opened from the banner's initials circle (STEW-145; DIP-STEW-145 D-2 to D-5).
// The owner, Dec 14: a bigger circle with the initials, the role under it, then Preference (Settings)
// at the left and Sign out at the right. The role words are also the Menu header's (B-3).
import { PLANS } from '@ohh/shared';
import type { HouseholdPeriod, HouseholdPlan } from './household';
import type { Me } from './me';

export const PROFILE_TEXT = {
  preferences: 'Preferences',
  signOut: 'Sign out',
  close: 'Close profile',
} as const;

/** The Preferences screen keeps the old Settings address, so every Back link to it still works (D-4). */
export const PREFERENCES_PATH = '/settings';

/** The card's circle, in points (D-2). */
export const PROFILE_AVATAR_SIZE = 72;
/** The card is at most this wide (D-2). */
export const PROFILE_CARD_MAX_WIDTH = 280;
/** The space between the role line and the Preferences / Sign out row: about two to three lines (D-2). */
export const PROFILE_ROW_GAP = 32;

/**
 * D-3, B-1 (reviewer, Dec 14): "Account Owner" for the owner (on Individual too), "Parent" for any other
 * parent, "Member of the family" for everyone else (other adults, children and adult children).
 */
export function profileRole(me: Pick<Me, 'role' | 'isOwner'>): string {
  if (me.role === 'parent' && me.isOwner) return 'Account Owner';
  if (me.role === 'parent') return 'Parent';
  return 'Member of the family';
}

/**
 * STEW-197 D-2 (Joseph, Dec 22: "Family-Monthly, Family-Yearly, Personal-Monthly, Personal-Yearly"):
 * the plan line under the role, for parents (owner and other parent) only; null for anyone else or
 * while the plan or period isn't read.
 */
export function profilePlanLine(me: Pick<Me, 'role'> | null, plan: HouseholdPlan | null, period: HouseholdPeriod | null | undefined): string | null {
  if (!me || me.role !== 'parent' || !plan || !period) return null;
  return `${PLANS[plan].name}-${period === 'monthly' ? 'Monthly' : 'Yearly'}`;
}

/** What screen readers hear for the banner's circle once it is a button (D-1). */
export function profileButtonLabel(name: string): string {
  return `Profile, signed in as ${name}`;
}

/**
 * Who the banner's card belongs to. The card closes when this changes (reviewer, Dec 14). Me has no
 * person id, so it is the name, role and owner flag; null when no one is signed in.
 */
export function profileKey(me: Pick<Me, 'displayName' | 'role' | 'isOwner'> | null): string | null {
  return me ? JSON.stringify([me.displayName, me.role, me.isOwner]) : null;
}
