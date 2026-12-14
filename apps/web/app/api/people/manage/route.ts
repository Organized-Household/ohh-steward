import { handlePeopleManage, supabasePeopleManageDeps } from '../../../../lib/people-manage';
import { serverSupabase } from '../../../../lib/server-env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// A parent removes, restores or deletes a person for good (S5.5). Other methods get 405 from Next.js.
export async function POST(request: Request): Promise<Response> {
  const settings = serverSupabase();
  return handlePeopleManage(request, settings ? supabasePeopleManageDeps(settings) : null);
}
