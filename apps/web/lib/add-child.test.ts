import type { AddChildInput } from '@ohh/shared';
import { describe, expect, it } from 'vitest';
import { addChildRpcArgs, asRefusal, handleAddChild, hiddenChildEmail, type AddChildDeps, type DatabaseRefusal } from './add-child';

const PARENT = '5e6f7a8b-0000-4000-8000-000000000002';
const CHILD = '0f8a2c4e-1111-4222-8333-444455556666';
const LOGIN = '7a1b2c3d-0000-4000-8000-000000000001';
const PIN = '553100';
const RANDOM = '11111111-2222-4333-8444-555555555555';

function post(body: unknown, token: string | null = 'parent-token'): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token !== null) headers.authorization = `Bearer ${token}`;
  return new Request('https://example.invalid/api/people/add-child', {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const pinChild = { displayName: 'Zoe', birthYear: 2016, birthMonth: 3, signInType: 'username_pin', username: 'Zoe', pin: PIN };
const noAppChild = { displayName: 'Leo', birthYear: 2018, birthMonth: 1, signInType: 'none' };

function fakeDeps(over: Partial<AddChildDeps> = {}) {
  const calls = {
    getUser: [] as string[],
    prepare: [] as [string, AddChildInput][],
    createLogin: [] as [string, string][],
    create: [] as [string, AddChildInput, string | null][],
    deleteLogin: [] as string[],
    log: [] as string[],
  };
  const deps: AddChildDeps = {
    getUserId: async (token) => {
      calls.getUser.push(token);
      return token === 'parent-token' ? 'parent-auth' : null;
    },
    prepare: async (token, input) => {
      calls.prepare.push([token, input]);
      return { ok: true, actorPersonId: PARENT };
    },
    createLogin: async (email, pin) => {
      calls.createLogin.push([email, pin]);
      return { ok: true, userId: LOGIN };
    },
    create: async (actor, input, authUserId) => {
      calls.create.push([actor, input, authUserId]);
      return { ok: true, personId: CHILD };
    },
    deleteLogin: async (userId) => {
      calls.deleteLogin.push(userId);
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

const refuse = (error: DatabaseRefusal['error'], hint?: string): DatabaseRefusal => ({ ok: false, error, hint });

describe('add-child route (DIP-S5.2 B-2)', () => {
  it('adds a username and PIN child: prepare, then the hidden sign-in, then the person', async () => {
    const { calls, deps } = fakeDeps();
    const result = await read(await handleAddChild(post(pinChild), deps, () => RANDOM));
    expect(result.status).toBe(201);
    expect(result.json).toEqual({ personId: CHILD });
    expect(result.cache).toBe('no-store');
    expect(calls.getUser).toEqual(['parent-token']);
    expect(calls.prepare).toEqual([['parent-token', { displayName: 'Zoe', birthYear: 2016, birthMonth: 3, signInType: 'username_pin', username: 'zoe', pin: PIN }]]);
    expect(calls.createLogin).toEqual([[`${RANDOM}@kids.ohh-steward.invalid`, PIN]]);
    expect(calls.create).toEqual([[PARENT, calls.prepare[0]![1], LOGIN]]);
    expect(calls.deleteLogin).toEqual([]);
  });

  it('never sends back the PIN or the hidden address', async () => {
    const { deps } = fakeDeps();
    const result = await read(await handleAddChild(post(pinChild), deps, () => RANDOM));
    expect(result.text).not.toContain(PIN);
    expect(result.text).not.toContain('kids.ohh-steward.invalid');
  });

  it('adds a child with no app access without making any sign-in (AC3)', async () => {
    const { calls, deps } = fakeDeps();
    const result = await read(await handleAddChild(post(noAppChild), deps));
    expect(result.status).toBe(201);
    expect(calls.createLogin).toEqual([]);
    expect(calls.create).toEqual([[PARENT, { displayName: 'Leo', birthYear: 2018, birthMonth: 1, signInType: 'none', username: null, pin: null }, null]]);
  });

  it('takes the actor only from prepare and ignores person or household ids in the body (R-1)', async () => {
    const { calls, deps } = fakeDeps();
    const other = '99999999-9999-4999-8999-999999999999';
    const result = await read(await handleAddChild(post({ ...noAppChild, personId: other, actorPersonId: other, householdId: other }), deps));
    expect(result.status).toBe(201);
    expect(calls.create[0]![0]).toBe(PARENT);
    expect(JSON.stringify(calls.prepare)).not.toContain(other);
    expect(JSON.stringify(calls.create)).not.toContain(other);
  });

  it('refuses bad input before any call, naming the fields', async () => {
    const { calls, deps } = fakeDeps();
    const result = await read(await handleAddChild(post({ ...pinChild, pin: '12', birthMonth: 13 }), deps));
    expect(result.status).toBe(400);
    expect(result.json).toEqual({ error: 'invalid_input', fields: ['birthMonth', 'pin'] });
    const fullDate = await read(await handleAddChild(post({ ...noAppChild, birthDate: '2018-01-15' }), deps));
    expect(fullDate.json).toEqual({ error: 'invalid_input', fields: ['birthMonth'] });
    expect(calls.getUser).toEqual([]);
    const notJson = await read(await handleAddChild(post('{'), deps));
    expect(notJson.status).toBe(400);
    const tooBig = await read(await handleAddChild(post({ ...noAppChild, filler: 'x'.repeat(2000) }), deps));
    expect(tooBig.status).toBe(400);
  });

  it('answers 503 not_configured without the server settings', async () => {
    expect((await read(await handleAddChild(post(noAppChild), null))).json).toEqual({ error: 'not_configured' });
  });

  it('needs a signed-in caller', async () => {
    const { calls, deps } = fakeDeps();
    expect((await read(await handleAddChild(post(noAppChild, null), deps))).status).toBe(401);
    expect((await read(await handleAddChild(post(noAppChild, 'stranger'), deps))).status).toBe(401);
    expect(calls.prepare).toEqual([]);
  });

  it('passes on what prepare refuses, and makes nothing', async () => {
    const cases: [DatabaseRefusal, number, Record<string, unknown>][] = [
      [refuse('not_allowed'), 403, { error: 'not_allowed' }],
      [refuse('limit_reached', 'All 5 places are used'), 409, { error: 'limit_reached', hint: 'All 5 places are used' }],
      [refuse('username_taken'), 409, { error: 'username_taken' }],
      [refuse('birth_date_out_of_range'), 400, { error: 'birth_date_out_of_range', fields: ['birthMonth'] }],
    ];
    for (const [refusal, status, json] of cases) {
      const { calls, deps } = fakeDeps({ prepare: async () => refusal });
      const result = await read(await handleAddChild(post(pinChild), deps));
      expect([result.status, result.json]).toEqual([status, json]);
      expect(calls.createLogin).toEqual([]);
      expect(calls.create).toEqual([]);
    }
  });

  it('answers 503 when Auth or the database cannot be reached', async () => {
    const down = async () => {
      throw new Error('down');
    };
    expect((await handleAddChild(post(noAppChild), fakeDeps({ getUserId: down }).deps)).status).toBe(503);
    expect((await handleAddChild(post(noAppChild), fakeDeps({ prepare: down }).deps)).status).toBe(503);
  });

  it('answers weak_pin when Auth refuses the PIN, and adds no one', async () => {
    const { calls, deps } = fakeDeps({ createLogin: async () => ({ ok: false, code: 'weak_password' }) });
    const result = await read(await handleAddChild(post(pinChild), deps));
    expect([result.status, result.json]).toEqual([400, { error: 'weak_pin', fields: ['pin'] }]);
    expect(calls.create).toEqual([]);
  });

  it('deletes the sign-in it made when the person is refused (R-2 race)', async () => {
    const { calls, deps } = fakeDeps({ create: async () => refuse('limit_reached', 'All 5 places are used') });
    const result = await read(await handleAddChild(post(pinChild), deps));
    expect([result.status, result.json]).toEqual([409, { error: 'limit_reached', hint: 'All 5 places are used' }]);
    expect(calls.deleteLogin).toEqual([LOGIN]);
  });

  it('deletes the sign-in it made when the database fails, and logs no PIN when the delete fails too', async () => {
    const { calls, deps } = fakeDeps({
      create: async () => {
        throw new Error('down');
      },
      deleteLogin: async (userId) => {
        calls.deleteLogin.push(userId);
        throw new Error('down');
      },
    });
    const result = await read(await handleAddChild(post(pinChild), deps));
    expect(result.status).toBe(503);
    expect(calls.deleteLogin).toEqual([LOGIN]);
    expect(calls.log).toHaveLength(1);
    expect(calls.log[0]).not.toContain(PIN);
  });

  it('deletes nothing when no sign-in was made', async () => {
    const { calls, deps } = fakeDeps({ create: async () => refuse('username_taken') });
    await handleAddChild(post(noAppChild), deps);
    expect(calls.deleteLogin).toEqual([]);
  });
});

describe('asRefusal', () => {
  it('passes on only the known database codes', () => {
    expect(asRefusal({ message: 'limit_reached', hint: 'This plan is for one person' })).toEqual({ ok: false, error: 'limit_reached', hint: 'This plan is for one person' });
    expect(asRefusal({ message: 'name_out_of_range' })).toEqual({ ok: false, error: 'invalid_input', hint: null });
    expect(asRefusal({ message: 'unknown_user' })).toBeNull();
    expect(asRefusal({ message: 'permission denied for function create_child' })).toBeNull();
  });
});

describe('hiddenChildEmail', () => {
  it('is a random address on the hidden domain', () => {
    expect(hiddenChildEmail(() => RANDOM)).toBe(`${RANDOM}@kids.ohh-steward.invalid`);
    expect(hiddenChildEmail()).toMatch(/^[0-9a-f-]{36}@kids\.ohh-steward\.invalid$/);
  });
});

describe('addChildRpcArgs (DIP-S5.7 D-2)', () => {
  it('passes the birth year and month, and no date', () => {
    const args = addChildRpcArgs({ displayName: 'Leo', birthYear: 2018, birthMonth: 1, signInType: 'none', username: null, pin: null });
    expect(args).toEqual({ p_display_name: 'Leo', p_birth_year: 2018, p_birth_month: 1, p_sign_in_type: 'none', p_username: null });
    expect(Object.keys(args)).not.toContain('p_birth_date');
  });
});
