import { describe, expect, it } from 'vitest';
import { handleResetPin, type ResetPinDeps } from './reset-pin';

const CHILD = '0f8a2c4e-1111-4222-8333-444455556666';
const CHILD_AUTH = '7a1b2c3d-0000-4000-8000-000000000001';
const PARENT = '5e6f7a8b-0000-4000-8000-000000000002';
const NEW_PIN = '553100';

function post(body: unknown, token: string | null = 'parent-token'): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token !== null) headers.authorization = `Bearer ${token}`;
  return new Request('https://example.invalid/api/auth/reset-pin', {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const goodBody = { personId: CHILD, pin: NEW_PIN };

function fakeDeps(over: Partial<ResetPinDeps> = {}) {
  const calls = { getUser: [] as string[], prepare: [] as [string, string][], setPin: [] as [string, string][], record: [] as [string, string][], log: [] as string[] };
  const deps: ResetPinDeps = {
    getUserId: async (token) => {
      calls.getUser.push(token);
      return token === 'parent-token' ? 'parent-auth' : null;
    },
    prepare: async (token, personId) => {
      calls.prepare.push([token, personId]);
      return { actorPersonId: PARENT, childAuthUserId: CHILD_AUTH };
    },
    setPin: async (authUserId, pin) => {
      calls.setPin.push([authUserId, pin]);
      return { ok: true };
    },
    record: async (actor, personId) => {
      calls.record.push([actor, personId]);
    },
    log: (line) => {
      calls.log.push(line);
    },
    ...over,
  };
  return { calls, deps };
}

async function read(response: Response) {
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : null, text, cache: response.headers.get('cache-control') };
}

describe('reset PIN route (TC-3.2-2)', () => {
  it('checks the parent, asks the database, changes the PIN and records it', async () => {
    const { calls, deps } = fakeDeps();
    const result = await read(await handleResetPin(post(goodBody), deps));
    expect(result.status).toBe(204);
    expect(result.text).toBe('');
    expect(result.cache).toBe('no-store');
    expect(calls.getUser).toEqual(['parent-token']);
    expect(calls.prepare).toEqual([['parent-token', CHILD]]);
    expect(calls.setPin).toEqual([[CHILD_AUTH, NEW_PIN]]);
    expect(calls.record).toEqual([[PARENT, CHILD]]);
    expect(calls.log).toEqual([]);
  });

  it('refuses a bad body with 400 and makes no call', async () => {
    for (const body of ['nope', '[]', { personId: 'abc', pin: NEW_PIN }, { personId: CHILD, pin: '55310' }, { personId: CHILD, pin: 'abcdef' },
      { ...goodBody, padding: 'x'.repeat(1100) }]) {
      const { calls, deps } = fakeDeps();
      const result = await read(await handleResetPin(post(body), deps));
      expect(result.status).toBe(400);
      expect(result.json).toEqual({ error: 'invalid_input' });
      expect(calls.getUser).toHaveLength(0);
    }
  });

  it('answers 503 not_configured without a secret key', async () => {
    expect((await read(await handleResetPin(post(goodBody), null))).json).toEqual({ error: 'not_configured' });
  });

  it('answers 401 with no token, a malformed header or a token Auth does not accept', async () => {
    for (const request of [
      post(goodBody, null),
      post(goodBody, 'expired-token'),
      new Request('https://example.invalid/api/auth/reset-pin', {
        method: 'POST',
        headers: { authorization: 'Basic abc' },
        body: JSON.stringify(goodBody),
      }),
    ]) {
      const { calls, deps } = fakeDeps();
      const result = await read(await handleResetPin(request, deps));
      expect(result.status).toBe(401);
      expect(result.json).toEqual({ error: 'not_signed_in' });
      expect(calls.prepare).toHaveLength(0);
    }
  });

  it('answers 403 when the database refuses, and changes nothing', async () => {
    const { calls, deps } = fakeDeps({ prepare: async () => null });
    const result = await read(await handleResetPin(post(goodBody), deps));
    expect(result.status).toBe(403);
    expect(result.json).toEqual({ error: 'not_allowed' });
    expect(calls.setPin).toHaveLength(0);
    expect(calls.record).toHaveLength(0);
  });

  it('fails closed when a check throws', async () => {
    for (const over of [
      { getUserId: async () => Promise.reject(new Error('down')) },
      { prepare: async () => Promise.reject(new Error('down')) },
    ] as Partial<ResetPinDeps>[]) {
      const { calls, deps } = fakeDeps(over);
      const result = await read(await handleResetPin(post(goodBody), deps));
      expect(result.status).toBe(503);
      expect(result.json).toEqual({ error: 'unavailable' });
      expect(calls.setPin).toHaveLength(0);
    }
  });

  it('answers 400 weak_pin when Auth refuses the PIN, 503 for other Auth failures', async () => {
    const weak = fakeDeps({ setPin: async () => ({ ok: false, status: 422, code: 'weak_password' }) });
    expect((await read(await handleResetPin(post(goodBody), weak.deps))).json).toEqual({ error: 'weak_pin' });
    expect(weak.calls.record).toHaveLength(0);
    const other = fakeDeps({ setPin: async () => ({ ok: false, status: 500 }) });
    expect((await read(await handleResetPin(post(goodBody), other.deps))).status).toBe(503);
    const thrown = fakeDeps({ setPin: async () => Promise.reject(new Error('down')) });
    expect((await read(await handleResetPin(post(goodBody), thrown.deps))).status).toBe(503);
  });

  it('says the history was not saved when only that step fails, logging the person id only', async () => {
    const { calls, deps } = fakeDeps({ record: async () => Promise.reject(new Error('db down')) });
    const result = await read(await handleResetPin(post(goodBody), deps));
    expect(result.status).toBe(500);
    expect(result.json).toEqual({ error: 'history_not_saved' });
    expect(calls.log).toHaveLength(1);
    expect(calls.log[0]).toContain(CHILD);
    expect(calls.log[0]).not.toContain(NEW_PIN);
    expect(calls.log[0]).not.toContain('parent-token');
  });
});
