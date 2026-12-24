import { describe, expect, it } from 'vitest';
import { BAN_DURATION, changeOutcome, handlePeopleManage, type ChangeOutcome, type PeopleManageDeps } from './people-manage';

const PERSON = '0f8a2c4e-1111-4222-8333-444455556666';
const PERSON_AUTH = '7a1b2c3d-0000-4000-8000-000000000001';

function post(body: unknown, token: string | null = 'parent-token'): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token !== null) headers.authorization = `Bearer ${token}`;
  return new Request('https://example.invalid/api/people/manage', {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function fakeDeps(over: Partial<PeopleManageDeps> = {}, outcome: ChangeOutcome = { ok: true, authUserId: PERSON_AUTH }) {
  const calls: string[] = [];
  const logs: string[] = [];
  const deps: PeopleManageDeps = {
    getUserId: async (token) => {
      calls.push(`getUser:${token}`);
      return token === 'parent-token' ? 'parent-auth' : null;
    },
    change: async (token, action, personId) => {
      calls.push(`change:${token}:${action}:${personId}`);
      return outcome;
    },
    block: async (id) => {
      calls.push(`block:${id}`);
      return true;
    },
    unblock: async (id) => {
      calls.push(`unblock:${id}`);
      return true;
    },
    // STEW-190: no other app uses the sign-in unless a test says so (not recorded in calls).
    signInInUse: async () => false,
    signInUsedByOtherApp: async () => false,
    deleteSignIn: async (id) => {
      calls.push(`deleteSignIn:${id}`);
      return true;
    },
    log: (line) => {
      logs.push(line);
    },
    ...over,
  };
  return { calls, logs, deps };
}

async function read(response: Response) {
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : null, text, cache: response.headers.get('cache-control') };
}

describe('people manage route (DIP-S5.5 D-2)', () => {
  it('removes: the database step with the parent\'s token first, then the sign-in block', async () => {
    const { calls, deps } = fakeDeps();
    const result = await read(await handlePeopleManage(post({ action: 'remove', personId: PERSON }), deps));
    expect(result.status).toBe(204);
    expect(result.text).toBe('');
    expect(result.cache).toBe('no-store');
    expect(calls).toEqual(['getUser:parent-token', `change:parent-token:remove:${PERSON}`, `block:${PERSON_AUTH}`]);
  });

  it('restores: database first, then the block is lifted', async () => {
    const { calls, deps } = fakeDeps();
    expect((await handlePeopleManage(post({ action: 'restore', personId: PERSON }), deps)).status).toBe(204);
    expect(calls.slice(1)).toEqual([`change:parent-token:restore:${PERSON}`, `unblock:${PERSON_AUTH}`]);
  });

  it('deletes: database first, then the sign-in is deleted', async () => {
    const { calls, deps } = fakeDeps();
    expect((await handlePeopleManage(post({ action: 'delete', personId: PERSON }), deps)).status).toBe(204);
    expect(calls.slice(1)).toEqual([`change:parent-token:delete:${PERSON}`, `deleteSignIn:${PERSON_AUTH}`]);
  });

  it('skips the sign-in step for a person with no sign-in', async () => {
    const { calls, deps } = fakeDeps({}, { ok: true, authUserId: null });
    expect((await handlePeopleManage(post({ action: 'remove', personId: PERSON }), deps)).status).toBe(204);
    expect(calls).toHaveLength(2);
  });

  it('answers auth_retry when the block fails after the database step, and logs it without secrets', async () => {
    for (const failure of [async () => false, async () => Promise.reject(new Error('down'))]) {
      const { logs, deps } = fakeDeps({ block: failure, unblock: failure });
      for (const action of ['remove', 'restore']) {
        const result = await read(await handlePeopleManage(post({ action, personId: PERSON }), deps));
        expect(result).toMatchObject({ status: 503, json: { error: 'auth_retry' } });
      }
      expect(logs).toHaveLength(2);
      expect(logs.join(' ')).not.toContain('parent-token');
    }
  });

  it('a retry after auth_retry repeats the database step (a no-op there) and then the sign-in step', async () => {
    let blockTries = 0;
    const { calls, deps } = fakeDeps({
      block: async (id) => {
        blockTries += 1;
        calls.push(`block:${id}`);
        return blockTries > 1;
      },
    });
    expect((await read(await handlePeopleManage(post({ action: 'remove', personId: PERSON }), deps))).json).toEqual({ error: 'auth_retry' });
    expect((await handlePeopleManage(post({ action: 'remove', personId: PERSON }), deps)).status).toBe(204);
    expect(calls.filter((c) => c.startsWith('block:'))).toEqual([`block:${PERSON_AUTH}`, `block:${PERSON_AUTH}`]);
  });

  it('answers sign_in_not_deleted when the delete of the sign-in fails, and logs it', async () => {
    const { logs, deps } = fakeDeps({ deleteSignIn: async () => false });
    const result = await read(await handlePeopleManage(post({ action: 'delete', personId: PERSON }), deps));
    expect(result).toMatchObject({ status: 500, json: { error: 'sign_in_not_deleted' } });
    expect(logs).toEqual([`people-manage: person ${PERSON} deleted, but Auth user ${PERSON_AUTH} was not deleted (it stays blocked)`]);
  });

  it('passes on the database\'s refusals and takes no sign-in step', async () => {
    const refused = fakeDeps({}, { ok: false, error: 'not_allowed' });
    expect(await read(await handlePeopleManage(post({ action: 'remove', personId: PERSON }), refused.deps))).toMatchObject({
      status: 403,
      json: { error: 'not_allowed' },
    });
    const full = fakeDeps({}, { ok: false, error: 'limit_reached', hint: 'All 7 places are used' });
    expect(await read(await handlePeopleManage(post({ action: 'restore', personId: PERSON }), full.deps))).toMatchObject({
      status: 409,
      json: { error: 'limit_reached', hint: 'All 7 places are used' },
    });
    expect([...refused.calls, ...full.calls].some((c) => /^(block|unblock|deleteSignIn):/.test(c))).toBe(false);
  });

  it('refuses bad input, a missing or unknown token, and a missing set-up before any database call', async () => {
    const { calls, deps } = fakeDeps();
    for (const body of [{ action: 'hand_off', personId: PERSON }, { action: 'remove', personId: 'x' }, 'not json', [PERSON]]) {
      expect((await read(await handlePeopleManage(post(body), deps))).json).toEqual({ error: 'invalid_input' });
    }
    expect((await read(await handlePeopleManage(post({ action: 'remove', personId: PERSON }, null), deps))).status).toBe(401);
    expect((await read(await handlePeopleManage(post({ action: 'remove', personId: PERSON }, 'other'), deps))).json).toEqual({ error: 'not_signed_in' });
    expect((await read(await handlePeopleManage(post({ action: 'remove', personId: PERSON }), null))).json).toEqual({ error: 'not_configured' });
    expect(calls.some((c) => c.startsWith('change:'))).toBe(false);
  });

  it('answers unavailable when Auth or the database can\'t be reached', async () => {
    const down = fakeDeps({ change: async () => Promise.reject(new Error('down')) });
    expect((await read(await handlePeopleManage(post({ action: 'remove', personId: PERSON }), down.deps))).json).toEqual({ error: 'unavailable' });
    const authDown = fakeDeps({ getUserId: async () => Promise.reject(new Error('down')) });
    expect((await read(await handlePeopleManage(post({ action: 'remove', personId: PERSON }), authDown.deps))).json).toEqual({ error: 'unavailable' });
  });
});

describe('the database answer (changeOutcome)', () => {
  it('reads a sign-in id, or none', () => {
    expect(changeOutcome(PERSON_AUTH, null)).toEqual({ ok: true, authUserId: PERSON_AUTH });
    expect(changeOutcome(null, null)).toEqual({ ok: true, authUserId: null });
  });
  it('maps not_allowed and limit_reached, and throws on anything else', () => {
    expect(changeOutcome(null, { code: '42501', message: 'not_allowed' })).toEqual({ ok: false, error: 'not_allowed' });
    expect(changeOutcome(null, { code: 'P0001', message: 'limit_reached', hint: 'This plan is for one person' })).toEqual({
      ok: false,
      error: 'limit_reached',
      hint: 'This plan is for one person',
    });
    expect(() => changeOutcome(null, { code: 'P0001', message: 'budget_change_not_allowed' })).toThrow();
    expect(() => changeOutcome('not-a-uuid', null)).toThrow();
    expect(() => changeOutcome(42, null)).toThrow();
  });
  it('blocks for 100 years', () => {
    expect(BAN_DURATION).toBe('876000h');
  });
});

describe('STEW-190: deleting a member keeps a login another OHh app still uses', () => {
  it('lifts Steward\'s own ban instead of deleting when Keeper uses the login', async () => {
    const { calls, logs, deps } = fakeDeps();
    deps.signInInUse = async (id) => {
      calls.push(`inUse:${id}`);
      return true;
    };
    expect((await handlePeopleManage(post({ action: 'delete', personId: PERSON }), deps)).status).toBe(204);
    expect(calls).toContain(`inUse:${PERSON_AUTH}`);
    expect(calls).toContain(`unblock:${PERSON_AUTH}`);
    expect(calls).not.toContain(`deleteSignIn:${PERSON_AUTH}`);
    expect(logs).toEqual([`people-manage: Auth user ${PERSON_AUTH} kept: still used by another app`]);
  });

  it('deletes the login when nothing else uses it', async () => {
    const { calls, deps } = fakeDeps();
    deps.signInInUse = async (id) => {
      calls.push(`inUse:${id}`);
      return false;
    };
    expect((await handlePeopleManage(post({ action: 'delete', personId: PERSON }), deps)).status).toBe(204);
    expect(calls).toContain(`deleteSignIn:${PERSON_AUTH}`);
    expect(calls).not.toContain(`unblock:${PERSON_AUTH}`);
  });

  it('deletes nothing and reports when the check fails', async () => {
    const { calls, deps } = fakeDeps();
    deps.signInInUse = async () => {
      throw new Error('down');
    };
    expect((await handlePeopleManage(post({ action: 'delete', personId: PERSON }), deps)).status).toBe(500);
    expect(calls).not.toContain(`deleteSignIn:${PERSON_AUTH}`);
  });

  it('remove and restore never ask', async () => {
    const { deps } = fakeDeps();
    let asked = false;
    deps.signInInUse = async () => {
      asked = true;
      return true;
    };
    await handlePeopleManage(post({ action: 'remove', personId: PERSON }), deps);
    await handlePeopleManage(post({ action: 'restore', personId: PERSON }), deps);
    expect(asked).toBe(false);
  });
});

describe('STEW-192: removing a member never bans a login another OHh app uses', () => {
  it('skips the ban and logs when Keeper uses the login', async () => {
    const { calls, logs, deps } = fakeDeps();
    deps.signInUsedByOtherApp = async () => true;
    expect((await handlePeopleManage(post({ action: 'remove', personId: PERSON }), deps)).status).toBe(204);
    expect(calls).not.toContain(`block:${PERSON_AUTH}`);
    expect(logs).toEqual([`people-manage: Auth user ${PERSON_AUTH} not blocked: still used by another app`]);
  });

  it('bans as before when nothing else uses it', async () => {
    const { calls, deps } = fakeDeps();
    expect((await handlePeopleManage(post({ action: 'remove', personId: PERSON }), deps)).status).toBe(204);
    expect(calls).toContain(`block:${PERSON_AUTH}`);
  });

  it('does not ban when the check fails', async () => {
    const { calls, deps } = fakeDeps();
    deps.signInUsedByOtherApp = async () => {
      throw new Error('down');
    };
    expect((await handlePeopleManage(post({ action: 'remove', personId: PERSON }), deps)).status).toBe(204);
    expect(calls).not.toContain(`block:${PERSON_AUTH}`);
  });

  it('restore still unblocks', async () => {
    const { calls, deps } = fakeDeps();
    expect((await handlePeopleManage(post({ action: 'restore', personId: PERSON }), deps)).status).toBe(204);
    expect(calls).toContain(`unblock:${PERSON_AUTH}`);
  });
});
