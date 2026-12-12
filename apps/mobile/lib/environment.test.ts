import { describe, expect, it } from 'vitest';
import { mobileConfigFrom } from './environment';

const DEV_URL = 'https://poqvothxwmjbtitqtbgh.supabase.co';
const KEY = 'sb_publishable_invented';

describe('mobile environment', () => {
  it('labels development and preview builds', () => {
    expect(mobileConfigFrom({ appEnv: 'development', supabaseUrl: DEV_URL, publishableKey: KEY })).toMatchObject({
      ok: true,
      label: 'Development · dev database',
    });
    expect(mobileConfigFrom({ appEnv: 'preview', supabaseUrl: DEV_URL, publishableKey: KEY })).toMatchObject({
      ok: true,
      label: 'Preview · dev database',
    });
  });

  it('shows no label on production builds', () => {
    const result = mobileConfigFrom({
      appEnv: 'production',
      supabaseUrl: 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co',
      publishableKey: KEY,
    });
    expect(result).toMatchObject({ ok: true, label: null });
  });

  it('treats an unknown app env as production: no label, and the dev database is refused', () => {
    expect(mobileConfigFrom({ appEnv: undefined, supabaseUrl: DEV_URL, publishableKey: KEY })).toEqual({
      ok: false,
      label: null,
      error: 'wrong_project',
    });
    expect(mobileConfigFrom({ appEnv: 'staging', supabaseUrl: DEV_URL, publishableKey: KEY })).toMatchObject({
      ok: false,
      label: null,
    });
  });

  it('returns the error code for a misconfigured build', () => {
    expect(mobileConfigFrom({ appEnv: 'development', supabaseUrl: undefined, publishableKey: KEY })).toEqual({
      ok: false,
      label: 'Development · dev database',
      error: 'invalid_supabase_url',
    });
    expect(
      mobileConfigFrom({ appEnv: 'development', supabaseUrl: DEV_URL, publishableKey: 'sb_secret_invented' }),
    ).toMatchObject({ ok: false, error: 'secret_key' });
  });
});
