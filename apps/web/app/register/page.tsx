import type { Metadata } from 'next';
import { STORE_LINKS } from '@ohh/shared';
import { initialPlan } from './plan';
import { RegisterContent } from './register-content';

export const metadata: Metadata = {
  title: 'Sign up your household · Steward',
  description: 'Create your Steward household. You will be the account owner, and you can add your family in the app.',
};

// The plan from the home page's link (?plan=family|individual) chooses the first card (DIP-S4.2 D-2).
export default async function RegisterPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  return <RegisterContent startPlan={initialPlan(params.plan)} storeLinks={STORE_LINKS} />;
}
