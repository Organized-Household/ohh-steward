import { describe, expect, it } from 'vitest';
import { deleteOutcome, handleAccountDelete, type AccountDeleteDeps, type DeleteOutcome } from './account-delete';

const ME = '7a1b2c3d-0000-4000-8000-000000000001';
const OTHER = '7a1b2c3d-0000-4000-8000-000000000002';
const PARENT = '0f8a2c4e-1111-4222-8333-444455556666';

function post(body: unknown, token: string | null = 'my-token'): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token !== null) headers.authorization = `Bearer ${token}`;
  return new Request('https://example.invalid/api/account/delete', {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function fakeDeps(over: Partial<AccountDeleteDeps> = {}, outcome: DeleteOutcome = { ok: true, authUserId: ME }) {
  const calls: string[] = [];
  const logs: string[] = [];
  const deps: AccountDeleteDeps = {
    getUserId: async (token) => {
      calls.push(`getUser:${token}`);
      return token === 'my-token' ? ME : null;
    },
    deleteMine: async (token, handOffTo) => {
      calls.push(`deleteMine:${token}:${handOffTo ?? '-'}`);
      return outcome;
    },
    signInHasPerson: async (id) => {
      calls.push(`hasPerson:${id}`);
      return false;
    },
    // STEW-190: no other app uses the sign-in unless a test says so (not recorded in calls).
    signInInUse: async () => false,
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

describe('account delete route (DIP-S3.4 D-3)', () => {
  it('deletes: the database step with the caller\'s token first, then the caller\'s own sign-in', async () => {
    const { calls, deps } = fakeDeps();
    const result = await read(await handleAccountDelete(post({}), deps));
    expect(result.status).toBe(204);
    expect(result.text).toBe('');
    expect(result.cache).toBe('no-store');
    expect(calls).toEqual(['getUser:my-token', 'deleteMine:my-token:-', `deleteSignIn:${ME}`]);
  });

  it('passes the new owner for a hand-off', async () => {
    const { calls, deps } = fakeDeps();
    const result = await read(await handleAccountDelete(post({ handOffTo: PARENT.toUpperCase() }), deps));
    expect(result.status).toBe(204);
    expect(calls[1]).toBe(`deleteMine:my-token:${PARENT}`);
  });

  it('answers hand_off_required for an owner who named nobody, and deletes no sign-in', async () => {
    const { calls, deps } = fakeDeps({}, { ok: false, error: 'hand_off_required' });
    const result = await read(await handleAccountDelete(post({}), deps));
    expect(result).toMatchObject({ status: 409, json: { error: 'hand_off_required' } });
    expect(calls).toEqual(['getUser:my-token', 'deleteMine:my-token:-']);
  });

  it('refuses a body that names whose account to delete, before any call', async () => {
    const { calls, deps } = fakeDeps();
    for (const body of [{ personId: PARENT }, { authUserId: OTHER }, { handOffTo: PARENT, personId: PARENT }, '[]', 'not json']) {
      expect((await read(await handleAccountDelete(post(body), deps))).json).toEqual({ error: 'invalid_input' });
    }
    expect(calls).toEqual([]);
  });

  it('answers sign_in_not_deleted when the sign-in delete fails after the database step, and logs no secret', async () => {
    const { logs, deps } = fakeDeps({ deleteSignIn: async () => false });
    const result = await read(await handleAccountDelete(post({}), deps));
    expect(result).toMatchObject({ status: 500, json: { error: 'sign_in_not_deleted' } });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain(ME);
    expect(logs[0]).not.toContain('my-token');
  });

  it('treats a throwing sign-in delete the same way', async () => {
    const { deps } = fakeDeps({
      deleteSignIn: async () => {
        throw new Error('down');
      },
    });
    expect((await read(await handleAccountDelete(post({}), deps))).json).toEqual({ error: 'sign_in_not_deleted' });
  });

  it('never deletes a sign-in the database did not answer for the token', async () => {
    const { calls, deps } = fakeDeps({}, { ok: true, authUserId: OTHER });
    const result = await read(await handleAccountDelete(post({}), deps));
    expect(result).toMatchObject({ status: 500, json: { error: 'sign_in_not_deleted' } });
    expect(calls.some((call) => call.startsWith('deleteSignIn'))).toBe(false);
  });

  describe('the retry after sign_in_not_deleted (B-2 a)', () => {
    it('deletes the caller\'s leftover sign-in when no person row uses it', async () => {
      const { calls, deps } = fakeDeps({}, { ok: false, error: 'not_allowed' });
      const result = await read(await handleAccountDelete(post({}), deps));
      expect(result.status).toBe(204);
      expect(calls).toEqual(['getUser:my-token', 'deleteMine:my-token:-', `hasPerson:${ME}`, `deleteSignIn:${ME}`]);
    });

    it('works with the same hand-off body the first try sent', async () => {
      const { deps } = fakeDeps({}, { ok: false, error: 'not_allowed' });
      expect((await handleAccountDelete(post({ handOffTo: PARENT }), deps)).status).toBe(204);
    });

    it('refuses a removed person (a person row still uses the sign-in) and deletes nothing', async () => {
      const { calls, deps } = fakeDeps({ signInHasPerson: async () => true }, { ok: false, error: 'not_allowed' });
      const result = await read(await handleAccountDelete(post({}), deps));
      expect(result).toMatchObject({ status: 403, json: { error: 'not_allowed' } });
      expect(calls.some((call) => call.startsWith('deleteSignIn'))).toBe(false);
    });

    it('can only ever reach the sign-in in the verified token, whatever the body says', async () => {
      const { calls, deps } = fakeDeps({}, { ok: false, error: 'not_allowed' });
      await handleAccountDelete(post({ handOffTo: OTHER }), deps);
      expect(calls.filter((call) => call.startsWith('deleteSignIn') || call.startsWith('hasPerson'))).toEqual([
        `hasPerson:${ME}`,
        `deleteSignIn:${ME}`,
      ]);
    });

    it('answers unavailable when the check can\'t be made, and sign_in_not_deleted when the delete fails', async () => {
      const broken = fakeDeps(
        {
          signInHasPerson: async () => {
            throw new Error('down');
          },
        },
        { ok: false, error: 'not_allowed' },
      );
      expect((await read(await handleAccountDelete(post({}), broken.deps))).json).toEqual({ error: 'unavailable' });
      const failing = fakeDeps({ deleteSignIn: async () => false }, { ok: false, error: 'not_allowed' });
      expect((await read(await handleAccountDelete(post({}), failing.deps))).json).toEqual({ error: 'sign_in_not_deleted' });
    });
  });

  it('refuses a missing or unknown token and a missing set-up before any database call', async () => {
    const none = fakeDeps();
    expect((await read(await handleAccountDelete(post({}, null), none.deps))).status).toBe(401);
    expect((await read(await handleAccountDelete(post({}, 'someone-else'), none.deps))).status).toBe(401);
    expect(none.calls.some((call) => call.startsWith('deleteMine'))).toBe(false);
    expect((await read(await handleAccountDelete(post({}), null))).json).toEqual({ error: 'not_configured' });
  });

  it('answers unavailable when Auth or the database can\'t be reached', async () => {
    const auth = fakeDeps({
      getUserId: async () => {
        throw new Error('down');
      },
    });
    expect((await read(await handleAccountDelete(post({}), auth.deps))).json).toEqual({ error: 'unavailable' });
    const db = fakeDeps({
      deleteMine: async () => {
        throw new Error('down');
      },
    });
    const result = await read(await handleAccountDelete(post({}), db.deps));
    expect(result).toMatchObject({ status: 503, json: { error: 'unavailable' } });
    expect(db.calls.some((call) => call.startsWith('deleteSignIn'))).toBe(false);
  });
});

describe('the database answer (deleteOutcome)', () => {
  it('reads the caller\'s sign-in id, lower-cased, or none', () => {
    expect(deleteOutcome(ME.toUpperCase(), null)).toEqual({ ok: true, authUserId: ME });
    expect(deleteOutcome(null, null)).toEqual({ ok: true, authUserId: null });
  });

  it('maps not_allowed and hand_off_required, and throws on anything else', () => {
    expect(deleteOutcome(null, { code: '42501', message: 'not_allowed' })).toEqual({ ok: false, error: 'not_allowed' });
    expect(deleteOutcome(null, { code: 'P0001', message: 'hand_off_required' })).toEqual({ ok: false, error: 'hand_off_required' });
    expect(() => deleteOutcome(null, { code: 'P0001', message: 'something else' })).toThrow();
    expect(() => deleteOutcome(null, { code: '23503', message: 'fk' })).toThrow();
    expect(() => deleteOutcome('not-a-uuid', null)).toThrow();
    expect(() => deleteOutcome(42, null)).toThrow();
  });
});

describe('STEW-190: a login another OHh app still uses is kept', () => {
  const inUse = (answer: boolean | Error, calls: string[]) => async (id: string) => {
    calls.push(`inUse:${id}`);
    if (answer instanceof Error) throw answer;
    return answer;
  };

  it('deletes the Steward account but keeps the login when Keeper uses it', async () => {
    const { calls, logs, deps } = fakeDeps();
    deps.signInInUse = inUse(true, calls);
    const res = await handleAccountDelete(post({}), deps);
    expect(res.status).toBe(204);
    expect(calls).toEqual(['getUser:my-token', 'deleteMine:my-token:-', `inUse:${ME}`]);
    expect(logs).toEqual([`account-delete: Auth user ${ME} kept: still used by another app`]);
  });

  it('deletes the login when nothing else uses it', async () => {
    const { calls, deps } = fakeDeps();
    deps.signInInUse = inUse(false, calls);
    const res = await handleAccountDelete(post({}), deps);
    expect(res.status).toBe(204);
    expect(calls).toEqual(['getUser:my-token', 'deleteMine:my-token:-', `inUse:${ME}`, `deleteSignIn:${ME}`]);
  });

  it('keeps the login and asks for a retry when the check fails', async () => {
    const { calls, deps } = fakeDeps();
    deps.signInInUse = inUse(new Error('down'), calls);
    const res = await handleAccountDelete(post({}), deps);
    expect(res.status).toBe(500);
    expect(calls).not.toContain(`deleteSignIn:${ME}`);
  });

  it('a retry with no Steward person keeps a login Keeper uses', async () => {
    const { calls, deps } = fakeDeps({}, { ok: false, error: 'not_allowed' });
    deps.signInInUse = inUse(true, calls);
    const res = await handleAccountDelete(post({}), deps);
    expect(res.status).toBe(204);
    expect(calls).not.toContain(`deleteSignIn:${ME}`);
  });
});
