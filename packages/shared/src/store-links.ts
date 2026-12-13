// Store addresses for the web site's store buttons (DIP-S4.1 B-2). Empty until the store listings exist;
// an empty address shows "Coming soon" and no link. Family testers get their invites by email from Apple
// and Google, so no test-invite link goes on the public site. Fill these in a PR when the listings exist.

export interface StoreLinks {
  appStore: string;
  googlePlay: string;
}

export const STORE_LINKS: Readonly<StoreLinks> = {
  appStore: '',
  googlePlay: '',
};

/** Only an https address counts as a store link. */
export function storeHref(address: string): string | null {
  return /^https:\/\/\S+$/.test(address) ? address : null;
}
