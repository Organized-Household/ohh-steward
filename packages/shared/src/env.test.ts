import { describe, expect, it } from 'vitest';
import {
  EnvError,
  SUPABASE_DEV_REF,
  assertPublicKey,
  environmentLabel,
  resolveConfig,
  showEnvironmentLabel,
  supabaseRefFromUrl,
} from './env';

const DEV_URL = `https://${SUPABASE_DEV_REF}.supabase.co`;
const OTHER_REF = 'aaaaaaaaaaaaaaaaaaaa';
const OTHER_URL = `https://${OTHER_REF}.supabase.co`;

// Invented test tokens, built at run time so no token-shaped literal sits in the repo.
function b64url(value: object | string): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return Buffer.from(text).toString('base64url');
}
function fakeJwt(payload: object): string {
  return `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(payload)}.${b64url('not-a-signature')}`;
}

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    if (error instanceof EnvError) return error.code;
    throw error;
  }
  return undefined;
}

describe('supabaseRefFromUrl', () => {
  it('reads the dev project reference', () => {
    expect(supabaseRefFromUrl(DEV_URL)).toBe('poqvothxwmjbtitqtbgh');
    expect(supabaseRefFromUrl(`${DEV_URL}/`)).toBe('poqvothxwmjbtitqtbgh');
  });

  it.each([
    ['http scheme', `http://${SUPABASE_DEV_REF}.supabase.co`],
    ['another host', `https://${SUPABASE_DEV_REF}.supabase.co.evil.example`],
    ['another domain', `https://${SUPABASE_DEV_REF}.example.com`],
    ['a path', `${DEV_URL}/rest/v1`],
    ['a query', `${DEV_URL}/?x=1`],
    ['a port', `https://${SUPABASE_DEV_REF}.supabase.co:8443`],
    ['credentials', `https://user:pass@${SUPABASE_DEV_REF}.supabase.co`],
    ['an uppercase ref', 'https://POQVOTHXWMJBTITQTBGH.supabase.co'],
    ['a 19-character ref', 'https://poqvothxwmjbtitqtbg.supabase.co'],
    ['surrounding spaces', ` ${DEV_URL}`],
    ['an empty value', ''],
    ['not a URL', 'poqvothxwmjbtitqtbgh'],
  ])('refuses %s', (_label, url) => {
    expect(codeOf(() => supabaseRefFromUrl(url))).toBe('invalid_supabase_url');
  });
});

describe('assertPublicKey', () => {
  it('refuses an empty key', () => {
    expect(codeOf(() => assertPublicKey(''))).toBe('missing_key');
  });

  it('refuses a secret key and never echoes it', () => {
    const secret = 'sb_secret_invented_test_value';
    let message = '';
    try {
      assertPublicKey(secret);
    } catch (error) {
      expect(error).toBeInstanceOf(EnvError);
      expect((error as EnvError).code).toBe('secret_key');
      message = String((error as Error).message) + String((error as Error).stack);
    }
    expect(message).not.toContain(secret);
  });

  it('refuses a JWT whose role is not anon and never echoes it', () => {
    const token = fakeJwt({ role: 'service_role', iss: 'supabase' });
    let message = '';
    try {
      assertPublicKey(token);
    } catch (error) {
      expect((error as EnvError).code).toBe('secret_key');
      message = String((error as Error).message) + String((error as Error).stack);
    }
    expect(message).not.toContain(token);
  });

  it('refuses a JWT with no role or an unreadable payload', () => {
    expect(codeOf(() => assertPublicKey(fakeJwt({ iss: 'supabase' })))).toBe('secret_key');
    expect(codeOf(() => assertPublicKey(`${b64url({ alg: 'HS256' })}.%%%.${b64url('x')}`))).toBe('secret_key');
  });

  it('accepts an anon JWT and a publishable key', () => {
    expect(() => assertPublicKey(fakeJwt({ role: 'anon', iss: 'supabase' }))).not.toThrow();
    expect(() => assertPublicKey('sb_publishable_invented')).not.toThrow();
  });

  it('refuses a key with surrounding spaces', () => {
    expect(codeOf(() => assertPublicKey(' sb_publishable_invented'))).toBe('invalid_key');
  });
});

describe('resolveConfig', () => {
  const key = 'sb_publishable_invented';

  it('accepts the dev project for preview and development', () => {
    for (const appEnv of ['preview', 'development'] as const) {
      expect(resolveConfig({ appEnv, supabaseUrl: DEV_URL, publishableKey: key })).toEqual({
        appEnv,
        supabaseRef: SUPABASE_DEV_REF,
        supabaseUrl: DEV_URL,
        publishableKey: key,
      });
    }
  });

  it('refuses any other project for preview and development', () => {
    for (const appEnv of ['preview', 'development'] as const) {
      expect(codeOf(() => resolveConfig({ appEnv, supabaseUrl: OTHER_URL, publishableKey: key }))).toBe(
        'wrong_project',
      );
    }
  });

  it('refuses the dev project for production', () => {
    expect(
      codeOf(() => resolveConfig({ appEnv: 'production', supabaseUrl: DEV_URL, publishableKey: key })),
    ).toBe('wrong_project');
  });

  it('accepts another project for production', () => {
    expect(resolveConfig({ appEnv: 'production', supabaseUrl: OTHER_URL, publishableKey: key }).supabaseRef).toBe(
      OTHER_REF,
    );
  });

  it('checks the URL and the key before the project', () => {
    expect(
      codeOf(() => resolveConfig({ appEnv: 'preview', supabaseUrl: undefined, publishableKey: key })),
    ).toBe('invalid_supabase_url');
    expect(
      codeOf(() => resolveConfig({ appEnv: 'preview', supabaseUrl: DEV_URL, publishableKey: undefined })),
    ).toBe('missing_key');
    expect(
      codeOf(() =>
        resolveConfig({ appEnv: 'production', supabaseUrl: DEV_URL, publishableKey: 'sb_secret_invented' }),
      ),
    ).toBe('secret_key');
  });
});

describe('environment label', () => {
  it('shows for development and preview only', () => {
    expect(showEnvironmentLabel('development')).toBe(true);
    expect(showEnvironmentLabel('preview')).toBe(true);
    expect(showEnvironmentLabel('production')).toBe(false);
  });

  it('names the environment and the database', () => {
    expect(environmentLabel('development')).toBe('Development · dev database');
    expect(environmentLabel('preview')).toBe('Preview · dev database');
    expect(environmentLabel('production')).toBeNull();
  });
});
