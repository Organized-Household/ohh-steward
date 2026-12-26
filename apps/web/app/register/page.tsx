import type { Metadata } from 'next';
import { STORE_LINKS } from '@ohh/shared';
import { stripeTestMode } from '../../lib/payments';
import { FREE_TEST } from '../home-content';
import { REGISTER_METADATA, initialPlan } from './plan';
import { RegisterContent } from './register-content';

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

// The tab title follows the plan from the link (DIP-STEW-142 D-2).
export async function generateMetadata({ searchParams }: { searchParams: SearchParams }): Promise<Metadata> {
  const params = await searchParams;
  return REGISTER_METADATA[initialPlan(params.plan)];
}

// The plan from the home page's link (?plan=family|individual) chooses the first card (DIP-S4.2 D-2).
export default async function RegisterPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  // STEW-87 B-3: the "payment wasn't finished" view exists only while the free test is off.
  const paymentCancelled = !FREE_TEST && params.payment === 'cancelled';
  return (
    <RegisterContent
      startPlan={initialPlan(params.plan)}
      storeLinks={STORE_LINKS}
      paymentCancelled={paymentCancelled}
      stripeTest={stripeTestMode()}
      freeTest={FREE_TEST}
    />
  );
}
