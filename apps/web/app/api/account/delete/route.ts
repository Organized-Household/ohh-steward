import { handleAccountDelete, supabaseAccountDeleteDeps } from '../../../../lib/account-delete';
import { serverSupabase } from '../../../../lib/server-env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// A person deletes their own account (S3.4). Other methods get 405 from Next.js.
export async function POST(request: Request): Promise<Response> {
  const settings = serverSupabase();
  return handleAccountDelete(request, settings ? supabaseAccountDeleteDeps(settings) : null);
}
