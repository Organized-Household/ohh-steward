import { handleChangePassword, supabaseChangePasswordDeps } from '../../../../lib/change-password';
import { serverSupabase } from '../../../../lib/server-env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// A signed-in person changes their own password or PIN (STEW-164, DIP-STEW-164 D-1). Other methods get 405 from Next.js.
export async function POST(request: Request): Promise<Response> {
  const settings = serverSupabase();
  return handleChangePassword(request, settings ? supabaseChangePasswordDeps(settings) : null);
}
