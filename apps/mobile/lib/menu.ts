// The Menu screen's rows (S6.1 AC1, AC3; DIP-S6.1 D-2, D-3, D-4). Rows and order follow the
// EverMenu mockup; who may use each screen comes from that screen's own story. Hiding a row is
// convenience only: the database rules (S2.4, S2.5) refuse what a role may not do.
// A row with no href is a screen from a later story: shown as "Coming soon", not pressable.
// When that story lands it gives its row an href here.
import { ACCOUNTS_PATH } from './accounts';
import { ADD_SPENDING_PATH } from './add-spending';
import { APPROVALS_PATH } from './approvals';
import { ASK_TO_BUY_PATH } from './ask-to-buy';
import { IMPORT_PATH } from './csv-import';
import { TRANSACTIONS_PATH } from './entries';
import { GOALS_PATH } from './goals';
import { HOUSEHOLD_PATH } from './household-totals';
import type { Me, PersonRole } from './me';
import { PEOPLE_PATH } from './people';

export interface MenuRowDef {
  label: string;
  href: string | null;
  roles: readonly PersonRole[];
}

export interface MenuGroupDef {
  title: string;
  rows: readonly MenuRowDef[];
}

const EVERYONE: readonly PersonRole[] = ['parent', 'other_adult', 'child'];
const PARENTS: readonly PersonRole[] = ['parent'];
const CHILDREN: readonly PersonRole[] = ['child'];

export const MENU_GROUPS: readonly MenuGroupDef[] = [
  {
    title: 'Money',
    rows: [
      { label: 'My budget', href: '/home', roles: EVERYONE }, // S6.2, S7.1
      { label: 'Accounts', href: ACCOUNTS_PATH, roles: EVERYONE }, // S6.7 (DIP-S6.7 B-1)
      { label: 'Household totals', href: HOUSEHOLD_PATH, roles: PARENTS }, // S6.6 (DIP-S6.6 D-3)
      { label: 'Requests to approve', href: APPROVALS_PATH, roles: PARENTS }, // S7.5 (DIP-S7.5 D-4)
      { label: 'Add spending', href: ADD_SPENDING_PATH, roles: EVERYONE }, // S6.3
      { label: 'Transactions', href: TRANSACTIONS_PATH, roles: EVERYONE }, // S6.4 (DIP-S6.4 D-5)
      { label: 'Import', href: IMPORT_PATH, roles: PARENTS }, // S11.7 (DIP-S11.7 B-5)
      { label: 'Ask to buy', href: ASK_TO_BUY_PATH, roles: CHILDREN }, // S7.4 (DIP-S7.4 D-3)
      { label: 'Savings goals', href: GOALS_PATH, roles: EVERYONE }, // S6.8 (DIP-S6.8 D-5)
    ],
  },
  {
    title: 'Household',
    rows: [
      { label: 'People and privacy', href: PEOPLE_PATH, roles: PARENTS }, // S5.2 (DIP-S5.2 B-3)
      { label: 'Categories', href: '/categories', roles: PARENTS }, // S5.4
      { label: 'Allowance and limits', href: '/allowance', roles: PARENTS }, // S7.2, S7.3
      { label: 'History', href: null, roles: PARENTS }, // S11.2
    ],
  },
];

export const MENU_TEXT = {
  noHousehold: "Your account isn't part of a household yet.",
  loadFailed: "Couldn't load the menu. Check your connection and try again.",
  tryAgain: 'Try again',
  comingSoon: 'Coming soon',
  settings: 'Settings',
  signOut: 'Sign out',
  close: 'Close menu',
} as const;

/** The groups and rows for this person. No person (or an unknown one) gets no rows. */
export function menuFor(me: Me | null): MenuGroupDef[] {
  if (!me) return [];
  return MENU_GROUPS.map((group) => ({
    title: group.title,
    rows: group.rows.filter((row) => row.roles.includes(me.role)),
  })).filter((group) => group.rows.length > 0);
}

const ROLE_NAMES: Readonly<Record<PersonRole, string>> = {
  parent: 'Parent',
  other_adult: 'Other adult',
  child: 'Child',
};

export function roleLine(me: Me): string {
  return me.role === 'parent' && me.isOwner ? 'Parent · account owner' : ROLE_NAMES[me.role];
}

/** The first character of the name (a whole emoji counts as one), upper-cased; "?" for none. */
export function initialOf(name: string): string {
  const first = Array.from(name.trim())[0];
  return first ? first.toUpperCase() : '?';
}

/** The open menu covers this share of the screen width; the screen behind stays partly visible. */
export const MENU_PANEL_SHARE = 0.75;
/** How dark the visible part of the screen behind gets while the menu is open (0 to 1). */
export const MENU_BACKDROP_OPACITY = 0.45;
/** Slide-in and slide-out time, in milliseconds. */
export const MENU_SLIDE_MS = 220;

/** The panel's width for a screen this wide: 75%, in whole pixels, never negative. */
export function menuPanelWidth(windowWidth: number): number {
  if (!Number.isFinite(windowWidth) || windowWidth <= 0) return 0;
  return Math.round(windowWidth * MENU_PANEL_SHARE);
}

export interface MenuBandInput {
  /** The Menu screen's own top edge, in window coordinates. */
  rootTop: number;
  /** The Menu screen's own height. */
  rootHeight: number;
  /** The bottom of the hairline under "Powered by Steward", in window coordinates; null until Home measured it. */
  lineY: number | null;
  /** The footer's top line, in window coordinates; null when there is no footer (production). */
  footerTop: number | null;
  /** The phone's real safe-area insets. */
  insets: { top: number; bottom: number };
}

/**
 * Where the open Menu panel sits inside the Menu screen (DIP-UX4 D-2, owner Dec 13: not above the line
 * under "Powered by Steward", not below the footer line). Top is the hairline (the top safe inset until
 * Home has measured it); bottom is the footer's top line, or the bottom safe-area edge with no footer.
 * Window coordinates are turned into the Menu screen's own, so it is right whether the screen covers
 * the whole window or only the part above the footer. Never negative; bottom is never above top.
 */
export function menuBand({ rootTop, rootHeight, lineY, footerTop, insets }: MenuBandInput): { top: number; bottom: number } {
  const finite = (n: number | null): n is number => typeof n === 'number' && Number.isFinite(n);
  const height = finite(rootHeight) && rootHeight > 0 ? rootHeight : 0;
  const origin = finite(rootTop) ? rootTop : 0;
  const clamp = (n: number) => Math.min(Math.max(Math.round(n), 0), height);
  const top = clamp(finite(lineY) ? lineY - origin : Math.max(insets.top, 0));
  const bottom = clamp(finite(footerTop) ? footerTop - origin : height - Math.max(insets.bottom, 0));
  return { top, bottom: Math.max(bottom, top) };
}
