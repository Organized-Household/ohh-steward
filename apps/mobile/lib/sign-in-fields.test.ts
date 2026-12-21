import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// AC5 (TC-3.2-5), changed by S3.7 (DIP-S3.7 B-4, owner rule Dec 12: every password field has the
// eye): the Username mode has one secure "PIN or password" field. Read from the screen's source,
// since the phone screens have no render tests yet.
const screen = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../app/sign-in.tsx'), 'utf8');

function inputBlock(id: string): string {
  const start = screen.indexOf(`id="${id}"`);
  expect(start, id).toBeGreaterThan(-1);
  const open = screen.lastIndexOf('<Input', start);
  const close = screen.indexOf('/>', start);
  return screen.slice(open, close);
}

describe('sign-in fields (D-9, AC5)', () => {
  it('makes the PIN or password field secure, with the eye that every password field has', () => {
    const secret = inputBlock('sign-in-secret');
    expect(secret).toContain('type="password"');
    expect(secret).toContain('label="PIN or password"');
    expect(secret).not.toContain('keyboard="number-pad"');
    expect(screen).not.toContain('id="sign-in-pin"');
  });

  it('never turns secure entry off by hand', () => {
    expect(screen).not.toMatch(/secureTextEntry=\{false\}/);
  });

  it('asks for the new password and the optional email twice, the passwords with the eye', () => {
    for (const id of ['first-password-new', 'first-password-repeat']) {
      expect(inputBlock(id)).toContain('type="password"');
      expect(inputBlock(id)).toContain('autoComplete="new-password"');
    }
    for (const id of ['first-password-email', 'first-password-email-repeat']) expect(inputBlock(id)).toContain('type="email"');
  });

  it('calls the username route, not the old child route, and keeps the temporary password out of navigation', () => {
    expect(screen).toContain('usernameSignInUrl(appEnv)');
    expect(screen).toContain('firstPasswordUrl(appEnv)');
    expect(screen).not.toContain('kidSignInUrl');
    expect(screen).not.toMatch(/router\.(push|replace)|params/);
  });

  it('keeps the household code to six capital characters and the username free of corrections', () => {
    const code = inputBlock('sign-in-household-code');
    expect(code).toContain('autoCapitalize="characters"');
    expect(code).toContain('maxLength={6}');
    const username = inputBlock('sign-in-username');
    expect(username).toContain('autoCapitalize="none"');
    expect(username).toContain('autoCorrect={false}');
  });
});

describe('autofill hints (STEW-180: Samsung Pass asked to save after every sign-in)', () => {
  it('marks the name and password fields so a password manager can match and fill them', () => {
    expect(inputBlock('sign-in-email')).toContain('autoComplete="email"');
    expect(inputBlock('sign-in-password')).toContain('autoComplete="current-password"');
    expect(inputBlock('sign-in-username')).toContain('autoComplete="username"');
    expect(inputBlock('sign-in-secret')).toContain('autoComplete="current-password"');
  });

  it('keeps the household code out of autofill, so it is never saved as the username', () => {
    expect(inputBlock('sign-in-household-code')).toContain('autoComplete="off"');
  });
});

describe('sign-in block centring (STEW-152 follow-up)', () => {
  it('centres the block from Powered by to the last button, and still grows to scroll', () => {
    const open = screen.indexOf("<View style={{ flexGrow: 1, justifyContent: 'center', gap: space.l }}>");
    expect(open).toBeGreaterThan(-1);
    expect(screen.indexOf('<PoweredByBlock />')).toBeGreaterThan(open);
    expect(screen.indexOf('</View>\n    </Screen>')).toBeGreaterThan(screen.indexOf('Sign in with a username instead'));
  });
});

describe('the password eye (STEW-185, owner Dec 21)', () => {
  const ui = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../packages/shared/src/ui/components.native.tsx'), 'utf8');
  it('shows a closed eye while masked and an open eye while shown, never the slashed eye', () => {
    expect(ui).toContain("import { Eye, EyeClosed } from 'lucide-react-native';");
    expect(ui).toMatch(/\{shown \? \(\s*<Eye size=\{20\}[^>]*\/>\s*\) : \(\s*<EyeClosed size=\{20\}[^>]*\/>\s*\)\}/);
    expect(ui).not.toContain('EyeOff');
  });
});
