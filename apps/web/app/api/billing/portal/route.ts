import { handleBillingPortal } from '../../../../lib/billing-portal';
import { portalSetup } from '../../../../lib/billing-portal-stripe';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// STEW-89 (S4.5): the account owner opens Stripe's page to update payment or cancel. 404 while payments are off.
export async function POST(request: Request): Promise<Response> {
  return handleBillingPortal(request, portalSetup());
}
