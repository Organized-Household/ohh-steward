import {
  EnvError,
  environmentLabel,
  resolveConfig,
  showEnvironmentLabel,
  type AppEnv,
  type EnvConfig,
  type EnvErrorCode,
} from '@ohh/shared';

export type MobileConfigResult =
  | { ok: true; label: string | null; config: EnvConfig }
  | { ok: false; label: string | null; error: EnvErrorCode };

// An unknown or missing app env counts as production: no label, and the
// production rules apply, so the dev database is refused.
function toAppEnv(value: string | undefined): AppEnv {
  return value === 'development' || value === 'preview' ? value : 'production';
}

export function mobileConfigFrom(input: {
  appEnv: string | undefined;
  supabaseUrl: string | undefined;
  publishableKey: string | undefined;
}): MobileConfigResult {
  const appEnv = toAppEnv(input.appEnv);
  const label = showEnvironmentLabel(appEnv) ? environmentLabel(appEnv) : null;
  try {
    const config = resolveConfig({ appEnv, supabaseUrl: input.supabaseUrl, publishableKey: input.publishableKey });
    return { ok: true, label, config };
  } catch (error) {
    return { ok: false, label, error: error instanceof EnvError ? error.code : 'invalid_supabase_url' };
  }
}

export function mobileConfig(): MobileConfigResult {
  return mobileConfigFrom({
    // Each name is written out in full so Expo inlines it at build time.
    appEnv: process.env.EXPO_PUBLIC_APP_ENV,
    supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL,
    publishableKey: process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  });
}
