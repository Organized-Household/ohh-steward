import type { Metadata } from 'next';
import { STORE_LINKS } from '@ohh/shared';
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
  return <RegisterContent startPlan={initialPlan(params.plan)} storeLinks={STORE_LINKS} />;
}
