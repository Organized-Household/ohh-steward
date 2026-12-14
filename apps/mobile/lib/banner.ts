// What the Home banner shows (DIP-UX1 D-4, DIP-UX3 D-4). The emblem is the Steward icon
// (assets/brand/<pair>-emblem.png, the person's colour pair, DIP-STEW-150 D-6) until households have an emblem of their own; the title is the family's
// alias; with no alias the banner names the app.
import { APP_NAME } from './app-name';
import type { AliasResult } from './household';

export interface BannerContent {
  title: string;
  poweredBy: boolean;
}

/** null while the alias is still loading: the title stays empty, so no wrong name flashes. */
export function bannerContent(alias: AliasResult | null): BannerContent {
  if (alias === null) return { title: '', poweredBy: false };
  if (alias.status === 'ok') return { title: alias.alias.trim(), poweredBy: true };
  return { title: APP_NAME, poweredBy: false };
}
