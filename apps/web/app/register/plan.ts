import type { PlanId } from '@ohh/shared';

// Plain module (no 'use client'), so the server page can call it (DIP-S4.2-F1 D-1).

/** The plan from the home page's link (?plan=), or Family. */
export function initialPlan(value: unknown): PlanId {
  const first = Array.isArray(value) ? value[0] : value;
  return first === 'individual' ? 'individual' : 'family';
}
