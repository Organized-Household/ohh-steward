// STEW-145 (DIP-STEW-145): the profile card behind the banner's initials circle, and Settings renamed
// Preferences.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Me } from './me';
import { roleLine } from './menu';
import {
  profilePlanLine,
  PREFERENCES_PATH,
  PROFILE_AVATAR_SIZE,
  PROFILE_CARD_MAX_WIDTH,
  PROFILE_TEXT,
  profileButtonLabel,
  profileKey,
  profileRole,
} from './profile-card';

const read = (...parts: string[]) => readFileSync(join(__dirname, '..', ...parts), 'utf8');

const owner: Me = { displayName: 'Avery Lindqvist', role: 'parent', isOwner: true };
const parent: Me = { displayName: 'Sam Lindqvist', role: 'parent', isOwner: false };
const otherAdult: Me = { displayName: 'Nana Rose', role: 'other_adult', isOwner: false };
const child: Me = { displayName: 'Leo', role: 'child', isOwner: false };

describe('profilePlanLine (STEW-197 D-2)', () => {
  it("says the plan and period in Joseph's words, for parents only", () => {
    const parent = { role: 'parent' as const };
    expect(profilePlanLine(parent, 'family', 'monthly')).toBe('Family-Monthly');
    expect(profilePlanLine(parent, 'family', 'yearly')).toBe('Family-Yearly');
    expect(profilePlanLine(parent, 'individual', 'monthly')).toBe('Personal-Monthly');
    expect(profilePlanLine(parent, 'individual', 'yearly')).toBe('Personal-Yearly');
    for (const role of ['other_adult', 'child'] as const) expect(profilePlanLine({ role }, 'family', 'yearly')).toBeNull();
    expect(profilePlanLine(null, 'family', 'yearly')).toBeNull();
    expect(profilePlanLine(parent, null, 'yearly')).toBeNull();
    expect(profilePlanLine(parent, 'family', null)).toBeNull();
    expect(profilePlanLine(parent, 'family', undefined)).toBeNull();
  });

  it('is drawn under the role and passed from the shell', () => {
    const card = readFileSync(join(__dirname, '../components/ProfileCard.tsx'), 'utf8');
    expect(card).toMatch(/\{profileRole\(me\)\}[\s\S]*\{planLine \? \(/);
    const layout = readFileSync(join(__dirname, '../app/(app)/_layout.tsx'), 'utf8');
    expect(layout).toContain('planLine={profilePlanLine(data.me, data.plan, data.period)}');
  });
});

describe('profileRole (D-3, B-1)', () => {
  it('gives the owner, other parents and everyone else their words', () => {
    expect(profileRole(owner)).toBe('Account Owner');
    expect(profileRole(parent)).toBe('Parent');
    expect(profileRole(otherAdult)).toBe('Member of the family');
    expect(profileRole(child)).toBe('Member of the family');
  });

  it('says Account Owner for the one person on an Individual plan (the owner)', () => {
    expect(profileRole({ role: 'parent', isOwner: true })).toBe('Account Owner');
  });

  it('never calls a non-parent the owner', () => {
    expect(profileRole({ role: 'child', isOwner: true })).toBe('Member of the family');
    expect(profileRole({ role: 'other_adult', isOwner: true })).toBe('Member of the family');
  });

  it('is what the Menu header says too (B-3)', () => {
    for (const me of [owner, parent, otherAdult, child]) expect(roleLine(me)).toBe(profileRole(me));
  });
});

describe('the card’s words and sizes (D-1, D-2, D-4)', () => {
  it('has Preferences, Sign out and a close label', () => {
    expect(PROFILE_TEXT.preferences).toBe('Preferences');
    expect(PROFILE_TEXT.signOut).toBe('Sign out');
    expect(PROFILE_TEXT.close).toBe('Close profile');
  });

  it('keeps the old address for Preferences', () => {
    expect(PREFERENCES_PATH).toBe('/settings');
  });

  it('draws a bigger circle in a card at most 280 wide', () => {
    expect(PROFILE_AVATAR_SIZE).toBe(72);
    expect(PROFILE_CARD_MAX_WIDTH).toBe(280);
  });

  it('names the circle button for screen readers', () => {
    expect(profileButtonLabel('Leo')).toBe('Profile, signed in as Leo');
  });
});

describe('ProfileCard (D-2, D-5; B-2)', () => {
  const card = read('components', 'ProfileCard.tsx');

  it('is a React Native Modal that closes on the backdrop and on Android Back', () => {
    expect(card).toContain("from 'react-native'");
    expect(card).toMatch(/<Modal[^>]*transparent/);
    expect(card).toContain('onRequestClose={onClose}');
    expect(card).toMatch(/accessibilityLabel=\{PROFILE_TEXT\.close\}\s*onPress=\{onClose\}/);
  });

  it('shows the initials and the role, with no name line (B-2)', () => {
    expect(card).toContain('initialsOf(me.displayName)');
    expect(card).toContain('profileRole(me)');
    expect(card).not.toContain('{me.displayName}');
  });

  it('puts Preferences before Sign out in one row, spread to both sides', () => {
    expect(card).toContain("justifyContent: 'space-between'");
    expect(card.indexOf('PROFILE_TEXT.preferences')).toBeLessThan(card.indexOf('PROFILE_TEXT.signOut'));
  });

  it('uses the banner circle colours', () => {
    expect(card).toContain("me.role === 'child' ? colors.tint : colors.accent");
  });
});

describe('the banner opens the card (D-1)', () => {
  const avatar = read('components', 'InitialsAvatar.tsx');
  const banner = read('components', 'FamilyBanner.tsx');
  const shell = read('app', '(app)', '_layout.tsx');

  it('makes the circle a button only when given onPress', () => {
    expect(avatar).toContain('if (!onPress) return circle;');
    expect(avatar).toContain('accessibilityRole="button"');
    expect(avatar).toContain('profileButtonLabel(me.displayName)');
  });

  it('passes onPress to the circle and draws the card', () => {
    expect(banner).toContain('<InitialsAvatar me={me} onPress=');
    expect(banner).toContain('<ProfileCard');
  });

  it('opens Preferences like a Menu row and signs out on this phone only (D-4, D-5; STEW-184 D-1)', () => {
    expect(shell).toContain('openFromMenu(router as unknown as ShellRouter, PREFERENCES_PATH)');
    // The session's signOut: scope local, or with Face ID on, the kept locked sign-in.
    expect(shell).toContain('await signOut();');
    const session = readFileSync(join(__dirname, 'session.tsx'), 'utf8');
    expect(session).toContain("client.auth.signOut({ scope: 'local' })");
  });
});

describe('the card closes for sign-out and for a new person (review, Dec 14)', () => {
  const banner = read('components', 'FamilyBanner.tsx');

  it('gives each person a different key, and none when signed out', () => {
    expect(profileKey(null)).toBeNull();
    expect(profileKey(owner)).toBe(profileKey({ ...owner }));
    const keys = new Set([owner, parent, otherAdult, child].map(profileKey));
    expect(keys.size).toBe(4);
    expect(profileKey({ ...owner, isOwner: false })).not.toBe(profileKey(owner));
  });

  it('closes the card when the person changes', () => {
    expect(banner).toMatch(/const who = profileKey\(me\);\s*useEffect\(\(\) => \{\s*setProfileOpen\(false\);\s*\}, \[who\]\);/);
  });

  it('closes the card before signing out', () => {
    expect(banner).toMatch(/setProfileOpen\(false\);\s*await onSignOut\(\);/);
  });
});

describe('Settings is now Preferences (D-4)', () => {
  const settings = read('app', '(app)', 'settings.tsx');

  it('titles the screen Preferences, loading included', () => {
    expect(settings).not.toContain('title="Settings"');
    expect(settings.match(/title="Preferences"/g)?.length).toBe(2);
  });

  it('points the two-step hints at Preferences', () => {
    expect(read('lib', 'two-step.ts')).toContain('They can turn it on again in Preferences.');
    expect(read('lib', 'notices.ts')).toContain('You can turn it on again in Preferences.');
  });
});
