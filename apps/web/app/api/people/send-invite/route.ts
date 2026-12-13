import { webAppEnv } from '../../../../lib/env';
import { handleSendInvite, resendSender, supabaseInviteDeps } from '../../../../lib/invites';
import { serverSupabase } from '../../../../lib/server-env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// A parent sends an invite email with a new link (S5.1). Other methods get 405 from Next.js.
export async function POST(request: Request): Promise<Response> {
  const settings = serverSupabase();
  return handleSendInvite(request, settings ? supabaseInviteDeps(settings) : null, resendSender(), webAppEnv());
}
