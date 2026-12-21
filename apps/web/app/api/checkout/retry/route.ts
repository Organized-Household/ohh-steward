import { handleCheckoutRetry } from '../../../../lib/checkout';
import { checkoutSetup } from '../../../../lib/checkout-stripe';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// STEW-87 B-3: "Try again" after leaving Stripe's payment page. 404 while payments are off.
export async function POST(request: Request): Promise<Response> {
  const setup = checkoutSetup();
  return handleCheckoutRetry(request, setup?.deps ?? null, setup?.settings ?? null);
}
