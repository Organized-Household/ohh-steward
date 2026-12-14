import { describe, expect, it } from 'vitest';
import { ACCOUNT_DELETE_PATH, accountDeleteUrl, parseAccountDeleteBody } from './account';

const id = '6f1c2a54-0b7e-4c1a-9d2f-3a4b5c6d7e8f';

describe('parseAccountDeleteBody', () => {
  it('takes an empty body', () => {
    expect(parseAccountDeleteBody({})).toEqual({ handOffTo: null });
  });

  it('takes the new owner, lower-cased', () => {
    expect(parseAccountDeleteBody({ handOffTo: id.toUpperCase() })).toEqual({ handOffTo: id });
  });

  it('refuses a body that names whose account to delete', () => {
    expect(parseAccountDeleteBody({ personId: id })).toBeNull();
    expect(parseAccountDeleteBody({ handOffTo: id, personId: id })).toBeNull();
    expect(parseAccountDeleteBody({ authUserId: id })).toBeNull();
  });

  it('refuses anything else', () => {
    for (const bad of [null, undefined, [], 'x', 1, { handOffTo: null }, { handOffTo: 'not-a-uuid' }, { handOffTo: 5 }, { handOffTo: `${id}x` }]) {
      expect(parseAccountDeleteBody(bad)).toBeNull();
    }
  });
});

describe('accountDeleteUrl', () => {
  it('points at the web route', () => {
    expect(ACCOUNT_DELETE_PATH).toBe('/api/account/delete');
    expect(accountDeleteUrl('preview')).toMatch(/^https:\/\/.+\/api\/account\/delete$/);
  });
});
