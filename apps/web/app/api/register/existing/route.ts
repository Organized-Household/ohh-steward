import { startCheckout, originOf } from '../../../../lib/checkout';
import { checkoutSetup } from '../../../../lib/checkout-stripe';
import { supabaseRegisterDeps, type StartPayment } from '../../../../lib/register';
import { handleRegisterExisting, supabaseRegisterExistingDeps } from '../../../../lib/register-existing';
import { serverSupabase } from '../../../../lib/server-env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// STEW-193: an existing OHh login starts a Steward household after signing in on /register/existing.
export async function POST(request: Request): Promise<Response> {
  const settings = serverSupabase();
  const payments = checkoutSetup();
  const checkout: StartPayment | null = payments
    ? async (authUserId, email) => {
        const householdId = await payments.deps.householdOfUser(authUserId);
        if (!householdId) return { ok: false };
        const outcome = await startCheckout(payments.deps, payments.settings, { householdId, email, origin: originOf(request) });
        return outcome.ok ? { ok: true, url: outcome.url, sessionId: outcome.sessionId } : { ok: false };
      }
    : null;
  const deps = settings ? supabaseRegisterExistingDeps(settings, supabaseRegisterDeps(settings).createHousehold) : null;
  return handleRegisterExisting(request, deps, { checkout });
}
