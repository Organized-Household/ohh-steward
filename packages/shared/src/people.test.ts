import { describe, expect, it } from 'vitest';
import {
  ADD_CHILD_MESSAGES,
  addChildMessage,
  addChildUrl,
  parsePeopleManageBody,
  peopleManageUrl,
  PEOPLE_MANAGE_PATH,
  birthDateFromParts,
  checkAddChild,
  isRealIsoDate,
  resetPinUrl,
} from './people';

describe('isRealIsoDate', () => {
  it('takes real dates only', () => {
    expect(isRealIsoDate('2016-02-29')).toBe(true);
    expect(isRealIsoDate('2015-02-29')).toBe(false);
    expect(isRealIsoDate('2016-04-31')).toBe(false);
    expect(isRealIsoDate('2016-4-3')).toBe(false);
    expect(isRealIsoDate(20160403)).toBe(false);
  });
});

describe('birthDateFromParts', () => {
  it('pads month and day', () => {
    expect(birthDateFromParts('2016', '4', '3')).toBe('2016-04-03');
    expect(birthDateFromParts(' 2016 ', '12', '31')).toBe('2016-12-31');
  });
  it('refuses dates that do not exist or are not numbers', () => {
    expect(birthDateFromParts('2015', '2', '29')).toBeNull();
    expect(birthDateFromParts('16', '1', '1')).toBeNull();
    expect(birthDateFromParts('2016', '13', '1')).toBeNull();
    expect(birthDateFromParts('2016', 'a', '1')).toBeNull();
    expect(birthDateFromParts('2016', '1', '')).toBeNull();
  });
});

describe('checkAddChild', () => {
  const pinChild = { displayName: ' Zoe ', birthDate: '2016-03-01', signInType: 'username_pin', username: ' Zoe_1 ', pin: '123456' };

  it('normalizes a username and PIN child', () => {
    expect(checkAddChild(pinChild)).toEqual({
      ok: true,
      value: { displayName: 'Zoe', birthDate: '2016-03-01', signInType: 'username_pin', username: 'zoe_1', pin: '123456' },
    });
  });

  it('drops username and PIN for a child with no app access', () => {
    expect(checkAddChild({ ...pinChild, signInType: 'none' })).toEqual({
      ok: true,
      value: { displayName: 'Zoe', birthDate: '2016-03-01', signInType: 'none', username: null, pin: null },
    });
  });

  it('ignores any person or household id in the body (R-1)', () => {
    const result = checkAddChild({ ...pinChild, personId: 'x', householdId: 'y', actor: 'z' });
    expect(result.ok && Object.keys(result.value).sort()).toEqual(['birthDate', 'displayName', 'pin', 'signInType', 'username']);
  });

  it('names every field that is wrong', () => {
    expect(checkAddChild({ displayName: '  ', birthDate: '2015-02-29', signInType: 'username_pin', username: 'a', pin: '12345' }))
      .toEqual({ ok: false, fields: ['displayName', 'birthDate', 'username', 'pin'] });
    expect(checkAddChild({ ...pinChild, displayName: 'x'.repeat(61) })).toEqual({ ok: false, fields: ['displayName'] });
  });

  it('refuses email children until S5.1 (B-1) and anything that is not an object', () => {
    expect(checkAddChild({ ...pinChild, signInType: 'email' })).toEqual({ ok: false, fields: ['signInType'] });
    expect(checkAddChild(null).ok).toBe(false);
    expect(checkAddChild([pinChild]).ok).toBe(false);
  });
});

describe('addChildMessage', () => {
  it('uses the database hint for places, and a plain message otherwise', () => {
    expect(addChildMessage('limit_reached', 'All 5 places are used')).toBe('All 5 places are used.');
    expect(addChildMessage('limit_reached', 'This plan is for one person')).toBe('This plan is for one person.');
    expect(addChildMessage('limit_reached', 'something else')).toBe('All 5 places are used.');
    expect(addChildMessage('username_taken')).toBe(ADD_CHILD_MESSAGES.usernameTaken);
    expect(addChildMessage('birth_date_out_of_range')).toBe(ADD_CHILD_MESSAGES.birthDateRange);
    expect(addChildMessage('unavailable')).toBe(ADD_CHILD_MESSAGES.failed);
  });
});

describe('urls', () => {
  it('point at the web app of the same environment', () => {
    expect(addChildUrl('preview')).toMatch(/^https:\/\/.+\/api\/people\/add-child$/);
    expect(resetPinUrl('preview')).toMatch(/^https:\/\/.+\/api\/auth\/reset-pin$/);
  });
});

describe('people manage body (DIP-S5.5 D-2)', () => {
  const id = '0f8a2c4e-1111-4222-8333-444455556666';
  it('reads the action and a lower-cased person id only', () => {
    expect(parsePeopleManageBody({ action: 'remove', personId: id.toUpperCase(), householdId: 'x' })).toEqual({ action: 'remove', personId: id });
    expect(parsePeopleManageBody({ action: 'restore', personId: id })).toEqual({ action: 'restore', personId: id });
    expect(parsePeopleManageBody({ action: 'delete', personId: id })).toEqual({ action: 'delete', personId: id });
  });
  it('refuses any other action, a bad id or a wrong shape', () => {
    for (const bad of [
      { action: 'hand_off', personId: id },
      { action: 'REMOVE', personId: id },
      { action: 'remove', personId: 'not-a-uuid' },
      { action: 'remove' },
      { personId: id },
      [id],
      null,
      'remove',
    ]) {
      expect(parsePeopleManageBody(bad)).toBeNull();
    }
  });
  it('builds the route address', () => {
    expect(peopleManageUrl('preview')).toMatch(/^https:\/\/.+\/api\/people\/manage$/);
    expect(PEOPLE_MANAGE_PATH).toBe('/api/people/manage');
  });
});
