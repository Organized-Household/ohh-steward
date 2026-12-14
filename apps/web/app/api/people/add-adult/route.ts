import { handleAddAdult, supabaseMemberLoginDeps } from '../../../../lib/member-logins';
import { serverSupabase } from '../../../../lib/server-env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// A parent makes an adult's login with a temporary password (S3.7, DIP-S3.7 D-4). Other methods get 405 from Next.js.
export async function POST(request: Request): Promise<Response> {
  const settings = serverSupabase();
  return handleAddAdult(request, settings ? supabaseMemberLoginDeps(settings) : null);
}
