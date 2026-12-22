import { after } from 'next/server';
import { startCheckout, originOf } from '../../../lib/checkout';
import { checkoutSetup } from '../../../lib/checkout-stripe';
import { paymentsOffLine } from '../../../lib/payments';
import { handleRegister, supabaseRegisterDeps, type StartPayment } from '../../../lib/register';
import { answerCode, checkoutFailureKind, registerTraceLine } from '../../../lib/register-trace';
import { serverSupabase } from '../../../lib/server-env';
import { sendExistingAccountMail, supabaseExistingAccountMailDeps } from '../../../lib/existing-account-mail';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Sign-up from the website (S4.2). Other methods get 405 from Next.js.
// STEW-87: when payments are on, a new household goes on to Stripe Checkout.
export async function POST(request: Request): Promise<Response> {
  const settings = serverSupabase();
  const payments = checkoutSetup();
  // A preview with the free test off means someone is testing payments: say why they're off, by setting name only.
  const offLine = payments ? null : paymentsOffLine(settings !== null);
  if (offLine) console.warn(offLine);
  let checkoutStep = 'not called';
  const checkout: StartPayment | null = payments
    ? async (authUserId, email) => {
        try {
          const householdId = await payments.deps.householdOfUser(authUserId);
          if (!householdId) {
            checkoutStep = 'no_household';
            return { ok: false };
          }
          const outcome = await startCheckout(payments.deps, payments.settings, {
            householdId,
            email,
            origin: originOf(request),
          });
          checkoutStep = outcome.ok ? 'started' : outcome.reason;
          return outcome.ok ? { ok: true, url: outcome.url, sessionId: outcome.sessionId } : { ok: false };
        } catch (error) {
          checkoutStep = checkoutFailureKind(error);
          throw error;
        }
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
  const response = await handleRegister(request, settings ? supabaseRegisterDeps(settings) : null, {
    checkout,
    onExistingAccount,
  });
  // One line per sign-up on a preview: which branch answered and how it went (fixed codes only).
  const traceLine = registerTraceLine(process.env, {
    paymentsOn: payments !== null,
    httpStatus: response.status,
    answer: await answerCode(response),
    checkout: checkoutStep,
  });
  if (traceLine) console.info(traceLine);
  return response;
}
