// STEW-196 (DIP-STEW-196 D-2): the page the sign-up confirm link opens. Supabase puts the outcome in
// the address: tokens in the fragment (or a ?code=) on success, error / error_code on failure. The
// page reads only whether there is an error, then clears the address at once; it never keeps, logs,
// sends or uses a token, and it makes no Supabase client, so no session starts in the browser.

export type ConfirmOutcome = 'checking' | 'confirmed' | 'expired';

export const EMAIL_CONFIRMED_TEXT = {
  checking: 'One moment…',
  confirmedTitle: 'Your email is confirmed',
  confirmedLead: 'Open OHh Steward on your phone and sign in with this email.',
  expiredTitle: 'This link has expired or was already used',
  expiredLead: 'If you already confirmed your email, sign in on the app.',
} as const;

/** Whether the link came back with an error, from the fragment and the query; nothing else is read. */
export function confirmOutcome(hash: string, search: string): Exclude<ConfirmOutcome, 'checking'> {
  for (const part of [hash.replace(/^#/, ''), search.replace(/^\?/, '')]) {
    const params = new URLSearchParams(part);
    if (params.has('error') || params.has('error_code') || params.has('error_description')) return 'expired';
  }
  return 'confirmed';
}

export interface AddressBar {
  readonly hash: string;
  readonly search: string;
  readonly pathname: string;
}

/** Reads the outcome, then replaces the address with the bare path so no token stays in it or in history. */
export function readAndClear(location: AddressBar, replace: (path: string) => void): Exclude<ConfirmOutcome, 'checking'> {
  const outcome = confirmOutcome(location.hash, location.search);
  if (location.hash !== '' || location.search !== '') replace(location.pathname);
  return outcome;
}
