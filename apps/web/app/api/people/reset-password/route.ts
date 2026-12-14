import { handleResetMemberPassword, supabaseMemberLoginDeps } from '../../../../lib/member-logins';
import { serverSupabase } from '../../../../lib/server-env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The owner gives an adult a new temporary password (S3.7, DIP-S3.7 D-4). Other methods get 405 from Next.js.
export async function POST(request: Request): Promise<Response> {
  const settings = serverSupabase();
  return handleResetMemberPassword(request, settings ? supabaseMemberLoginDeps(settings) : null);
}
