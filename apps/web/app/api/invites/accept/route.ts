import { handleInviteAccept, supabaseInviteDeps } from '../../../../lib/invites';
import { serverSupabase } from '../../../../lib/server-env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// A person accepts an invite (S5.1). Other methods get 405 from Next.js.
export async function POST(request: Request): Promise<Response> {
  const settings = serverSupabase();
  return handleInviteAccept(request, settings ? supabaseInviteDeps(settings) : null);
}
