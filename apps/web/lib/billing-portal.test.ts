import { describe, expect, it, vi } from 'vitest';
import { handleBillingPortal, type CustomerAnswer, type PortalDeps } from './billing-portal';

// STEW-89 (DIP-STEW-89 D-6). Stripe and the database are mocked; made-up ids only.
const PORTAL = 'https://billing.stripe.com/p/session/test_YWNjdF8xMjM0';

function deps(answer: CustomerAnswer | Error, portal: string | Error = PORTAL): PortalDeps & { portalUrl: ReturnType<typeof vi.fn> } {
  return {
    customerFor: async () => {
      if (answer instanceof Error) throw answer;
      return answer;
    },
    portalUrl: vi.fn(async () => {
      if (portal instanceof Error) throw portal;
      return portal;
    }),
  };
}

const post = (headers: Record<string, string> = { authorization: 'Bearer token.abc.def' }) =>
  new Request('https://steward.example/api/billing/portal', { method: 'POST', headers, body: '{}' });

describe('handleBillingPortal', () => {
  it('answers 404 while payments are off', async () => {
    expect((await handleBillingPortal(post(), null)).status).toBe(404);
  });

  it('needs a sign-in', async () => {
    expect((await handleBillingPortal(post({}), deps({ kind: 'none' }))).status).toBe(401);
    expect((await handleBillingPortal(post(), deps({ kind: 'not_signed_in' }))).status).toBe(401);
  });

  it('refuses anyone but the account owner and opens nothing (AC2)', async () => {
    const d = deps({ kind: 'not_owner' });
    const res = await handleBillingPortal(post(), d);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'not_owner' });
    expect(d.portalUrl).not.toHaveBeenCalled();
  });

  it('says there is nothing to manage when payment never finished (B-2 a)', async () => {
    const res = await handleBillingPortal(post(), deps({ kind: 'none' }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'no_subscription' });
  });

  it('gives the owner Stripe\'s page, coming back to /account (AC1)', async () => {
    const d = deps({ kind: 'customer', id: 'cus_TestCustomer1' });
    const res = await handleBillingPortal(post(), d);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: PORTAL });
    expect(d.portalUrl).toHaveBeenCalledWith('cus_TestCustomer1', 'https://steward.example/account');
  });

  it('never sends the customer id to the browser', async () => {
    const res = await handleBillingPortal(post(), deps({ kind: 'customer', id: 'cus_TestCustomer1' }));
    expect(JSON.stringify(await res.json())).not.toContain('cus_');
  });

  it('answers 503 when the database or Stripe fails, or Stripe gives another address', async () => {
    expect((await handleBillingPortal(post(), deps(new Error('db')))).status).toBe(503);
    expect((await handleBillingPortal(post(), deps({ kind: 'customer', id: 'cus_TestCustomer1' }, new Error('stripe')))).status).toBe(503);
    expect((await handleBillingPortal(post(), deps({ kind: 'customer', id: 'cus_TestCustomer1' }, 'https://evil.example/x'))).status).toBe(503);
  });
});
