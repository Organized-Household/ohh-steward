import { describe, expect, it } from 'vitest';
import {
  ACCEPT_INVITE_PATH,
  INVITE_MESSAGES,
  LOOKUP_INVITE_PATH,
  SEND_INVITE_PATH,
  checkInvite,
  checkInvitePassword,
  inviteEndDate,
  inviteLink,
  inviteShareText,
  isInviteToken,
  isUuid,
  sendInviteUrl,
  withEmail,
} from './invites';

// DIP-S5.1 D-4. Invented names only.
const TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ_-01234';

describe('the invite link and its text (B-2, B-4)', () => {
  it('puts the token after # on the web app of the same environment', () => {
    expect(inviteLink('production', TOKEN)).toBe(`https://ohh-steward.vercel.app/invite#${TOKEN}`);
    expect(inviteLink('preview', TOKEN)).toMatch(/^https:\/\/ohh-steward-git-dev-[^/]+\/invite#/);
  });

  it('accepts only 43 base64url characters as a token', () => {
    expect(isInviteToken(TOKEN)).toBe(true);
    expect(isInviteToken(TOKEN.slice(1))).toBe(false);
    expect(isInviteToken(`${TOKEN}=`)).toBe(false);
    expect(isInviteToken(TOKEN.replace('_', '+'))).toBe(false);
    expect(isInviteToken(42)).toBe(false);
  });

  it('writes the share text with the end date', () => {
    const text = inviteShareText({
      inviterName: 'Ava',
      householdName: 'Saving Elms',
      link: 'https://example.invalid/invite#x',
      expiresAt: new Date(2026, 11, 20, 12).toISOString(),
    });
    expect(text).toBe(
      'Ava invited you to Saving Elms on Steward. Set your password here: https://example.invalid/invite#x. The link works once and ends on December 20.',
    );
    expect(inviteEndDate('not a date')).toBe('');
  });

  it('has the route paths', () => {
    expect(SEND_INVITE_PATH).toBe('/api/people/send-invite');
    expect(LOOKUP_INVITE_PATH).toBe('/api/invites/lookup');
    expect(ACCEPT_INVITE_PATH).toBe('/api/invites/accept');
    expect(isUuid('6f1c2b8e-0c4e-4a57-9d55-1f0a9e3b7c21')).toBe(true);
    expect(isUuid('6f1c2b8e')).toBe(false);
    expect(sendInviteUrl('production')).toBe('https://ohh-steward.vercel.app/api/people/send-invite');
  });
});

describe('the invite form (D-4)', () => {
  it('trims the name and lower-cases the email', () => {
    expect(checkInvite({ displayName: '  Bea ', email: ' Bea@Example.COM ', role: 'parent' })).toEqual({
      ok: true,
      value: { displayName: 'Bea', email: 'bea@example.com', role: 'parent', birthYear: null, birthMonth: null },
    });
  });

  it('drops a month and year for an adult and needs them for a child (DIP-S5.7)', () => {
    expect(checkInvite({ displayName: 'Oli', email: 'o@example.com', role: 'other_adult', birthYear: 1990, birthMonth: 1 })).toEqual({
      ok: true,
      value: { displayName: 'Oli', email: 'o@example.com', role: 'other_adult', birthYear: null, birthMonth: null },
    });
    expect(checkInvite({ displayName: 'Eve', email: 'e@example.com', role: 'child' })).toEqual({ ok: false, fields: ['birthMonth'] });
    expect(checkInvite({ displayName: 'Eve', email: 'e@example.com', role: 'child', birthYear: 2013, birthMonth: 13 })).toEqual({
      ok: false,
      fields: ['birthMonth'],
    });
    expect(checkInvite({ displayName: 'Eve', email: 'e@example.com', role: 'child', birthYear: 13, birthMonth: 2 })).toEqual({
      ok: false,
      fields: ['birthMonth'],
    });
    expect(checkInvite({ displayName: 'Eve', email: 'e@example.com', role: 'child', birthYear: 2013, birthMonth: 2 })).toEqual({
      ok: true,
      value: { displayName: 'Eve', email: 'e@example.com', role: 'child', birthYear: 2013, birthMonth: 2 },
    });
  });

  it('refuses a full birth date for anyone (DIP-S5.7 B-4)', () => {
    expect(checkInvite({ displayName: 'Eve', email: 'e@example.com', role: 'child', birthYear: 2013, birthMonth: 2, birthDate: '2013-02-28' }))
      .toEqual({ ok: false, fields: ['birthMonth'] });
    expect(checkInvite({ displayName: 'Oli', email: 'o@example.com', role: 'other_adult', birthDate: '1990-01-01' }))
      .toEqual({ ok: false, fields: ['birthMonth'] });
  });

  it('names every wrong field', () => {
    expect(checkInvite({ displayName: ' ', email: 'nope', role: 'owner' })).toEqual({ ok: false, fields: ['displayName', 'email', 'role'] });
    expect(checkInvite(null)).toEqual({ ok: false, fields: ['displayName', 'email', 'role'] });
    expect(checkInvite({ displayName: 'x'.repeat(61), email: 'a@b.co', role: 'parent' })).toEqual({ ok: false, fields: ['displayName'] });
  });

  it('checks the new password the way sign-up does', () => {
    expect(checkInvitePassword('')).toBe('missing');
    expect(checkInvitePassword(undefined)).toBe('missing');
    expect(checkInvitePassword('é'.repeat(37))).toBe('too_long');
    expect(checkInvitePassword('maple-Syrup-42')).toBeNull();
  });

  it('fills in the email in a message', () => {
    expect(withEmail(INVITE_MESSAGES.alreadyMember, 'bea@example.com')).toBe('bea@example.com is already in your household.');
  });
});
