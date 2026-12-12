import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

const DEV_URL = 'https://poqvothxwmjbtitqtbgh.supabase.co';
const KEY = 'sb_publishable_invented';

function fakeJwt(payload: object): string {
  const part = (v: object | string) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
  return `${part({ alg: 'HS256', typ: 'JWT' })}.${part(payload)}.${part('not-a-signature')}`;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

function stub(env: Record<string, string | undefined>) {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
}

describe('GET /api/health', () => {
  it('reports the preview environment, the dev project and the commit', async () => {
    stub({
      VERCEL_ENV: 'preview',
      VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40),
      NEXT_PUBLIC_SUPABASE_URL: DEV_URL,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: KEY,
    });
    const response = GET();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({ environment: 'preview', supabaseRef: 'poqvothxwmjbtitqtbgh', commit: 'a'.repeat(40) });
    expect(text).not.toContain(KEY);
    expect(text).not.toContain(DEV_URL);
  });

  it('says local when there is no commit', async () => {
    stub({ VERCEL_ENV: undefined, VERCEL_GIT_COMMIT_SHA: undefined, NEXT_PUBLIC_SUPABASE_URL: DEV_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: KEY });
    const body = await GET().json();
    expect(body).toEqual({ environment: 'development', supabaseRef: 'poqvothxwmjbtitqtbgh', commit: 'local' });
  });

  it('answers 503 secret_key for a secret key and never returns it', async () => {
    const token = fakeJwt({ role: 'service_role' });
    stub({ VERCEL_ENV: 'preview', NEXT_PUBLIC_SUPABASE_URL: DEV_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: token });
    const response = GET();
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({ environment: 'preview', error: 'secret_key' });
    expect(text).not.toContain(token);
  });

  it('answers 503 invalid_supabase_url when nothing is set', async () => {
    stub({ VERCEL_ENV: 'preview', NEXT_PUBLIC_SUPABASE_URL: undefined, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: undefined });
    const response = GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ environment: 'preview', error: 'invalid_supabase_url' });
  });

  it('answers 503 wrong_project when production points at the dev database', async () => {
    stub({ VERCEL_ENV: 'production', NEXT_PUBLIC_SUPABASE_URL: DEV_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: KEY });
    const response = GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ environment: 'production', error: 'wrong_project' });
  });
});
