import { describe, expect, it } from 'vitest';
import { STORE_LINKS, storeHref } from './store-links';

describe('store links (DIP-S4.1 B-2)', () => {
  it('starts empty, so the site shows "Coming soon"', () => {
    expect(storeHref(STORE_LINKS.appStore)).toBeNull();
    expect(storeHref(STORE_LINKS.googlePlay)).toBeNull();
  });

  it('accepts only https addresses', () => {
    expect(storeHref('https://apps.apple.com/app/id1')).toBe('https://apps.apple.com/app/id1');
    expect(storeHref('http://example.com')).toBeNull();
    expect(storeHref('ftp://example.com/app')).toBeNull();
    expect(storeHref('')).toBeNull();
  });
});
