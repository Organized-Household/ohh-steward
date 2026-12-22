import { after } from 'next/server';
import { startCheckout, originOf } from '../../../lib/checkout';
import { checkoutSetup } from '../../../lib/checkout-stripe';
import { handleRegister, supabaseRegisterDeps, type StartPayment } from '../../../lib/register';
import { serverSupabase } from '../../../lib/server-env';
import { sendExistingAccountMail, supabaseExistingAccountMailDeps } from '../../../lib/existing-account-mail';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Sign-up from the website (S4.2). Other methods get 405 from Next.js.
// STEW-87: when payments are on, a new household goes on to Stripe Checkout.
export async function POST(request: Request): Promise<Response> {
  const settings = serverSupabase();
  const payments = checkoutSetup();
  const checkout: StartPayment | null = payments
    ? async (authUserId, email) => {
        const householdId = await payments.deps.householdOfUser(authUserId);
        if (!householdId) return { ok: false };
        const outcome = await startCheckout(payments.deps, payments.settings, {
          householdId,
          email,
          origin: originOf(request),
        });
        return outcome.ok ? { ok: true, url: outcome.url, sessionId: outcome.sessionId } : { ok: false };
      }
    : null;
  // STEW-186: the already-registered email goes out after the answer, so the timing gives nothing away.
  const onExistingAccount = settings
    ? (email: string) => {
        const deps = supabaseExistingAccountMailDeps(settings);
        after(async () => {
          await sendExistingAccountMail(email, deps);
        });
      }
    : undefined;
  return handleRegister(request, settings ? supabaseRegisterDeps(settings) : null, { checkout, onExistingAccount });
}
