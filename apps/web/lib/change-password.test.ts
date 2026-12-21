import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  handleChangePassword,
  sessionIdOf,
  supabaseChangePasswordDeps,
  type ChangeBeginRow,
  type ChangePasswordDeps,
} from './change-password';
import type { AuthSignInOutcome } from './member-logins';

// STEW-164 (DIP-STEW-164 D-3). Invented data only. Every answer is also checked for secrets and addresses.
const PERSON = '0f8a2c4e-1111-4222-8333-444455556666';
const AUTH_USER = '9e8d7c6b-1111-4222-8333-444455556666';
const SESSION = '5a5a5a5a-1111-4222-8333-444455556666';
const EMAIL = 'avery@example.invalid';
const CURRENT = 'old-lantern-11';
const NEXT = 'river-lantern-42';

function post(body: unknown, token: string | null = 'caller'): Request {
  return new Request('https://example.invalid/api/auth/change-password', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function read(response: Response) {
  const text = await response.text();
  expect(text).not.toContain(EMAIL);
  expect(text).not.toContain(CURRENT);
  expect(text).not.toContain(NEXT);
  expect(text).not.toContain(AUTH_USER);
  return { status: response.status, json: text ? JSON.parse(text) : null };
}

const row: ChangeBeginRow = { personId: PERSON, email: EMAIL, signInType: 'email', allowed: true, pausedUntil: null };
const check: AuthSignInOutcome = { ok: true, userId: AUTH_USER, accessToken: 'check', refreshToken: 'check-r', expiresAt: 1 };

function fakeDeps(over: Partial<ChangePasswordDeps> = {}) {
  const calls: string[] = [];
  const args: Record<string, unknown[]> = {};
  const logs: string[] = [];
  const note = (name: string, ...a: unknown[]) => {
    calls.push(name);
    args[name] = a;
  };
  const deps: ChangePasswordDeps = {
    getCaller: async (token) => (note('getCaller', token), token === 'caller' ? { userId: AUTH_USER, sessionId: SESSION } : null),
    twoStepOk: async () => (note('twoStepOk'), true),
    callerPersonId: async () => (note('callerPersonId'), PERSON),
    begin: async (id) => (note('begin', id), row),
    checkCurrent: async (email, secret) =>
      (note('checkCurrent', email, secret), secret === CURRENT ? check : { ok: false, status: 400, code: 'invalid_credentials' }),
    endSession: async (token) => void note('endSession', token),
    succeeded: async (id) => void note('succeeded', id),
    updateAsCaller: async (token, secret) => (note('updateAsCaller', token, secret), { ok: true }),
    finish: async (id, keep) => void note('finish', id, keep),
    log: (line) => void logs.push(line),
    ...over,
  };
  return { deps, calls, args, logs };
}

const good = { currentSecret: CURRENT, newSecret: NEXT };

describe('change password (D-3)', () => {
  it('changes it as the caller and keeps only this session', async () => {
    const f = fakeDeps();
    const r = await read(await handleChangePassword(post(good), f.deps));
    expect(r).toEqual({ status: 200, json: { ok: true } });
    expect(f.calls).toEqual(['getCaller', 'twoStepOk', 'callerPersonId', 'begin', 'checkCurrent', 'endSession',
      'succeeded', 'updateAsCaller', 'finish']);
    expect(f.args.begin).toEqual([AUTH_USER]);
    expect(f.args.endSession).toEqual(['check']);
    expect(f.args.updateAsCaller).toEqual(['caller', NEXT]);
    expect(f.args.finish).toEqual([PERSON, SESSION]);
  });

  it('refuses bad bodies before anything is counted', async () => {
    for (const body of ['nope', {}, { currentSecret: CURRENT }, { currentSecret: '', newSecret: NEXT }, { currentSecret: CURRENT, newSecret: 'x'.repeat(73) }]) {
      const f = fakeDeps();
      expect((await read(await handleChangePassword(post(body), f.deps))).json).toEqual({ error: 'invalid_input' });
      expect(f.calls).toEqual([]);
    }
    const f = fakeDeps();
    expect((await read(await handleChangePassword(post({ currentSecret: NEXT, newSecret: NEXT }), f.deps))).json)
      .toEqual({ error: 'same_password' });
    expect(f.calls).toEqual([]);
  });

  it('refuses a body over 1 KB', async () => {
    const f = fakeDeps();
    const r = await read(await handleChangePassword(post({ currentSecret: CURRENT, newSecret: NEXT, pad: 'x'.repeat(1100) }), f.deps));
    expect(r.status).toBe(400);
    expect(f.calls).toEqual([]);
  });

  it('needs a signed-in caller whose session may act', async () => {
    expect((await read(await handleChangePassword(post(good, null), fakeDeps().deps))).status).toBe(401);
    expect((await read(await handleChangePassword(post(good, 'stranger'), fakeDeps().deps))).json).toEqual({ error: 'not_signed_in' });
    const noSession = fakeDeps({ getCaller: async () => ({ userId: AUTH_USER, sessionId: null }) });
    expect((await read(await handleChangePassword(post(good), noSession.deps))).json).toEqual({ error: 'not_signed_in' });
    const ended = fakeDeps({ callerPersonId: async () => null });
    expect((await read(await handleChangePassword(post(good), ended.deps))).json).toEqual({ error: 'not_signed_in' });
    expect(ended.calls).not.toContain('begin');
  });

  it('asks for the two-step code first', async () => {
    const f = fakeDeps({ twoStepOk: async () => false });
    expect(await read(await handleChangePassword(post(good), f.deps))).toEqual({ status: 403, json: { error: 'two_step_needed' } });
    expect(f.calls).not.toContain('begin');
  });

  it('refuses when begin finds nobody (temporary password, no sign-in) or another person', async () => {
    expect((await read(await handleChangePassword(post(good), fakeDeps({ begin: async () => null }).deps))).json)
      .toEqual({ error: 'not_allowed' });
    const other = fakeDeps({ begin: async () => ({ ...row, personId: '11111111-1111-4222-8333-444455556666' }) });
    expect((await read(await handleChangePassword(post(good), other.deps))).json).toEqual({ error: 'not_allowed' });
    expect(other.calls).not.toContain('checkCurrent');
  });

  it('gives the pause time while paused, without asking Auth', async () => {
    const f = fakeDeps({ begin: async () => ({ ...row, allowed: false, email: null, pausedUntil: '2026-12-16T20:45:00+00:00' }) });
    expect(await read(await handleChangePassword(post(good), f.deps)))
      .toEqual({ status: 429, json: { error: 'paused', pausedUntil: '2026-12-16T20:45:00.000Z' } });
    expect(f.calls).not.toContain('checkCurrent');
  });

  it('says the current secret is wrong, or that this wrong try started the pause', async () => {
    const wrong = fakeDeps();
    expect(await read(await handleChangePassword(post({ currentSecret: 'nope', newSecret: NEXT }), wrong.deps)))
      .toEqual({ status: 401, json: { error: 'wrong_current' } });
    expect(wrong.calls).not.toContain('updateAsCaller');
    expect(wrong.calls).not.toContain('succeeded');
    const fifth = fakeDeps({ begin: async () => ({ ...row, pausedUntil: '2026-12-16T20:45:00Z' }) });
    expect((await read(await handleChangePassword(post({ currentSecret: 'nope', newSecret: NEXT }), fifth.deps))).json)
      .toEqual({ error: 'paused', pausedUntil: '2026-12-16T20:45:00.000Z' });
    const limited = fakeDeps({ checkCurrent: async () => ({ ok: false, status: 429 }) });
    expect((await read(await handleChangePassword(post(good), limited.deps))).json).toEqual({ error: 'too_many_tries' });
  });

  it('STEW-181: refuses a new password that breaks the rule, before checking the current one', async () => {
    const weak = fakeDeps();
    expect((await read(await handleChangePassword(post({ currentSecret: CURRENT, newSecret: 'nodigitsatall' }), weak.deps))).json)
      .toEqual({ error: 'weak_password' });
    expect(weak.calls).not.toContain('checkCurrent');
  });

  it('needs a 6-digit PIN for a child (B-1)', async () => {
    const kid = { ...row, signInType: 'username_pin' as const };
    const bad = fakeDeps({ begin: async () => kid });
    expect((await read(await handleChangePassword(post({ currentSecret: '111111', newSecret: '12345a' }), bad.deps))).json)
      .toEqual({ error: 'invalid_input' });
    expect(bad.calls).not.toContain('checkCurrent');
    const ok = fakeDeps({
      begin: async () => kid,
      checkCurrent: async () => check,
    });
    expect((await read(await handleChangePassword(post({ currentSecret: '111111', newSecret: '204917' }), ok.deps))).status).toBe(200);
  });

  it('passes on Auth refusals of the new secret', async () => {
    const cases: Array<[{ status?: number; code?: string }, number, string]> = [
      [{ status: 422, code: 'weak_password' }, 400, 'weak_password'],
      [{ status: 422, code: 'same_password' }, 400, 'same_password'],
      [{ status: 400, code: 'reauthentication_needed' }, 403, 'sign_in_again'],
      [{ status: 401, code: 'insufficient_aal' }, 403, 'two_step_needed'],
      [{ status: 403, code: 'session_not_found' }, 401, 'not_signed_in'],
      [{ status: 429 }, 429, 'too_many_tries'],
      [{ status: 500 }, 503, 'unavailable'],
    ];
    for (const [outcome, status, error] of cases) {
      const f = fakeDeps({ updateAsCaller: async () => ({ ok: false, ...outcome }) });
      expect(await read(await handleChangePassword(post(good), f.deps))).toEqual({ status, json: { error } });
      expect(f.calls).not.toContain('finish');
    }
  });

  it('says so when the other sessions could not be ended, and logs no secret', async () => {
    const f = fakeDeps({ finish: async () => { throw new Error('down'); } });
    expect(await read(await handleChangePassword(post(good), f.deps))).toEqual({ status: 500, json: { error: 'not_finished' } });
    expect(f.logs.join(' ')).not.toMatch(new RegExp(`${CURRENT}|${NEXT}|${EMAIL}`));
  });

  it('carries on when the check session cannot be ended (finish ends it)', async () => {
    const f = fakeDeps({ endSession: async () => { throw new Error('down'); } });
    expect((await read(await handleChangePassword(post(good), f.deps))).status).toBe(200);
  });

  it('answers 503 when Supabase is not set up or cannot be reached', async () => {
    expect((await read(await handleChangePassword(post(good), null))).json).toEqual({ error: 'not_configured' });
    const down = fakeDeps({ begin: async () => { throw new Error('down'); } });
    expect((await read(await handleChangePassword(post(good), down.deps))).json).toEqual({ error: 'unavailable' });
  });
});

describe('sessionIdOf', () => {
  const token = (claims: unknown) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
  it('reads the session id from the token', () => {
    expect(sessionIdOf(token({ sub: AUTH_USER, session_id: SESSION }))).toBe(SESSION);
  });
  it('gives null for anything else', () => {
    expect(sessionIdOf(token({ sub: AUTH_USER }))).toBeNull();
    expect(sessionIdOf(token({ session_id: 'not-a-uuid' }))).toBeNull();
    expect(sessionIdOf('no-dots')).toBeNull();
    expect(sessionIdOf('a.%%%.b')).toBeNull();
  });
});

describe('the real deps (D-3)', () => {
  const source = readFileSync(new URL('./change-password.ts', import.meta.url), 'utf8');
  it('ends the check session with local scope, never global', () => {
    expect(source).toContain("signOut(accessToken, 'local')");
    expect(source).not.toContain("'global'");
  });
  it('changes the password as the caller, never through the admin API', () => {
    expect(source).toContain('/auth/v1/user');
    expect(source).not.toContain('updateUserById');
  });
  it('sends the new password to Auth only, as the caller', async () => {
    const sent: Array<{ url: string; init: RequestInit }> = [];
    const deps = supabaseChangePasswordDeps(
      { url: 'http://127.0.0.1:54321', publishableKey: 'pk', secretKey: 'sk' },
      (async (url: string, init: RequestInit) => {
        sent.push({ url, init });
        return new Response(JSON.stringify({ code: 422, error_code: 'weak_password', msg: 'weak' }), { status: 422 });
      }) as unknown as typeof fetch,
    );
    expect(await deps.updateAsCaller('caller', NEXT)).toEqual({ ok: false, status: 422, code: 'weak_password' });
    expect(sent[0]!.url).toBe('http://127.0.0.1:54321/auth/v1/user');
    expect(sent[0]!.init.method).toBe('PUT');
    expect((sent[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer caller');
    expect((sent[0]!.init.headers as Record<string, string>).apikey).toBe('pk');
  });
});
