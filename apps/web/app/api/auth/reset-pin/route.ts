import { handleResetPin, supabaseResetPinDeps } from '../../../../lib/reset-pin';
import { serverSupabase } from '../../../../lib/server-env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// A parent resets a child's PIN (S3.2). Other methods get 405 from Next.js.
export async function POST(request: Request): Promise<Response> {
  const settings = serverSupabase();
  return handleResetPin(request, settings ? supabaseResetPinDeps(settings) : null);
}
