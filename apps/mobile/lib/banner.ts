// What the Home banner shows (DIP-UX1 D-4). Until households have an emblem, the emblem is the
// alias's first visible letter on a dark square; with no alias the banner names the app.
import { APP_NAME } from './app-name';
import type { AliasResult } from './household';

export interface BannerContent {
  title: string;
  emblemLetter: string;
  poweredBy: boolean;
}

/** The first visible character, upper case. Emoji and other multi-unit characters stay whole. */
export function emblemLetter(name: string): string {
  const first = Array.from(name.trim())[0];
  return first ? first.toLocaleUpperCase() : APP_NAME.charAt(0);
}

/** null while the alias is still loading: the title stays empty, so no wrong name flashes. */
export function bannerContent(alias: AliasResult | null): BannerContent {
  if (alias === null) return { title: '', emblemLetter: '', poweredBy: false };
  if (alias.status === 'ok') return { title: alias.alias.trim(), emblemLetter: emblemLetter(alias.alias), poweredBy: true };
  return { title: APP_NAME, emblemLetter: emblemLetter(APP_NAME), poweredBy: false };
}
