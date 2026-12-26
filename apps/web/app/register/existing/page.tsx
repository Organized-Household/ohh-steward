import type { Metadata } from 'next';
import { STORE_LINKS } from '@ohh/shared';
import { webConfig } from '../../../lib/env';
import { stripeTestMode } from '../../../lib/payments';
import { FREE_TEST } from '../../home-content';
import { initialPlan } from '../plan';
import { RegisterContent } from '../register-content';

export const metadata: Metadata = { title: 'Start Steward with your OHh login · OHh Steward' };
// Read the settings on each request, on the server.
export const dynamic = 'force-dynamic';

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

// STEW-193 (DIP-STEW-193 D-1): someone who already has an OHh login signs in and starts a household.
export default async function RegisterExistingPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  let config: ReturnType<typeof webConfig> | null = null;
  try {
    config = webConfig();
  } catch {
    config = null;
  }
  if (!config) {
    return (
      <main>
        <p>This site is not configured.</p>
      </main>
    );
  }
  return (
    <RegisterContent
      startPlan={initialPlan(params.plan)}
      storeLinks={STORE_LINKS}
      existing={{ supabaseUrl: config.supabaseUrl, publishableKey: config.publishableKey }}
      stripeTest={stripeTestMode()}
      freeTest={FREE_TEST}
    />
  );
}
