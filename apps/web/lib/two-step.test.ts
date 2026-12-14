import { describe, expect, it } from 'vitest';
import { handleRemoveTwoStep, type RemoveTwoStepDeps } from './two-step';

const MEMBER = '0f8a2c4e-1111-4222-8333-444455556666';
const MEMBER_AUTH = '7a1b2c3d-0000-4000-8000-000000000001';
const PARENT = '5e6f7a8b-0000-4000-8000-000000000002';
const FACTORS = ['f1000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000002'];

function post(body: unknown, token: string | null = 'parent-token'): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token !== null) headers.authorization = `Bearer ${token}`;
  return new Request('https://example.invalid/api/people/remove-two-step', {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const goodBody = { personId: MEMBER };

function fakeDeps(over: Partial<RemoveTwoStepDeps> = {}) {
  const calls = {
    getUser: [] as string[],
    prepare: [] as [string, string][],
    list: [] as string[],
    remove: [] as [string, string][],
    record: [] as [string, string][],
    log: [] as string[],
  };
  const deps: RemoveTwoStepDeps = {
    getUserId: async (token) => {
      calls.getUser.push(token);
      return token === 'parent-token' ? 'parent-auth' : null;
    },
    prepare: async (token, personId) => {
      calls.prepare.push([token, personId]);
      return { actorPersonId: PARENT, memberAuthUserId: MEMBER_AUTH };
    },
    listFactorIds: async (authUserId) => {
      calls.list.push(authUserId);
      return FACTORS;
    },
    deleteFactor: async (authUserId, factorId) => {
      calls.remove.push([authUserId, factorId]);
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

describe('remove two-step sign-in route (DIP-S3.6 D-5)', () => {
  it('checks the parent, asks the database, deletes every authenticator, then records it', async () => {
    const { calls, deps } = fakeDeps();
    const result = await read(await handleRemoveTwoStep(post(goodBody), deps));
    expect(result.status).toBe(204);
    expect(result.text).toBe('');
    expect(result.cache).toBe('no-store');
    expect(calls.getUser).toEqual(['parent-token']);
    expect(calls.prepare).toEqual([['parent-token', MEMBER]]);
    expect(calls.list).toEqual([MEMBER_AUTH]);
    expect(calls.remove).toEqual(FACTORS.map((id) => [MEMBER_AUTH, id]));
    expect(calls.record).toEqual([[PARENT, MEMBER]]);
    expect(calls.log).toEqual([]);
  });

  it('answers 409 nothing_to_remove and records nothing when the member has no authenticator', async () => {
    const { calls, deps } = fakeDeps({
      listFactorIds: async (authUserId) => {
        calls.list.push(authUserId);
        return [];
      },
    });
    const result = await read(await handleRemoveTwoStep(post(goodBody), deps));
    expect(result.status).toBe(409);
    expect(result.json).toEqual({ error: 'nothing_to_remove' });
    expect(result.cache).toBe('no-store');
    expect(calls.list).toEqual([MEMBER_AUTH]);
    expect(calls.remove).toHaveLength(0);
    expect(calls.record).toHaveLength(0);
    expect(calls.log).toEqual([]);
  });

  it('refuses a bad body with 400 and makes no call', async () => {
    for (const body of ['nope', '[]', {}, { personId: 'abc' }, { ...goodBody, padding: 'x'.repeat(1100) }]) {
      const { calls, deps } = fakeDeps();
      const result = await read(await handleRemoveTwoStep(post(body), deps));
      expect(result.status).toBe(400);
      expect(result.json).toEqual({ error: 'invalid_input' });
      expect(calls.getUser).toHaveLength(0);
    }
  });

  it('answers 503 not_configured without a secret key', async () => {
    expect((await read(await handleRemoveTwoStep(post(goodBody), null))).json).toEqual({ error: 'not_configured' });
  });

  it('answers 401 with no token, a malformed header or a token Auth does not accept', async () => {
    for (const request of [
      post(goodBody, null),
      post(goodBody, 'expired-token'),
      new Request('https://example.invalid/api/people/remove-two-step', {
        method: 'POST',
        headers: { authorization: 'Basic abc' },
        body: JSON.stringify(goodBody),
      }),
    ]) {
      const { calls, deps } = fakeDeps();
      const result = await read(await handleRemoveTwoStep(request, deps));
      expect(result.status).toBe(401);
      expect(result.json).toEqual({ error: 'not_signed_in' });
      expect(calls.prepare).toHaveLength(0);
    }
  });

  it('answers 403 when the database refuses, and deletes nothing', async () => {
    const { calls, deps } = fakeDeps({ prepare: async () => null });
    const result = await read(await handleRemoveTwoStep(post(goodBody), deps));
    expect(result.status).toBe(403);
    expect(result.json).toEqual({ error: 'not_allowed' });
    expect(calls.list).toHaveLength(0);
    expect(calls.remove).toHaveLength(0);
    expect(calls.record).toHaveLength(0);
  });

  it('fails closed when a check throws', async () => {
    for (const over of [
      { getUserId: async () => Promise.reject(new Error('down')) },
      { prepare: async () => Promise.reject(new Error('down')) },
    ] as Partial<RemoveTwoStepDeps>[]) {
      const { calls, deps } = fakeDeps(over);
      const result = await read(await handleRemoveTwoStep(post(goodBody), deps));
      expect(result.status).toBe(503);
      expect(result.json).toEqual({ error: 'unavailable' });
      expect(calls.remove).toHaveLength(0);
    }
  });

  it('answers 503 and records nothing when the admin API fails, logging the person id only', async () => {
    const list = fakeDeps({ listFactorIds: async () => Promise.reject(new Error('down')) });
    expect((await read(await handleRemoveTwoStep(post(goodBody), list.deps))).status).toBe(503);
    expect(list.calls.record).toHaveLength(0);
    expect(list.calls.log).toEqual([]);

    let n = 0;
    const second = fakeDeps({
      deleteFactor: async () => {
        n += 1;
        if (n === 2) throw new Error('down');
      },
    });
    expect((await read(await handleRemoveTwoStep(post(goodBody), second.deps))).status).toBe(503);
    expect(second.calls.record).toHaveLength(0);
    expect(second.calls.log).toHaveLength(1);
    expect(second.calls.log[0]).toContain(MEMBER);
    for (const id of FACTORS) expect(second.calls.log[0]).not.toContain(id);
  });

  it('says it did not finish when only the record fails, logging the person id only', async () => {
    const { calls, deps } = fakeDeps({ record: async () => Promise.reject(new Error('db down')) });
    const result = await read(await handleRemoveTwoStep(post(goodBody), deps));
    expect(result.status).toBe(500);
    expect(result.json).toEqual({ error: 'not_finished' });
    expect(calls.log).toHaveLength(1);
    expect(calls.log[0]).toContain(MEMBER);
    expect(calls.log[0]).not.toContain('parent-token');
    expect(calls.log[0]).not.toContain(MEMBER_AUTH);
  });
});
