import { handleKidSignIn, supabaseKidSignInDeps } from '../../../../lib/kid-sign-in';
import { serverSupabase } from '../../../../lib/server-env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Child sign-in with household code, username and PIN (S3.2). Other methods get 405 from Next.js.
export async function POST(request: Request): Promise<Response> {
  const settings = serverSupabase();
  return handleKidSignIn(request, settings ? supabaseKidSignInDeps(settings) : null);
}
