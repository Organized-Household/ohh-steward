import type { Metadata } from 'next';
import type { PlanId } from '@ohh/shared';

// Plain module (no 'use client'), so the server page can call it (DIP-S4.2-F1 D-1).

/** The plan from the home page's link (?plan=), or Family. */
export function initialPlan(value: unknown): PlanId {
  const first = Array.isArray(value) ? value[0] : value;
  return first === 'individual' ? 'individual' : 'family';
}

/** The tab title and description for each plan: Individual is one person, not a household (DIP-STEW-142 D-2). */
export const REGISTER_METADATA: Readonly<Record<PlanId, Metadata>> = {
  family: {
    title: 'Sign up your household · Steward',
    description: 'Create your Steward household. You will be the account owner, and you can add your family in the app.',
  },
  individual: {
    title: 'Sign up · Steward',
    description: 'Create your Steward account. You will be the account owner.',
  },
};
