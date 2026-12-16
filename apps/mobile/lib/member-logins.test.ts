import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ADD_ADULT_TEXT,
  addAdult,
  adultRoleOnly,
  canResetPassword,
  checkAddAdultForm,
  resetMemberPassword,
  RESET_PASSWORD_TEXT,
  setFirstPassword,
  signInWithUsernameSecret,
} from './member-logins';

// S3.7 on the phone (DIP-S3.7 D-5, D-7): the route calls, their answers and the screens' shape.
type Call = { url: string; init: RequestInit };

function fake(status: number, body: unknown) {
  const calls: Call[] = [];
  const fetchFn = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(body === null ? '' : JSON.stringify(body), { status });
  };
  return { fetchFn, calls };
}

const LOGIN = { householdCode: 'K7M2QP', username: 'test_auntie', temporaryPassword: 'ABCDEFGH23' };
const SESSION = { accessToken: 'a', refreshToken: 'r', expiresAt: 1 };

describe('username sign-in', () => {
  it('checks the fields before sending, and sends the PIN or password untouched', async () => {
    const { fetchFn, calls } = fake(200, SESSION);
    expect(await signInWithUsernameSecret(fetchFn, 'u', { householdCode: 'x', username: 'sam', secret: 'p' })).toEqual({ kind: 'invalid_code' });
    expect(await signInWithUsernameSecret(fetchFn, 'u', { householdCode: 'k7m 2qp', username: 'a', secret: 'p' })).toEqual({ kind: 'invalid_username' });
    expect(await signInWithUsernameSecret(fetchFn, 'u', { householdCode: 'k7m 2qp', username: 'Sam', secret: '' })).toEqual({ kind: 'secret_missing' });
    expect(calls).toHaveLength(0);
    expect(await signInWithUsernameSecret(fetchFn, 'u', { householdCode: 'k7m 2qp', username: 'Sam', secret: ' Pass word ' })).toEqual({ kind: 'signed_in', ...SESSION });
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ householdCode: 'K7M2QP', username: 'sam', secret: ' Pass word ' });
  });

  it('reads each fixed answer', async () => {
    const cases: [number, unknown, string][] = [
      [409, { error: 'password_change_required' }, 'password_change_required'],
      [401, { error: 'wrong_credentials' }, 'wrong_credentials'],
      [429, { error: 'paused', pausedUntil: '2026-12-14T12:00:00Z' }, 'paused'],
      [429, { error: 'too_many_tries' }, 'too_many_tries'],
      [503, { error: 'not_configured' }, 'not_configured'],
      [500, null, 'failed'],
      [200, { accessToken: 'a' }, 'failed'],
    ];
    for (const [status, body, kind] of cases) {
      const { fetchFn } = fake(status, body);
      expect((await signInWithUsernameSecret(fetchFn, 'u', { householdCode: 'K7M2QP', username: 'sam', secret: 'x' })).kind).toBe(kind);
    }
  });
});

describe('set your own password', () => {
  it('sends an email only when one was typed', async () => {
    const { fetchFn, calls } = fake(200, SESSION);
    const base = { householdCode: 'K7M2QP', username: 'test_auntie', temporaryPassword: 'ABCDEFGH23', newPassword: 'river-lantern-42!' };
    await setFirstPassword(fetchFn, 'u', { ...base, email: '  ' });
    await setFirstPassword(fetchFn, 'u', { ...base, email: ' a@example.com ' });
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual(base);
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ ...base, email: 'a@example.com' });
  });

  it('reads the refusals', async () => {
    const base = { householdCode: 'K7M2QP', username: 'u_1', temporaryPassword: 'T', newPassword: 'N', email: '' };
    for (const [status, error] of [[400, 'weak_password'], [400, 'same_password'], [409, 'email_exists'], [409, 'not_needed']] as const) {
      expect((await setFirstPassword(fake(status, { error }).fetchFn, 'u', base)).kind).toBe(error);
    }
  });
});

describe('add an adult and reset a password', () => {
  it('checks the form first and sends nothing when it is wrong', async () => {
    expect(checkAddAdultForm({ displayName: ' ', role: 'parent', username: 'a' })).toEqual({
      ok: false,
      errors: { displayName: ADD_ADULT_TEXT.nameError, username: ADD_ADULT_TEXT.usernameError },
    });
    const { fetchFn, calls } = fake(200, LOGIN);
    expect((await addAdult(fetchFn, 'u', 'tok', { displayName: '', role: 'parent', username: 'ok_name' })).ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('sends the three fields with the token and gives the login back once', async () => {
    const { fetchFn, calls } = fake(200, LOGIN);
    expect(await addAdult(fetchFn, 'u', 'tok', { displayName: ' Test Auntie ', role: 'other_adult', username: 'Test_Auntie' })).toEqual({ ok: true, login: LOGIN });
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ displayName: 'Test Auntie', role: 'other_adult', username: 'Test_Auntie' });
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer tok');
  });

  it('puts a taken username on the field and the places message in the banner', async () => {
    const taken = await addAdult(fake(409, { error: 'username_taken' }).fetchFn, 'u', 't', { displayName: 'A', role: 'parent', username: 'abc' });
    expect(taken).toEqual({ ok: false, message: 'That username is already used in your household. If it belongs to someone you removed, restore them from Removed on People.', errors: { username: 'That username is already used in your household. If it belongs to someone you removed, restore them from Removed on People.' } });
    const full = await addAdult(fake(409, { error: 'limit_reached', hint: 'A family can have 2 parents' }).fetchFn, 'u', 't', { displayName: 'A', role: 'parent', username: 'abc' });
    expect(full).toEqual({ ok: false, message: 'A family can have 2 parents.', errors: {} });
    const lost = await addAdult(fake(500, { error: 'added_without_details' }).fetchFn, 'u', 't', { displayName: 'A', role: 'parent', username: 'abc' });
    expect(lost).toEqual({ ok: false, message: ADD_ADULT_TEXT.addedWithoutDetails, errors: {} });
  });

  it('resets through the route and reads its refusals', async () => {
    const { fetchFn, calls } = fake(200, LOGIN);
    expect(await resetMemberPassword(fetchFn, 'u', 'tok', 'p1')).toEqual({ ok: true, login: LOGIN });
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ personId: 'p1' });
    expect((await resetMemberPassword(fake(500, { error: 'reset_without_details' }).fetchFn, 'u', 't', 'p')).ok).toBe(false);
    expect(await resetMemberPassword(fake(403, { error: 'not_allowed' }).fetchFn, 'u', 't', 'p')).toEqual({
      ok: false,
      message: 'Only the account owner can reset an adult’s password.',
      errors: {},
    });
  });

  it('shows Reset password to the owner only, on another adult with a username login', () => {
    const adult = { role: 'other_adult' as const, signInType: 'username_password' as const, isOwner: false };
    expect(canResetPassword({ role: 'parent', isOwner: true }, adult)).toBe(true);
    expect(canResetPassword({ role: 'parent', isOwner: false }, adult)).toBe(false);
    expect(canResetPassword(null, adult)).toBe(false);
    expect(canResetPassword({ role: 'parent', isOwner: true }, { ...adult, signInType: 'email' })).toBe(false);
    expect(canResetPassword({ role: 'parent', isOwner: true }, { ...adult, isOwner: true })).toBe(false);
    expect(canResetPassword({ role: 'parent', isOwner: true }, { ...adult, role: 'child', signInType: 'username_pin' })).toBe(false);
  });
});

describe('the screens (D-5)', () => {
  const read = (...parts: string[]) => readFileSync(join(__dirname, '..', ...parts), 'utf8');
  const addAdultScreen = read('app', '(app)', 'add-adult.tsx');
  const people = read('app', '(app)', 'people.tsx');
  const addChild = read('app', '(app)', 'add-child.tsx');
  const card = read('components', 'LoginCard.tsx');

  it('renders Add an adult inside the shell, with a username and no email', () => {
    expect(addAdultScreen).toContain('<ShellPage title={ADD_ADULT_TEXT.title} back={PEOPLE_PATH}>');
    expect(addAdultScreen).toContain('id="add-adult-username"');
    expect(addAdultScreen).not.toMatch(/type="email"|email/i);
  });

  it('shows the login once, with the note that it is shown only now', () => {
    expect(card).toContain('ADD_ADULT_TEXT.shownOnlyNow');
    expect(ADD_ADULT_TEXT.shownOnlyNow).toContain('This password is shown only now.');
    for (const screen of [addAdultScreen, people]) expect(screen).toContain('<LoginCard');
  });

  it('swaps Invite an adult for Add an adult on People and asks before a reset', () => {
    expect(people).toContain('ADD_ADULT_SCREEN_PATH');
    expect(people).not.toContain('INVITE_ADULT_SCREEN_PATH');
    expect(people).toContain('RESET_PASSWORD_TEXT.confirm(person.displayName)');
    expect(RESET_PASSWORD_TEXT.confirm('Test Auntie')).toContain('stops working at once');
  });

  it('offers only the adult role that has room when People says so (STEW-161)', () => {
    expect(adultRoleOnly('parent')).toBe('parent');
    expect(adultRoleOnly('other_adult')).toBe('other_adult');
    expect(adultRoleOnly('child')).toBeNull();
    expect(adultRoleOnly(undefined)).toBeNull();
    expect(adultRoleOnly(['parent'])).toBeNull();
    expect(addAdultScreen).toContain("only !== 'other_adult'");
    expect(addAdultScreen).toContain("only !== 'parent'");
    expect(people).toContain('addChoices(viewerRole, ok.plan');
    expect(people).toContain('{choices.child ? <Button label={PEOPLE_TEXT.addChild}');
    expect(people).toContain('{choices.message ? <Text tone="mid">{choices.message}</Text> : null}');
  });

  it('takes the Email choice off Add a child', () => {
    expect(addChild).not.toContain('childEmail');
    expect(addChild).not.toContain('INVITE_TEXT');
    expect(addChild).not.toContain('add-child-email');
  });
});
