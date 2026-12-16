import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHANGE_PASSWORD_TEXT, changePassword, secretKindFor } from './change-password';
import type { FetchLike } from './kid-sign-in';

// STEW-164 (DIP-STEW-164 D-6, D-7). Invented data only.
function answering(status: number, body: unknown, seen: Array<{ url: string; init: RequestInit }> = []): FetchLike {
  return async (url, init) => {
    seen.push({ url, init });
    return new Response(body === null ? '' : JSON.stringify(body), { status });
  };
}

const input = { currentSecret: 'old-lantern-11', newSecret: 'river-lantern-42' };

describe('secretKindFor (B-1)', () => {
  it('gives a PIN to a child and a password to everyone else', () => {
    expect(secretKindFor('0f8a2c4e-1111-4222-8333-444455556666@kids.ohh-steward.invalid')).toBe('pin');
    expect(secretKindFor('0f8a2c4e-1111-4222-8333-444455556666@members.ohh-steward.invalid')).toBe('password');
    expect(secretKindFor('avery@example.com')).toBe('password');
    expect(secretKindFor(undefined)).toBe('password');
  });
});

describe('changePassword (D-7)', () => {
  it('sends both secrets with the caller token and reads success', async () => {
    const seen: Array<{ url: string; init: RequestInit }> = [];
    expect(await changePassword(answering(200, { ok: true }, seen), 'https://web/api/auth/change-password', 'tok', input))
      .toEqual({ kind: 'changed' });
    expect(seen[0]!.init.method).toBe('POST');
    expect((seen[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer tok');
    expect(JSON.parse(String(seen[0]!.init.body))).toEqual(input);
  });

  it('reads every fixed answer', async () => {
    const cases: Array<[number, unknown, unknown]> = [
      [500, { error: 'not_finished' }, { kind: 'changed_not_signed_out' }],
      [401, { error: 'wrong_current' }, { kind: 'wrong_current' }],
      [429, { error: 'paused', pausedUntil: '2026-12-16T20:45:00.000Z' }, { kind: 'paused', pausedUntil: '2026-12-16T20:45:00.000Z' }],
      [429, { error: 'paused' }, { kind: 'too_many_tries' }],
      [429, { error: 'too_many_tries' }, { kind: 'too_many_tries' }],
      [400, { error: 'same_password' }, { kind: 'same_password' }],
      [400, { error: 'weak_password' }, { kind: 'weak_password' }],
      [400, { error: 'invalid_input' }, { kind: 'invalid_input' }],
      [403, { error: 'two_step_needed' }, { kind: 'two_step_needed' }],
      [403, { error: 'sign_in_again' }, { kind: 'sign_in_again' }],
      [401, { error: 'not_signed_in' }, { kind: 'sign_in_again' }],
      [403, { error: 'not_allowed' }, { kind: 'failed' }],
      [503, { error: 'unavailable' }, { kind: 'failed' }],
      [200, null, { kind: 'failed' }],
    ];
    for (const [status, body, result] of cases) {
      expect(await changePassword(answering(status, body), 'u', 't', input)).toEqual(result);
    }
  });

  it('says it failed when the network does', async () => {
    const broken: FetchLike = async () => {
      throw new Error('offline');
    };
    expect(await changePassword(broken, 'u', 't', input)).toEqual({ kind: 'failed' });
  });
});

describe('the Preferences section (D-6)', () => {
  const read = (...parts: string[]) => readFileSync(join(__dirname, '..', ...parts), 'utf8');
  const section = read('components', 'PasswordSection.tsx');
  const settings = read('app', '(app)', 'settings.tsx');

  it('sits inside Preferences, under Font, for everyone signed in', () => {
    expect(settings).toContain('<ShellPage title="Preferences" back="/home">');
    expect(settings.indexOf('<FontSection />')).toBeLessThan(settings.indexOf('<PasswordSection />'));
    expect(settings).toMatch(/\n {6}<PasswordSection \/>\n/);
  });

  it('has three boxes with the eye, a number pad for a PIN, and clears what was typed', () => {
    expect(section.match(/box\('change-/g)).toHaveLength(3);
    expect(section).toContain('type="password"');
    expect(section).toContain("keyboard={pin ? 'number-pad' : 'default'}");
    expect(section).toContain('setForm(EMPTY)');
    expect(section).toContain('checkChangePasswordForm(kind, form)');
  });

  it('words the buttons for a password or a PIN', () => {
    expect(CHANGE_PASSWORD_TEXT.password.button).toBe('Change password');
    expect(CHANGE_PASSWORD_TEXT.pin.button).toBe('Change PIN');
  });
});
