// The app shell every signed-in page sits in (DIP-UX7, owner, Dec 13: "We should have the pages all
// of them in the app, where you can always see the header banner and the footer"). The banner's two
// reads, Back, and the Menu's way to My budget live here.
// DIP-UX8 (owner, Dec 13: "I just want to see the page move"): the shell is drawn once, by
// app/(app)/_layout.tsx, above the navigator the signed-in pages slide in; each page gives it its title
// and Back through components/ShellPage.tsx.
import type { HouseholdTableClient, AliasResult, HouseholdPeriod, HouseholdPlan } from './household';
import { aliasFrom, loadHouseholdNames } from './household';
import type { RpcClient } from './idle-settings';
import { loadMe, type Me } from './me';

export const HOME_PATH = '/home';

/**
 * What the banner shows: the family's alias and the signed-in person (DIP-UX7 D-2), and the
 * household's plan, read with the alias, so pages can hide what an Individual plan doesn't use
 * (DIP-STEW-143 D-1, D-4). A null plan is not read yet or unknown: pages behave as for Family.
 */
export interface ShellData {
  alias: AliasResult | null;
  me: Me | null;
  plan: HouseholdPlan | null;
  /** STEW-197: monthly or yearly, for the profile card's plan line; missing or null when unread. */
  period?: HouseholdPeriod | null;
}

/** Nothing read yet, or nobody signed in: the banner shows an empty title and no initials. */
export const EMPTY_SHELL: ShellData = { alias: null, me: null, plan: null };

export type ShellClient = HouseholdTableClient & RpcClient;

/** The same two reads My budget made on each visit before UX7; the household read also gives the plan. */
export async function loadShellData(client: ShellClient): Promise<ShellData> {
  const [names, me] = await Promise.all([loadHouseholdNames(client), loadMe(client)]);
  return { alias: aliasFrom(names), me: me.status === 'ok' ? me.me : null, plan: names?.plan ?? null, period: names?.period ?? null };
}

/**
 * DIP-UX8 D-3: a new read never blanks what the banner already shows. A read that failed (no family
 * name, or no person) keeps the last good value; signing out still clears it (shellDataFor).
 */
export function keepGoodData(previous: ShellData, next: ShellData): ShellData {
  const readName = next.alias?.status === 'ok';
  const alias = !readName && previous.alias?.status === 'ok' ? previous.alias : next.alias;
  const me = next.me ?? previous.me;
  const plan = next.plan ?? previous.plan;
  const period = next.period ?? previous.period;
  if (alias === previous.alias && me === previous.me && plan === previous.plan && period === previous.period) return previous;
  return period === undefined ? { alias, me, plan } : { alias, me, plan, period };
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

/** What one signed-in page tells the shell (DIP-UX8 D-2): its title, and where Back goes (none on My budget). */
export interface ShellPageEntry {
  title: string;
  back?: string;
}

/** The row-2 title fades out and in over this long when the page changes (DIP-UX8 B-1 a). */
export const TITLE_FADE_MS = 150;

/**
 * Which page's title row 2 shows, from the page navigator's events (DIP-UX8 D-2). A page shows as
 * soon as it starts to come in, so on an iPhone swipe-back the title fades in step with the swipe;
 * a swipe given up goes back to the page that stayed. `show` gets the page's route key.
 */
export function titleListeners(routeKey: string, show: (routeKey: string) => void) {
  return {
    focus: () => show(routeKey),
    transitionStart: (event: { data?: { closing?: boolean } }) => {
      if (event.data?.closing !== true) show(routeKey);
    },
    gestureCancel: () => show(routeKey),
  };
}

/** The page row 2 shows, and the one it showed before (kept for the moment until a new page gives its title). */
export interface ShownKeys {
  key: string | null;
  previous: string | null;
}

/** Row 2 moves to another page: the page it showed becomes the one to fall back on. */
export function nextShownKeys(current: ShownKeys, routeKey: string): ShownKeys {
  if (current.key === routeKey) return current;
  return { key: routeKey, previous: current.key };
}

/**
 * The title and Back row 2 shows: the page that is showing, or, while that page has not given its
 * title yet, the page row 2 showed before, so the row never goes blank between pages.
 */
export function shownEntry(pages: Readonly<Record<string, ShellPageEntry>>, keys: ShownKeys): ShellPageEntry | null {
  const entry = (key: string | null): ShellPageEntry | undefined => (key === null ? undefined : pages[key]);
  return entry(keys.key) ?? entry(keys.previous) ?? null;
}

/** How row 2 moves from what it shows to the next title (B-1 a): not at all, at once (nothing shown yet), or by a fade. */
export function titleChange(shown: { title: string; hasBack: boolean }, next: { title: string; hasBack: boolean }): 'none' | 'set' | 'fade' {
  if (shown.title === next.title && shown.hasBack === next.hasBack) return 'none';
  return shown.title === '' ? 'set' : 'fade';
}

/** Back in row 2 (DIP-UX7 B-1 a): the previous page, or the page's fallback when there is none. */
export function goBack(router: ShellRouter, fallback: string): void {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
}

/**
 * A Menu row (DIP-UX7 D-5, DIP-UX8 D-4). The Menu sits over the shell, so a row closes it and opens
 * its page inside the shell already showing: a page already open further back (My budget, always) is
 * gone back to, and any other page slides in over the one behind the Menu. The banner never opens a
 * second time.
 */
export function openFromMenu(router: ShellRouter, href: string): void {
  router.dismissTo(href);
}

/**
 * What app/ holds outside the shell's folder (DIP-UX8 D-1): before sign-in there is no household, and
 * the Menu is its panel over the shell. Every other page lives in app/(app)/. DIP-S3.6 D-3: the
 * two-step code screen comes before sign-in finishes, so it sits beside Sign in.
 */
export const PAGES_WITHOUT_SHELL = ['_layout.tsx', 'index.tsx', 'sign-in.tsx', 'forgot-password.tsx', 'two-step.tsx', 'menu.tsx'] as const;

/** The folder of the signed-in pages; brackets keep it out of every address (/home stays /home). */
export const SHELL_FOLDER = '(app)';
