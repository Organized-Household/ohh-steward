// STEW-88 (S4.4, DIP-STEW-88 D-2): Stripe's webhook sets the household's subscription status.
// The event's own status is never trusted: the subscription is read again from Stripe, so late or
// out-of-order events write what Stripe says now. The database records each event once (AC4).
// Logs carry only ids Stripe can look up (event, subscription) and our outcome: never an email,
// name, card or address.

export const HANDLED_EVENTS = [
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.paid',
  'invoice.payment_failed',
] as const;

export const MAX_BODY_BYTES = 256 * 1024;

const EVENT_ID = /^evt_[A-Za-z0-9]{6,255}$/;
const SUBSCRIPTION_ID = /^sub_[A-Za-z0-9]{6,255}$/;
const CUSTOMER_ID = /^cus_[A-Za-z0-9]{6,255}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The parts of a verified Stripe event this route reads. */
export interface VerifiedEvent {
  id: string;
  type: string;
  livemode: boolean;
  object: Record<string, unknown>;
}

/** The subscription as Stripe says it is now. */
export interface SubscriptionNow {
  id: string;
  status: string;
  customerId: string | null;
  householdId: string | null;
  periodEnd: Date | null;
  /** STEW-202 D-1: the plan and period of the subscription's price now; null for a price we don't sell. */
  price: { plan: 'family' | 'individual'; period: 'monthly' | 'yearly' } | null;
}

export interface ApplyInput {
  eventId: string;
  eventType: string;
  householdId: string | null;
  subscriptionId: string;
  customerId: string | null;
  stripeStatus: string;
  periodEnd: Date | null;
  plan: 'family' | 'individual' | null;
  billingPeriod: 'monthly' | 'yearly' | null;
}

export interface WebhookDeps {
  /** The verified event, or null when the signature doesn't check out. Never throws. */
  verify(body: string, signature: string): VerifiedEvent | null;
  subscription(id: string): Promise<SubscriptionNow>;
  apply(input: ApplyInput): Promise<string>;
  log(line: string): void;
}

const json = (status: number, body: Record<string, unknown>) => Response.json(body, { status });

const idOf = (value: unknown): string | null => {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && typeof (value as { id?: unknown }).id === 'string') {
    return (value as { id: string }).id;
  }
  return null;
};

const asObject = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : null;

export const householdIdFrom = (value: unknown): string | null =>
  typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : null;

/** The subscription an event is about, and (for a finished checkout) the household it names. */
export function subjectOf(event: VerifiedEvent): { subscriptionId: string | null; sessionHousehold: string | null } {
  const object = event.object;
  switch (event.type) {
    case 'checkout.session.completed': {
      if (object.mode !== 'subscription') return { subscriptionId: null, sessionHousehold: null };
      const fromReference = householdIdFrom(object.client_reference_id);
      const fromMetadata = householdIdFrom(asObject(object.metadata)?.household_id);
      return {
        subscriptionId: idOf(object.subscription),
        sessionHousehold: fromReference !== null && fromReference === fromMetadata ? fromReference : null,
      };
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
      return { subscriptionId: idOf(object.id), sessionHousehold: null };
    case 'invoice.paid':
    case 'invoice.payment_failed': {
      const details = asObject(asObject(object.parent)?.subscription_details);
      return { subscriptionId: idOf(details?.subscription), sessionHousehold: null };
    }
    default:
      return { subscriptionId: null, sessionHousehold: null };
  }
}

/** POST /api/stripe/webhook. deps is null while payments are off (free test on or settings missing). */
export async function handleStripeWebhook(request: Request, deps: WebhookDeps | null): Promise<Response> {
  if (!deps) return json(404, { error: 'not_found' });

  const length = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) return json(413, { error: 'too_large' });
  const signature = request.headers.get('stripe-signature');
  if (!signature) return json(400, { error: 'bad_signature' });

  let body: string;
  try {
    body = await request.text();
  } catch {
    return json(400, { error: 'bad_request' });
  }
  if (Buffer.byteLength(body, 'utf8') > MAX_BODY_BYTES) return json(413, { error: 'too_large' });

  // AC3: nothing is read or written unless the signature checks out.
  const event = deps.verify(body, signature);
  if (!event || !EVENT_ID.test(event.id)) return json(400, { error: 'bad_signature' });

  if (event.livemode) {
    deps.log(`[stripe-webhook] ignored live-mode event=${event.id}`);
    return json(200, { received: true, outcome: 'ignored' });
  }
  if (!(HANDLED_EVENTS as readonly string[]).includes(event.type)) {
    return json(200, { received: true, outcome: 'ignored' });
  }

  const { subscriptionId, sessionHousehold } = subjectOf(event);
  if (!subscriptionId || !SUBSCRIPTION_ID.test(subscriptionId)) {
    return json(200, { received: true, outcome: 'ignored' });
  }

  let outcome: string;
  try {
    const now = await deps.subscription(subscriptionId);
    if (now.id !== subscriptionId) throw new Error('subscription_mismatch');
    outcome = await deps.apply({
      eventId: event.id,
      eventType: event.type,
      householdId: now.householdId ?? sessionHousehold,
      subscriptionId,
      customerId: now.customerId && CUSTOMER_ID.test(now.customerId) ? now.customerId : null,
      stripeStatus: now.status,
      periodEnd: now.periodEnd,
      plan: now.price?.plan ?? null,
      billingPeriod: now.price?.period ?? null,
    });
  } catch {
    // Stripe retries a 5xx; the event is only recorded when the update commits.
    deps.log(`[stripe-webhook] failed event=${event.id} type=${event.type}`);
    return json(500, { error: 'try_again' });
  }

  if (outcome === 'second_subscription') {
    deps.log(
      `[stripe-webhook] WARNING second paying subscription for an active household: subscription=${subscriptionId} event=${event.id}. Cancel and refund it in the Stripe Dashboard.`,
    );
  } else {
    deps.log(`[stripe-webhook] event=${event.id} type=${event.type} outcome=${outcome}`);
  }
  return json(200, { received: true, outcome });
}
