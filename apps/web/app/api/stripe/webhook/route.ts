import { handleStripeWebhook } from '../../../../lib/stripe-webhook';
import { webhookSetup } from '../../../../lib/stripe-webhook-stripe';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// STEW-88 (S4.4): Stripe's webhook. 404 while payments are off; 400 when the signature is wrong.
export async function POST(request: Request): Promise<Response> {
  return handleStripeWebhook(request, webhookSetup());
}
