// The app shell every signed-in page sits in (DIP-UX7, owner, Dec 13: "We should have the pages all
// of them in the app, where you can always see the header banner and the footer"). The banner's two
// reads, Back, and the Menu's way to My budget live here; components/AppShell.tsx draws it.
import type { HouseholdTableClient, AliasResult } from './household';
import { loadHouseholdAlias } from './household';
import type { RpcClient } from './idle-settings';
import { loadMe, type Me } from './me';

export const HOME_PATH = '/home';

/** What the banner shows: the family's alias and the signed-in person (DIP-UX7 D-2). */
export interface ShellData {
  alias: AliasResult | null;
  me: Me | null;
}

/** Nothing read yet, or nobody signed in: the banner shows an empty title and no initials. */
export const EMPTY_SHELL: ShellData = { alias: null, me: null };

export type ShellClient = HouseholdTableClient & RpcClient;

/** The same two reads My budget made on each visit before UX7; no new query or access. */
export async function loadShellData(client: ShellClient): Promise<ShellData> {
  const [alias, me] = await Promise.all([loadHouseholdAlias(client), loadMe(client)]);
  return { alias, me: me.status === 'ok' ? me.me : null };
}

/** What the shell holds for this sign-in state: nothing at all once signed out (D-2). */
export function shellDataFor(signedIn: boolean, data: ShellData): ShellData {
  return signedIn ? data : EMPTY_SHELL;
}

export interface ShellRouter {
  canGoBack(): boolean;
  back(): void;
  replace(href: string): void;
  dismissTo(href: string): void;
}

/** Back in row 2 (DIP-UX7 B-1 a): the previous page, or the page's fallback when there is none. */
export function goBack(router: ShellRouter, fallback: string): void {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
}

/**
 * A Menu row (DIP-UX7 D-5). My budget goes back to the Home already open, so a second Home is never
 * stacked on top of a page; every other row opens as before.
 */
export function openFromMenu(router: ShellRouter, href: string): void {
  if (href === HOME_PATH) router.dismissTo(HOME_PATH);
  else router.replace(href);
}

/** Pages drawn without the shell: before sign-in there is no household, and the Menu is its panel. */
export const PAGES_WITHOUT_SHELL = ['_layout.tsx', 'index.tsx', 'sign-in.tsx', 'forgot-password.tsx', 'menu.tsx'] as const;
