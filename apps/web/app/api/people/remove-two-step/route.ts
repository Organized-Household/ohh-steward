import { handleRemoveTwoStep, supabaseRemoveTwoStepDeps } from '../../../../lib/two-step';
import { serverSupabase } from '../../../../lib/server-env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// A parent removes another person's two-step sign-in (S3.6). Other methods get 405 from Next.js.
export async function POST(request: Request): Promise<Response> {
  const settings = serverSupabase();
  return handleRemoveTwoStep(request, settings ? supabaseRemoveTwoStepDeps(settings) : null);
}
