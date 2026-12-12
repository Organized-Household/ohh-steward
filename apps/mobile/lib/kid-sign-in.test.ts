import { describe, expect, it } from 'vitest';
import { HOUSEHOLD_CODE_KEY, readHouseholdCode, rememberHouseholdCode, signInWithUsername, type FetchLike } from './kid-sign-in';
import type { AuthStorage } from './secure-storage';

const URL = 'https://ohh-steward-git-dev-joseph-punzalans-projects.vercel.app/api/auth/kid-sign-in';

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  };
  return { calls, fetchFn };
}

const input = { householdCode: ' k7m 2qp', username: ' Sam ', pin: '042917' };

describe('signInWithUsername (TC-3.2-1, TC-3.2-4)', () => {
  it('posts the normalized fields once and returns the tokens', async () => {
    const { calls, fetchFn } = fakeFetch(200, { accessToken: 'at', refreshToken: 'rt', expiresAt: 1765560000 });
    expect(await signInWithUsername(fetchFn, URL, input)).toEqual({
      kind: 'signed_in',
      accessToken: 'at',
      refreshToken: 'rt',
      expiresAt: 1765560000,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(URL);
    expect(calls[0]!.init.method).toBe('POST');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ householdCode: 'K7M2QP', username: 'sam', pin: '042917' });
  });

  it('checks the fields before calling and calls nothing when they are wrong', async () => {
    const { calls, fetchFn } = fakeFetch(200, {});
    expect(await signInWithUsername(fetchFn, URL, { ...input, householdCode: 'K7M2Q' })).toEqual({ kind: 'invalid_code' });
    expect(await signInWithUsername(fetchFn, URL, { ...input, username: 's' })).toEqual({ kind: 'invalid_username' });
    expect(await signInWithUsername(fetchFn, URL, { ...input, pin: '12345' })).toEqual({ kind: 'invalid_pin' });
    expect(await signInWithUsername(fetchFn, URL, { ...input, pin: '12345a' })).toEqual({ kind: 'invalid_pin' });
    expect(calls).toHaveLength(0);
  });

  it('maps each answer of the route', async () => {
    const cases: [number, unknown, unknown][] = [
      [401, { error: 'wrong_credentials' }, { kind: 'wrong_credentials' }],
      [400, { error: 'invalid_input' }, { kind: 'invalid_input' }],
      [429, { error: 'paused', pausedUntil: '2026-12-12T18:45:00.000Z' }, { kind: 'paused', pausedUntil: '2026-12-12T18:45:00.000Z' }],
      [429, { error: 'too_many_tries' }, { kind: 'too_many_tries' }],
      [503, { error: 'not_configured' }, { kind: 'not_configured' }],
      [503, { error: 'unavailable' }, { kind: 'failed' }],
      [500, undefined, { kind: 'failed' }],
      [200, { accessToken: 'at' }, { kind: 'failed' }],
    ];
    for (const [status, body, expected] of cases) {
      expect(await signInWithUsername(fakeFetch(status, body).fetchFn, URL, input)).toEqual(expected);
    }
  });

  it('returns failed when there is no network', async () => {
    const fetchFn: FetchLike = async () => {
      throw new TypeError('Network request failed');
    };
    expect(await signInWithUsername(fetchFn, URL, input)).toEqual({ kind: 'failed' });
  });
});

describe('remembered household code (D-8)', () => {
  function memoryStorage(): AuthStorage & { items: Map<string, string> } {
    const items = new Map<string, string>();
    return {
      items,
      getItem: async (key) => items.get(key) ?? null,
      setItem: async (key, value) => void items.set(key, value),
      removeItem: async (key) => void items.delete(key),
    };
  }

  it('stores only the normalized household code under its key', async () => {
    const storage = memoryStorage();
    await rememberHouseholdCode(storage, ' k7m 2qp');
    expect(HOUSEHOLD_CODE_KEY).toBe('ohh.householdCode');
    expect([...storage.items.entries()]).toEqual([['ohh.householdCode', 'K7M2QP']]);
    expect(await readHouseholdCode(storage)).toBe('K7M2QP');
  });

  it('stores nothing for an invalid code and reads nothing that is not a code', async () => {
    const storage = memoryStorage();
    await rememberHouseholdCode(storage, 'nope');
    expect(storage.items.size).toBe(0);
    storage.items.set('ohh.householdCode', 'garbage!');
    expect(await readHouseholdCode(storage)).toBeNull();
  });

  it('reads nothing when the store fails', async () => {
    const storage = memoryStorage();
    storage.getItem = async () => {
      throw new Error('locked');
    };
    expect(await readHouseholdCode(storage)).toBeNull();
  });
});
