import { AuthApiError, AuthRetryableFetchError, AuthSessionMissingError } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHECK_TIMEOUT_MS, checkConnection, classifyCheck, type CheckAuth } from './connection';
import type { RpcClient } from './idle-settings';
import { loadMe } from './me';

// DIP-STEW-139 D-3: one round-trip to the auth server says offline, refused or reached.
describe('classifyCheck', () => {
  it('counts no answer as offline', () => {
    expect(classifyCheck({ timedOut: true })).toBe('offline');
    expect(classifyCheck({ error: new AuthRetryableFetchError('Failed to fetch', 0) })).toBe('offline');
    expect(classifyCheck({ error: new TypeError('Network request failed') })).toBe('offline');
  });

  it('counts a missing or refused session as refused', () => {
    expect(classifyCheck({ error: new AuthSessionMissingError() })).toBe('refused');
    expect(classifyCheck({ error: new AuthApiError('bad jwt', 401, 'bad_jwt') })).toBe('refused');
    expect(classifyCheck({ error: new AuthApiError('user not found', 403, 'user_not_found') })).toBe('refused');
  });

  it('counts any other answer as reached', () => {
    expect(classifyCheck({ error: null })).toBe('reached');
    expect(classifyCheck({ error: new AuthApiError('server error', 500, 'unexpected_failure') })).toBe('reached');
    expect(classifyCheck({ error: new Error('something else') })).toBe('reached');
  });
});

describe('checkConnection', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const auth = (answer: () => Promise<{ error: unknown }>): CheckAuth => ({ getUser: answer });

  it('reads the answer of one getUser call', async () => {
    const getUser = vi.fn(async () => ({ error: null }));
    expect(await checkConnection({ getUser })).toBe('reached');
    expect(getUser).toHaveBeenCalledTimes(1);
    expect(await checkConnection(auth(async () => ({ error: new AuthSessionMissingError() })))).toBe('refused');
    expect(await checkConnection(auth(async () => ({ error: new AuthRetryableFetchError('Failed to fetch', 0) })))).toBe('offline');
  });

  it('counts a thrown fetch error as offline', async () => {
    expect(
      await checkConnection(
        auth(async () => {
          throw new TypeError('Network request failed');
        }),
      ),
    ).toBe('offline');
  });

  it('gives up after 8 seconds and counts that as offline', async () => {
    vi.useFakeTimers();
    const result = checkConnection(auth(() => new Promise(() => undefined)));
    await vi.advanceTimersByTimeAsync(CHECK_TIMEOUT_MS - 1);
    let settled = false;
    void result.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toBe('offline');
    expect(CHECK_TIMEOUT_MS).toBe(8000);
  });

  it('never signs anyone out by itself (build note 2)', async () => {
    const signOut = vi.fn();
    const client = { getUser: async () => ({ error: new AuthSessionMissingError() }), signOut };
    expect(await checkConnection(client)).toBe('refused');
    expect(signOut).not.toHaveBeenCalled();
  });
});

// D-6: once the phone is back online, one more run of the page's own loader is enough.
describe('getting going again', () => {
  it('turns an error into the page once the same reload runs again', async () => {
    let online = false;
    const rpc: RpcClient = {
      rpc: async () => {
        if (!online) throw new TypeError('Network request failed');
        return { data: [{ display_name: 'Avery', role: 'parent', is_owner: true }], error: null };
      },
    };
    const reload = () => loadMe(rpc);
    expect(await reload()).toEqual({ status: 'error' });
    online = true;
    expect(await reload()).toEqual({ status: 'ok', me: { displayName: 'Avery', role: 'parent', isOwner: true } });
  });
});
