import { handleRegister, supabaseRegisterDeps } from '../../../lib/register';
import { serverSupabase } from '../../../lib/server-env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Sign-up from the website (S4.2). Other methods get 405 from Next.js.
export async function POST(request: Request): Promise<Response> {
  const settings = serverSupabase();
  return handleRegister(request, settings ? supabaseRegisterDeps(settings) : null);
}
