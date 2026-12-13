import { handleAddChild, supabaseAddChildDeps } from '../../../../lib/add-child';
import { serverSupabase } from '../../../../lib/server-env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// A parent adds a child (S5.2). Other methods get 405 from Next.js.
export async function POST(request: Request): Promise<Response> {
  const settings = serverSupabase();
  return handleAddChild(request, settings ? supabaseAddChildDeps(settings) : null);
}
