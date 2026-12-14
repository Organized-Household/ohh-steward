import { handleFirstPassword, supabaseMemberLoginDeps } from '../../../../lib/member-logins';
import { serverSupabase } from '../../../../lib/server-env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// An adult replaces the temporary password with their own (S3.7, DIP-S3.7 D-4). Other methods get 405 from Next.js.
export async function POST(request: Request): Promise<Response> {
  const settings = serverSupabase();
  return handleFirstPassword(request, settings ? supabaseMemberLoginDeps(settings) : null);
}
