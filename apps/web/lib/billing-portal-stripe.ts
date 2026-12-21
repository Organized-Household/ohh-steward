import { createClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import type { CustomerAnswer, PortalDeps } from './billing-portal';
import { paymentSettings, stripeClient } from './payments';
import { serverSupabase, type ServerSupabaseSettings } from './server-env';

// STEW-89: the real portal deps. The owner check runs in the database with the caller's own token;
// Stripe is called with the sk_test_ key.

const NO_SESSION = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

export function stripePortalDeps(supabase: ServerSupabaseSettings, stripe: Stripe): PortalDeps {
  return {
    async customerFor(accessToken): Promise<CustomerAnswer> {
      const asCaller = createClient(supabase.url, supabase.publishableKey, {
        ...NO_SESSION,
        global: { headers: { Authorization: `Bearer ${accessToken}` } },
      });
      const { data, error } = await asCaller.rpc('my_billing_customer');
      if (error) {
        if (error.message === 'not_owner') return { kind: 'not_owner' };
        if (error.message === 'not_allowed' || error.code === 'PGRST301' || error.code === 'PGRST303') {
          return { kind: 'not_signed_in' };
        }
        throw new Error('my_billing_customer failed');
      }
      return typeof data === 'string' ? { kind: 'customer', id: data } : { kind: 'none' };
    },
    async portalUrl(customerId, returnUrl) {
      const session = await stripe.billingPortal.sessions.create({ customer: customerId, return_url: returnUrl });
      return session.url;
    },
  };
}

/** The deps when payments are on (free test off and Stripe test settings present); null otherwise. */
export function portalSetup(): PortalDeps | null {
  const settings = paymentSettings();
  const supabase = serverSupabase();
  if (!settings || !supabase) return null;
  return stripePortalDeps(supabase, stripeClient(settings));
}
