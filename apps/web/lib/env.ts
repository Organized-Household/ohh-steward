import { resolveConfig, type AppEnv, type EnvConfig } from '@ohh/shared';

// Vercel sets VERCEL_ENV; anything else (local builds) counts as development.
export function webAppEnv(): AppEnv {
  const vercelEnv = process.env.VERCEL_ENV;
  if (vercelEnv === 'production') return 'production';
  if (vercelEnv === 'preview') return 'preview';
  return 'development';
}

export function webConfig(): EnvConfig {
  return resolveConfig({
    appEnv: webAppEnv(),
    // Each name is written out in full so Next.js can inline it.
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    publishableKey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  });
}
