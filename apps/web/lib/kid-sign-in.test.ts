import { describe, expect, it } from 'vitest';
import { handleKidSignIn, type AuthSignInOutcome, type BeginRow, type KidSignInDeps } from './kid-sign-in';

const PERSON = '0f8a2c4e-1111-4222-8333-444455556666';
const HIDDEN = `${PERSON}@kids.ohh-steward.invalid`;
const PIN = '042917';

function post(body: unknown, init: RequestInit = {}): Request {
  return new Request('https://example.invalid/api/auth/kid-sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    ...init,
  });
}

const goodBody = { householdCode: 'k7m 2qp', username: 'Sam', pin: PIN };

function fakeDeps(begin: BeginRow | null | Error, signIn: AuthSignInOutcome | Error) {
  const calls = { begin: [] as [string, string][], signIn: [] as [string, string][], succeeded: [] as string[] };
  const deps: KidSignInDeps = {
    begin: async (code, username) => {
      calls.begin.push([code, username]);
      if (begin instanceof Error) throw begin;
      return begin;
    },
    signIn: async (email, pin) => {
      calls.signIn.push([email, pin]);
      if (signIn instanceof Error) throw signIn;
      return signIn;
    },
    succeeded: async (personId) => {
      calls.succeeded.push(personId);
    },
  };
  return { calls, deps };
}

const allowed: BeginRow = { personId: PERSON, email: HIDDEN, allowed: true, pausedUntil: null };
const session: AuthSignInOutcome = { ok: true, accessToken: 'access', refreshToken: 'refresh', expiresAt: 1765560000 };

async function read(response: Response) {
  const text = await response.text();
  return { status: response.status, text, json: text ? JSON.parse(text) : null, cache: response.headers.get('cache-control') };
}

describe('kid sign-in route (TC-3.2-1)', () => {
  it('signs in with the normalized fields and returns the tokens only', async () => {
    const { calls, deps } = fakeDeps(allowed, session);
    const result = await read(await handleKidSignIn(post(goodBody), deps));
    expect(result.status).toBe(200);
    expect(result.json).toEqual({ accessToken: 'access', refreshToken: 'refresh', expiresAt: 1765560000 });
    expect(result.cache).toBe('no-store');
    expect(calls.begin).toEqual([['K7M2QP', 'sam']]);
    expect(calls.signIn).toEqual([[HIDDEN, PIN]]);
    expect(calls.succeeded).toEqual([PERSON]);
    // AC5: no PIN, hidden address or user object in the answer.
    expect(result.text).not.toContain(PIN);
    expect(result.text).not.toContain('kids.ohh-steward.invalid');
    expect(result.text).not.toContain(PERSON);
  });

  it('still answers 200 when clearing the count fails after a good sign-in', async () => {
    const { deps } = fakeDeps(allowed, session);
    deps.succeeded = async () => {
      throw new Error('db down');
    };
    expect((await handleKidSignIn(post(goodBody), deps)).status).toBe(200);
  });
});

describe('input checks (D-6)', () => {
  it('refuses a bad shape with 400 and makes no call', async () => {
    const bodies: unknown[] = [
      'not json',
      '[]',
      'null',
      { householdCode: 'K7M2Q', username: 'sam', pin: PIN },
      { householdCode: 'K7M2QP', username: 's', pin: PIN },
      { householdCode: 'K7M2QP', username: 'sam', pin: '12345' },
      { householdCode: 'K7M2QP', username: 'sam', pin: '1234567' },
      { householdCode: 'K7M2QP', username: 'sam', pin: '12345a' },
      { householdCode: 'K7M2QP', username: 'sam', pin: 42917 },
      { ...goodBody, padding: 'x'.repeat(1100) },
    ];
    for (const body of bodies) {
      const { calls, deps } = fakeDeps(allowed, session);
      const result = await read(await handleKidSignIn(post(body), deps));
      expect(result.status, JSON.stringify(body).slice(0, 40)).toBe(400);
      expect(result.json).toEqual({ error: 'invalid_input' });
      expect(calls.begin).toHaveLength(0);
    }
  });

  it('checks the input before the configuration', async () => {
    expect((await read(await handleKidSignIn(post('nope'), null))).status).toBe(400);
  });

  it('answers 503 not_configured without a secret key, with no call', async () => {
    const result = await read(await handleKidSignIn(post(goodBody), null));
    expect(result.status).toBe(503);
    expect(result.json).toEqual({ error: 'not_configured' });
    expect(result.cache).toBe('no-store');
  });
});

describe('wrong credentials (D-3, TC-3.2-3)', () => {
  it('gives the same 401 for an unknown household or username and for a wrong PIN', async () => {
    const unknown = fakeDeps(null, session);
    const unknownResult = await read(await handleKidSignIn(post(goodBody), unknown.deps));
    expect(unknown.calls.signIn).toHaveLength(0);

    const wrong = fakeDeps(allowed, { ok: false, status: 400, code: 'invalid_credentials' });
    const wrongResult = await read(await handleKidSignIn(post(goodBody), wrong.deps));
    expect(wrong.calls.succeeded).toHaveLength(0);

    expect(unknownResult).toEqual({ status: 401, text: wrongResult.text, json: { error: 'wrong_credentials' }, cache: 'no-store' });
    expect(wrongResult.status).toBe(401);
  });
});

describe('pause (TC-3.2-4)', () => {
  it('answers paused with the time when the fifth try is wrong', async () => {
    const pausedUntil = '2026-12-12T18:45:00.000+00:00';
    const { deps } = fakeDeps({ ...allowed, pausedUntil }, { ok: false, status: 400, code: 'invalid_credentials' });
    const result = await read(await handleKidSignIn(post(goodBody), deps));
    expect(result.status).toBe(429);
    expect(result.json).toEqual({ error: 'paused', pausedUntil: '2026-12-12T18:45:00.000Z' });
  });

  it('signs in when the fifth try is right', async () => {
    const { calls, deps } = fakeDeps({ ...allowed, pausedUntil: '2026-12-12T18:45:00Z' }, session);
    expect((await handleKidSignIn(post(goodBody), deps)).status).toBe(200);
    expect(calls.succeeded).toEqual([PERSON]);
  });

  it('never calls Auth during a pause', async () => {
    const { calls, deps } = fakeDeps(
      { personId: PERSON, email: null, allowed: false, pausedUntil: '2026-12-12T18:45:00Z' },
      session,
    );
    const result = await read(await handleKidSignIn(post(goodBody), deps));
    expect(result.status).toBe(429);
    expect(result.json).toEqual({ error: 'paused', pausedUntil: '2026-12-12T18:45:00.000Z' });
    expect(calls.signIn).toHaveLength(0);
  });
});

describe('failures (D-2)', () => {
  it('maps Auth limits, other Auth errors and thrown calls to fixed codes', async () => {
    const cases: [BeginRow | null | Error, AuthSignInOutcome | Error, number, unknown][] = [
      [allowed, { ok: false, status: 429, code: 'over_request_rate_limit' }, 429, { error: 'too_many_tries' }],
      [allowed, { ok: false, status: 500, code: 'unexpected_failure' }, 503, { error: 'unavailable' }],
      [allowed, new Error('fetch failed: secret details'), 503, { error: 'unavailable' }],
      [new Error('connection refused at db.internal'), session, 503, { error: 'unavailable' }],
      [{ ...allowed, email: null }, session, 503, { error: 'unavailable' }],
    ];
    for (const [begin, signIn, status, json] of cases) {
      const result = await read(await handleKidSignIn(post(goodBody), fakeDeps(begin, signIn).deps));
      expect(result.status).toBe(status);
      expect(result.json).toEqual(json);
      expect(result.text).not.toMatch(/secret|internal|refused/);
    }
  });
});
