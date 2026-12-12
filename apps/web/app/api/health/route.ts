import { EnvError } from '@ohh/shared';
import { webAppEnv, webConfig } from '../../../lib/env';

export const dynamic = 'force-dynamic';

const HEADERS = { 'Cache-Control': 'no-store' };

// Public, no authentication, no user data: environment, Supabase project and commit only.
export function GET(): Response {
  const environment = webAppEnv();
  const commit = process.env.VERCEL_GIT_COMMIT_SHA || 'local';
  try {
    const { supabaseRef } = webConfig();
    return Response.json({ environment, supabaseRef, commit }, { status: 200, headers: HEADERS });
  } catch (error) {
    const code = error instanceof EnvError ? error.code : 'invalid_supabase_url';
    return Response.json({ environment, error: code, commit }, { status: 503, headers: HEADERS });
  }
}
