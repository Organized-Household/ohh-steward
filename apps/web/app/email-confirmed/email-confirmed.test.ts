import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EMAIL_CONFIRMED_TEXT, confirmOutcome, readAndClear } from '../../lib/email-confirmed';

// DIP-STEW-196 D-2 and the reviewer's notes. Invented values only.
const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');

describe('the email confirmed page (DIP-STEW-196 D-2)', () => {
  it('says confirmed when the link carries no error, in the fragment or as a code', () => {
    expect(confirmOutcome('#access_token=abc&refresh_token=def&type=signup', '')).toBe('confirmed');
    expect(confirmOutcome('', '?code=abc')).toBe('confirmed');
    expect(confirmOutcome('', '')).toBe('confirmed');
  });

  it('says expired for otp_expired and for any other error', () => {
    expect(confirmOutcome('#error=access_denied&error_code=otp_expired&error_description=x', '')).toBe('expired');
    expect(confirmOutcome('', '?error=server_error')).toBe('expired');
  });

  it('clears the fragment and the query from the address bar, keeping only the path', () => {
    const replaced: string[] = [];
    const outcome = readAndClear({ hash: '#access_token=abc', search: '?code=x', pathname: '/email-confirmed' }, (path) => replaced.push(path));
    expect(outcome).toBe('confirmed');
    expect(replaced).toEqual(['/email-confirmed']);
    const none: string[] = [];
    readAndClear({ hash: '', search: '', pathname: '/email-confirmed' }, (path) => none.push(path));
    expect(none).toEqual([]);
  });

  it('clears the address on the first client read, before the page paints', () => {
    const view = source('./EmailConfirmedView.tsx');
    expect(view).toMatch(/clientOutcome = readAndClear\(window\.location/);
    expect(view).toContain('useSyncExternalStore(noSubscription, readOnce, serverOutcome)');
    expect(view).toContain('window.history.replaceState');
  });

  it('never makes a Supabase client, logs, stores or sends anything, and loads no outside script', () => {
    for (const file of ['./page.tsx', './EmailConfirmedView.tsx', '../../lib/email-confirmed.ts']) {
      const code = source(file);
      expect(code).not.toMatch(/supabase-js|createClient|supabase-client/);
      expect(code).not.toMatch(/console\.|localStorage|sessionStorage|fetch\(|<Script|<script/);
    }
  });

  it('has the confirmed and expired words', () => {
    expect(EMAIL_CONFIRMED_TEXT.confirmedTitle).toBe('Your email is confirmed');
    expect(EMAIL_CONFIRMED_TEXT.expiredTitle).toBe('This link has expired or was already used');
  });
});
