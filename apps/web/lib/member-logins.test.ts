import { describe, expect, it } from 'vitest';
import {
  asRefusal,
  handleAddAdult,
  handleFirstPassword,
  handleResetMemberPassword,
  handleUsernameSignIn,
  hiddenMemberEmail,
  type AuthSignInOutcome,
  type BeginRow,
  type MemberLoginDeps,
  type MemberLoginTools,
} from './member-logins';

// Invented data only. Every test also checks that no secret and no hidden address leaves the
// route (build note 4).
const PERSON = '0f8a2c4e-1111-4222-8333-444455556666';
const ACTOR = '1a2b3c4d-1111-4222-8333-444455556666';
const AUTH_USER = '9e8d7c6b-1111-4222-8333-444455556666';
const HIDDEN = `${AUTH_USER}@members.ohh-steward.invalid`;
const TEMP = 'K7M2QPX9AB';
const NEW_PASSWORD = 'river-lantern-42';

const tools: MemberLoginTools = { randomInt: () => 0, randomId: () => AUTH_USER };
const FIXED_TEMP = '2222222222';

function post(path: string, body: unknown, token?: string): Request {
  return new Request(`https://example.invalid${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function read(response: Response) {
  const text = await response.text();
  return { status: response.status, text, json: text ? JSON.parse(text) : null, cache: response.headers.get('cache-control') };
}

function expectNoSecrets(text: string, ...secrets: string[]) {
  expect(text).not.toContain('ohh-steward.invalid');
  expect(text).not.toContain(AUTH_USER);
  for (const secret of secrets) expect(text).not.toContain(secret);
}

const adultRow: BeginRow = {
  personId: PERSON, email: HIDDEN, signInType: 'username_password', mustSetPassword: false, allowed: true, pausedUntil: null,
};
const tempRow: BeginRow = { ...adultRow, mustSetPassword: true };
const session = (token = 'access'): AuthSignInOutcome =>
  ({ ok: true, userId: AUTH_USER, accessToken: token, refreshToken: `${token}-refresh`, expiresAt: 1765560000 });

function fakeDeps(over: Partial<MemberLoginDeps> = {}) {
  const calls: Record<string, unknown[][]> = {};
  const logs: string[] = [];
  const note = (name: string, ...args: unknown[]) => {
    (calls[name] ??= []).push(args);
  };
  const deps: MemberLoginDeps = {
    getUserId: async (token) => (note('getUserId', token), token === 'parent' || token === 'owner' ? 'user' : null),
    prepareAdd: async (token, input) => (note('prepareAdd', token, input), { ok: true, actorPersonId: ACTOR }),
    createLogin: async (email, password) => (note('createLogin', email, password), { ok: true, userId: AUTH_USER }),
    create: async (actor, input, authUser) => (note('create', actor, input, authUser), { ok: true, personId: PERSON }),
    deleteLogin: async (userId) => void note('deleteLogin', userId),
    loginNames: async (personId) => (note('loginNames', personId), { householdCode: 'K7M2QP', username: 'test_auntie' }),
    begin: async (code, username) => (note('begin', code, username), adultRow),
    signIn: async (email, secret) => (note('signIn', email, secret), session()),
    revoke: async (token) => void note('revoke', token),
    succeeded: async (personId) => void note('succeeded', personId),
    setPassword: async (user, password, email) => (note('setPassword', user, password, email), { ok: true }),
    finish: async (personId) => void note('finish', personId),
    prepareReset: async (token, personId) => (note('prepareReset', token, personId), { actorPersonId: ACTOR, memberAuthUserId: AUTH_USER }),
    recordReset: async (actor, personId) => void note('recordReset', actor, personId),
    log: (line) => void logs.push(line),
    ...over,
  };
  return { calls, logs, deps };
}

describe('add an adult (D-4)', () => {
  const body = { displayName: ' Test Auntie ', role: 'other_adult', username: 'Test_Auntie', householdId: 'ignored' };

  it('makes the login and returns the code, username and the temporary password once', async () => {
    const { calls, deps } = fakeDeps();
    const result = await read(await handleAddAdult(post('/api/people/add-adult', body, 'parent'), deps, tools));
    expect(result.status).toBe(200);
    expect(result.cache).toBe('no-store');
    expect(result.json).toEqual({ householdCode: 'K7M2QP', username: 'test_auntie', temporaryPassword: FIXED_TEMP });
    expect(calls.prepareAdd).toEqual([['parent', { displayName: 'Test Auntie', role: 'other_adult', username: 'test_auntie' }]]);
    expect(calls.createLogin).toEqual([[HIDDEN, FIXED_TEMP]]);
    expect(calls.create).toEqual([[ACTOR, { displayName: 'Test Auntie', role: 'other_adult', username: 'test_auntie' }, AUTH_USER]]);
    expectNoSecrets(result.text);
  });

  it('refuses a bad body, a child role and a missing token', async () => {
    const { deps, calls } = fakeDeps();
    for (const bad of ['x', { ...body, role: 'child' }, { ...body, username: 'a b' }, { ...body, displayName: '' }]) {
      expect((await handleAddAdult(post('/api/people/add-adult', bad, 'parent'), deps, tools)).status).toBe(400);
    }
    expect((await read(await handleAddAdult(post('/api/people/add-adult', body), deps, tools))).json).toEqual({ error: 'not_signed_in' });
    expect((await handleAddAdult(post('/api/people/add-adult', body, 'stranger'), deps, tools)).status).toBe(401);
    expect(calls.createLogin).toBeUndefined();
  });

  it('passes on the database refusals and makes no sign-in', async () => {
    for (const [error, status] of [['not_allowed', 403], ['username_taken', 409], ['limit_reached', 409]] as const) {
      const { deps, calls } = fakeDeps({ prepareAdd: async () => ({ ok: false, error, hint: 'All 7 places are used' }) });
      const result = await read(await handleAddAdult(post('/api/people/add-adult', body, 'parent'), deps, tools));
      expect(result.status).toBe(status);
      expect(result.json.error).toBe(error);
      expect(calls.createLogin).toBeUndefined();
    }
  });

  it('deletes only the sign-in it made when the person is not added', async () => {
    const { deps, calls } = fakeDeps({ create: async () => ({ ok: false, error: 'username_taken' }) });
    const result = await read(await handleAddAdult(post('/api/people/add-adult', body, 'parent'), deps, tools));
    expect(result.status).toBe(409);
    expect(calls.deleteLogin).toEqual([[AUTH_USER]]);
    expectNoSecrets(result.text, FIXED_TEMP);
  });

  it('logs no secret or address when the clean-up fails', async () => {
    const { deps, logs } = fakeDeps({
      create: async () => { throw new Error('db down'); },
      deleteLogin: async () => { throw new Error('auth down'); },
    });
    const result = await read(await handleAddAdult(post('/api/people/add-adult', body, 'parent'), deps, tools));
    expect(result.status).toBe(503);
    expect(logs).toHaveLength(1);
    for (const line of logs) {
      expect(line).not.toContain(FIXED_TEMP);
      expect(line).not.toContain('ohh-steward.invalid');
    }
  });

  it('makes the hidden address on the members domain', () => {
    expect(hiddenMemberEmail(() => 'abc')).toBe('abc@members.ohh-steward.invalid');
  });

  it('maps the database codes', () => {
    expect(asRefusal({ message: 'role_not_allowed' })).toEqual({ ok: false, error: 'invalid_input', hint: null });
    expect(asRefusal({ message: 'something else' })).toBeNull();
  });
});

describe('username sign-in (D-4)', () => {
  const body = { householdCode: 'k7m 2qp', username: 'Test_Auntie', secret: NEW_PASSWORD };

  it('signs an adult in and returns the tokens only', async () => {
    const { deps, calls } = fakeDeps();
    const result = await read(await handleUsernameSignIn(post('/api/auth/username-sign-in', body), deps));
    expect(result.status).toBe(200);
    expect(result.json).toEqual({ accessToken: 'access', refreshToken: 'access-refresh', expiresAt: 1765560000 });
    expect(calls.begin).toEqual([['K7M2QP', 'test_auntie']]);
    expect(calls.signIn).toEqual([[HIDDEN, NEW_PASSWORD]]);
    expect(calls.succeeded).toEqual([[PERSON]]);
    expectNoSecrets(result.text, NEW_PASSWORD);
  });

  it('signs a child in with a PIN the same way', async () => {
    const { deps } = fakeDeps({ begin: async () => ({ ...adultRow, signInType: 'username_pin' }) });
    expect((await handleUsernameSignIn(post('/api/auth/username-sign-in', { ...body, secret: '042917' }), deps)).status).toBe(200);
  });

  it('hands out no session with a temporary password (D-2.1)', async () => {
    const { deps, calls } = fakeDeps({ begin: async () => tempRow });
    const result = await read(await handleUsernameSignIn(post('/api/auth/username-sign-in', { ...body, secret: TEMP }), deps));
    expect(result.status).toBe(409);
    expect(result.json).toEqual({ error: 'password_change_required' });
    expect(calls.revoke).toEqual([['access']]);
    expectNoSecrets(result.text, TEMP, 'access');
  });

  it('gives one answer for an unknown household or username and a wrong secret', async () => {
    const unknown = fakeDeps({ begin: async () => null });
    const wrong = fakeDeps({ signIn: async () => ({ ok: false, status: 400, code: 'invalid_credentials' }) });
    const a = await read(await handleUsernameSignIn(post('/api/auth/username-sign-in', body), unknown.deps));
    const b = await read(await handleUsernameSignIn(post('/api/auth/username-sign-in', body), wrong.deps));
    expect([a.status, a.json]).toEqual([401, { error: 'wrong_credentials' }]);
    expect([b.status, b.json]).toEqual([401, { error: 'wrong_credentials' }]);
    expect(unknown.calls.signIn).toBeUndefined();
  });

  it('answers paused without asking Auth, and on the fifth wrong try', async () => {
    const paused = fakeDeps({ begin: async () => ({ ...adultRow, allowed: false, email: null, pausedUntil: '2026-12-14T20:15:00+00:00' }) });
    const a = await read(await handleUsernameSignIn(post('/api/auth/username-sign-in', body), paused.deps));
    expect([a.status, a.json]).toEqual([429, { error: 'paused', pausedUntil: '2026-12-14T20:15:00.000Z' }]);
    expect(paused.calls.signIn).toBeUndefined();
    const fifth = fakeDeps({
      begin: async () => ({ ...adultRow, pausedUntil: '2026-12-14T20:15:00+00:00' }),
      signIn: async () => ({ ok: false, status: 400, code: 'invalid_credentials' }),
    });
    expect((await handleUsernameSignIn(post('/api/auth/username-sign-in', body), fifth.deps)).status).toBe(429);
  });

  it('refuses a bad body and a missing configuration', async () => {
    const { deps } = fakeDeps();
    for (const bad of ['x', { ...body, secret: '' }, { ...body, secret: 'x'.repeat(73) }, { ...body, householdCode: '0000' }]) {
      expect((await handleUsernameSignIn(post('/api/auth/username-sign-in', bad), deps)).status).toBe(400);
    }
    expect((await handleUsernameSignIn(post('/api/auth/username-sign-in', body), null)).status).toBe(503);
  });
});

describe('set your own password (D-4)', () => {
  const body = { householdCode: 'K7M2QP', username: 'test_auntie', temporaryPassword: 'k7m2 qpx9ab', newPassword: NEW_PASSWORD };

  it('checks the temporary password, sets the new one, lifts the lock and signs in fresh', async () => {
    let n = 0;
    const { deps, calls } = fakeDeps({
      begin: async () => tempRow,
      signIn: async (email, secret) => ((calls.signIn ??= []).push([email, secret]), session(`s${++n}`)),
    });
    const result = await read(await handleFirstPassword(post('/api/auth/first-password', body), deps));
    expect(result.status).toBe(200);
    expect(result.json).toEqual({ accessToken: 's2', refreshToken: 's2-refresh', expiresAt: 1765560000 });
    expect(calls.signIn).toEqual([[HIDDEN, TEMP], [HIDDEN, NEW_PASSWORD]]);
    expect(calls.revoke).toEqual([['s1']]);
    expect(calls.setPassword).toEqual([[AUTH_USER, NEW_PASSWORD, null]]);
    expect(calls.finish).toEqual([[PERSON]]);
    expectNoSecrets(result.text, TEMP, NEW_PASSWORD, 's1');
  });

  it('makes a given email the sign-in email and signs in with it (B-5)', async () => {
    const { deps, calls } = fakeDeps({ begin: async () => tempRow });
    const result = await read(await handleFirstPassword(post('/api/auth/first-password', { ...body, email: ' Auntie@Example.com ' }), deps));
    expect(result.status).toBe(200);
    expect(calls.setPassword).toEqual([[AUTH_USER, NEW_PASSWORD, 'auntie@example.com']]);
    expect(calls.signIn?.[1]).toEqual(['auntie@example.com', NEW_PASSWORD]);
    expect(result.text).not.toContain('auntie@example.com');
  });

  it('refuses the temporary password as the new one, a bad email and a hidden email', async () => {
    const { deps, calls } = fakeDeps({ begin: async () => tempRow });
    const same = await read(await handleFirstPassword(post('/api/auth/first-password', { ...body, newPassword: 'k7m2qpx9ab' }), deps));
    expect([same.status, same.json]).toEqual([400, { error: 'same_password' }]);
    // STEW-181: the new password meets the rule on the server too.
    const weak = await read(await handleFirstPassword(post('/api/auth/first-password', { ...body, newPassword: 'nodigits' }), deps));
    expect([weak.status, weak.json]).toEqual([400, { error: 'weak_password' }]);
    for (const email of ['not-an-email', `x@members.ohh-steward.invalid`, 'x@kids.ohh-steward.invalid', 42]) {
      expect((await handleFirstPassword(post('/api/auth/first-password', { ...body, email }), deps)).status).toBe(400);
    }
    expect(calls.begin).toBeUndefined();
  });

  it('answers 401 for a wrong temporary password and changes nothing', async () => {
    const { deps, calls } = fakeDeps({ begin: async () => tempRow, signIn: async () => ({ ok: false, status: 400, code: 'invalid_credentials' }) });
    const result = await read(await handleFirstPassword(post('/api/auth/first-password', body), deps));
    expect([result.status, result.json]).toEqual([401, { error: 'wrong_credentials' }]);
    expect(calls.setPassword).toBeUndefined();
    expect(calls.finish).toBeUndefined();
  });

  it('answers 409 not_needed once the password is set, and 401 for a child', async () => {
    const done = fakeDeps({ begin: async () => adultRow });
    expect((await read(await handleFirstPassword(post('/api/auth/first-password', body), done.deps))).json).toEqual({ error: 'not_needed' });
    expect(done.calls.setPassword).toBeUndefined();
    expect(done.calls.revoke).toHaveLength(1);
    const child = fakeDeps({ begin: async () => ({ ...tempRow, signInType: 'username_pin' }) });
    expect((await handleFirstPassword(post('/api/auth/first-password', body), child.deps)).status).toBe(401);
    expect(child.calls.signIn).toBeUndefined();
  });

  it('passes on weak password and email in use, and keeps the lock', async () => {
    for (const [code, status, error] of [['weak_password', 400, 'weak_password'], ['email_exists', 409, 'email_exists']] as const) {
      const { deps, calls } = fakeDeps({ begin: async () => tempRow, setPassword: async () => ({ ok: false, status: 422, code }) });
      const result = await read(await handleFirstPassword(post('/api/auth/first-password', body), deps));
      expect([result.status, result.json]).toEqual([status, { error }]);
      expect(calls.finish).toBeUndefined();
      expectNoSecrets(result.text, TEMP, NEW_PASSWORD);
    }
  });

  it('logs no secret when lifting the lock fails', async () => {
    const { deps, logs } = fakeDeps({ begin: async () => tempRow, finish: async () => { throw new Error('db down'); } });
    expect((await handleFirstPassword(post('/api/auth/first-password', body), deps)).status).toBe(500);
    expect(logs.join('\n')).not.toMatch(/K7M2QPX9AB|river-lantern|ohh-steward\.invalid/);
  });
});

describe('the owner resets an adult password (D-4)', () => {
  const body = { personId: PERSON.toUpperCase() };

  it('locks first, then sets a new temporary password and returns it once', async () => {
    const order: string[] = [];
    const { deps, calls } = fakeDeps({
      recordReset: async (actor, personId) => void order.push(`record ${actor} ${personId}`),
      setPassword: async (user, password) => (order.push(`set ${user} ${password}`), { ok: true }),
    });
    const result = await read(await handleResetMemberPassword(post('/api/people/reset-password', body, 'owner'), deps, tools));
    expect(result.status).toBe(200);
    expect(result.json).toEqual({ householdCode: 'K7M2QP', username: 'test_auntie', temporaryPassword: FIXED_TEMP });
    expect(calls.prepareReset).toEqual([['owner', PERSON]]);
    expect(order).toEqual([`record ${ACTOR} ${PERSON}`, `set ${AUTH_USER} ${FIXED_TEMP}`]);
    expectNoSecrets(result.text);
  });

  it('refuses anyone the database refuses, and sets nothing', async () => {
    const { deps, calls } = fakeDeps({ prepareReset: async () => null });
    const result = await read(await handleResetMemberPassword(post('/api/people/reset-password', body, 'owner'), deps, tools));
    expect([result.status, result.json]).toEqual([403, { error: 'not_allowed' }]);
    expect(calls.recordReset).toBeUndefined();
    expect(calls.setPassword).toBeUndefined();
  });

  it('needs a token and a person id', async () => {
    const { deps } = fakeDeps();
    expect((await handleResetMemberPassword(post('/api/people/reset-password', body), deps, tools)).status).toBe(401);
    expect((await handleResetMemberPassword(post('/api/people/reset-password', { personId: 'x' }, 'owner'), deps, tools)).status).toBe(400);
  });

  it('gives no password when setting it fails', async () => {
    const { deps } = fakeDeps({ setPassword: async () => ({ ok: false, status: 500 }) });
    const result = await read(await handleResetMemberPassword(post('/api/people/reset-password', body, 'owner'), deps, tools));
    expect(result.status).toBe(503);
    expectNoSecrets(result.text, FIXED_TEMP);
  });
});
