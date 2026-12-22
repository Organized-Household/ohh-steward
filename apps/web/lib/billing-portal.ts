// STEW-89 (S4.5, DIP-STEW-89 D-3): POST /api/billing/portal opens Stripe's page where the account
// owner updates payment or cancels. The database decides who is the owner (my_billing_customer()
// with the caller's own token, which also refuses a sign-in that still owes its two-step code).
// The Stripe customer id never goes to the browser; only the portal address does.

export type CustomerAnswer =
  | { kind: 'customer'; id: string }
  | { kind: 'none' }
  | { kind: 'not_owner' }
  | { kind: 'not_signed_in' };

export interface PortalDeps {
  /** The caller's household's Stripe customer, from the database with the caller's token. Throws when it can't be reached. */
  customerFor(accessToken: string): Promise<CustomerAnswer>;
  /** A Stripe portal session's address. Throws on a Stripe failure. */
  portalUrl(customerId: string, returnUrl: string): Promise<string>;
}

export const ACCOUNT_PATH = '/account';

const BEARER = /^Bearer ([A-Za-z0-9._~+/-]{1,4096}=*)$/;
const CUSTOMER_ID = /^cus_[A-Za-z0-9]{6,255}$/;
const PORTAL_URL = /^https:\/\/billing\.stripe\.com\//;

const json = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

/** The site's own origin from the request (Vercel sets the host; never from the body). */
function originOf(request: Request): string {
  return new URL(request.url).origin;
}

export async function handleBillingPortal(request: Request, deps: PortalDeps | null): Promise<Response> {
  if (!deps) return json(404, { error: 'not_found' });
  const token = BEARER.exec(request.headers.get('authorization') ?? '')?.[1];
  if (token === undefined) return json(401, { error: 'not_signed_in' });

  let answer: CustomerAnswer;
  try {
    answer = await deps.customerFor(token);
  } catch {
    return json(503, { error: 'unavailable' });
  }
  if (answer.kind === 'not_signed_in') return json(401, { error: 'not_signed_in' });
  if (answer.kind === 'not_owner') return json(403, { error: 'not_owner' });
  if (answer.kind === 'none' || !CUSTOMER_ID.test(answer.id)) return json(409, { error: 'no_subscription' });

  try {
    const url = await deps.portalUrl(answer.id, `${originOf(request)}${ACCOUNT_PATH}`);
    if (!PORTAL_URL.test(url)) return json(503, { error: 'unavailable' });
    return json(200, { url });
  } catch {
    return json(503, { error: 'unavailable' });
  }
}
