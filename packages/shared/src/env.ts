// Environment checks shared by web and phone (S1.3, ATD DD-10, NFR-3).
// Every rule rejects by default; errors carry a fixed code and never the value.

export const SUPABASE_DEV_REF = 'poqvothxwmjbtitqtbgh';

export type AppEnv = 'development' | 'preview' | 'production';

export type EnvErrorCode = 'invalid_supabase_url' | 'missing_key' | 'invalid_key' | 'secret_key' | 'wrong_project';

export class EnvError extends Error {
  readonly code: EnvErrorCode;

  constructor(code: EnvErrorCode) {
    super(code);
    this.name = 'EnvError';
    this.code = code;
  }
}

export interface EnvConfig {
  appEnv: AppEnv;
  supabaseRef: string;
  supabaseUrl: string;
  publishableKey: string;
}

const REF_PATTERN = /^[a-z0-9]{20}$/;
const HOST_SUFFIX = '.supabase.co';

export function supabaseRefFromUrl(url: string): string {
  if (typeof url !== 'string' || url !== url.trim() || url === '') throw new EnvError('invalid_supabase_url');
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new EnvError('invalid_supabase_url');
  }
  const ref = parsed.hostname.endsWith(HOST_SUFFIX) ? parsed.hostname.slice(0, -HOST_SUFFIX.length) : '';
  const exact = `https://${ref}${HOST_SUFFIX}`;
  if (
    parsed.protocol !== 'https:' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.port !== '' ||
    parsed.search !== '' ||
    parsed.hash !== '' ||
    parsed.pathname !== '/' ||
    !REF_PATTERN.test(ref) ||
    (url !== exact && url !== `${exact}/`)
  ) {
    throw new EnvError('invalid_supabase_url');
  }
  return ref;
}

function jwtRole(key: string): string | undefined {
  const parts = key.split('.');
  if (parts.length !== 3) return undefined;
  try {
    const base64 = (parts[1] ?? '').replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const payload: unknown = JSON.parse(atob(padded));
    if (payload && typeof payload === 'object' && 'role' in payload) {
      const role = (payload as { role: unknown }).role;
      return typeof role === 'string' ? role : '';
    }
    return '';
  } catch {
    return '';
  }
}

export function assertPublicKey(key: string): void {
  if (typeof key !== 'string' || key === '') throw new EnvError('missing_key');
  // A pasted value with spaces is a setup error to fix, not something to trim.
  if (key !== key.trim()) throw new EnvError('invalid_key');
  if (key.startsWith('sb_secret_')) throw new EnvError('secret_key');
  const role = jwtRole(key);
  if (role !== undefined && role !== 'anon') throw new EnvError('secret_key');
}

export function resolveConfig(input: {
  appEnv: AppEnv;
  supabaseUrl: string | undefined;
  publishableKey: string | undefined;
}): EnvConfig {
  const supabaseRef = supabaseRefFromUrl(input.supabaseUrl ?? '');
  assertPublicKey(input.publishableKey ?? '');
  const onDev = supabaseRef === SUPABASE_DEV_REF;
  if (input.appEnv === 'production' ? onDev : !onDev) throw new EnvError('wrong_project');
  return {
    appEnv: input.appEnv,
    supabaseRef,
    supabaseUrl: input.supabaseUrl as string,
    publishableKey: input.publishableKey as string,
  };
}

export function showEnvironmentLabel(appEnv: AppEnv): boolean {
  return appEnv !== 'production';
}

export function environmentLabel(appEnv: AppEnv): string | null {
  if (appEnv === 'development') return 'Development · dev database';
  if (appEnv === 'preview') return 'Preview · dev database';
  return null;
}
