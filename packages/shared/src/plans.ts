// Plans and prices (DIP-S4.1 B-1, OWNER_CHANGES OC-3, Dec 13, 2026). Amounts in US cents; tax is added on
// top. A yearly price is 11 times the monthly price (one month free). The web pages, registration (S4.2)
// and the plan screen (S8.1) read these numbers from here. No payment-provider ids: payments are paused.

export const PLAN_IDS = ['family', 'individual'] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export const PLAN_CURRENCY = 'USD' as const;

/** Months charged for a year: 12 months for the price of 11 (owner, Dec 13). */
export const YEARLY_MONTHS_CHARGED = 11;

export interface Plan {
  id: PlanId;
  name: string;
  monthlyCents: number;
  yearlyCents: number;
  /** Most people in the account. */
  maxPeople: number;
  /** Personal budgets, one per person. */
  maxPersonalBudgets: number;
  /** Shared household budgets. */
  sharedBudgets: number;
}

export const PLANS: Readonly<Record<PlanId, Plan>> = {
  family: {
    id: 'family',
    name: 'Family',
    monthlyCents: 499,
    yearlyCents: 499 * YEARLY_MONTHS_CHARGED,
    maxPeople: 5,
    maxPersonalBudgets: 5,
    sharedBudgets: 1,
  },
  individual: {
    id: 'individual',
    name: 'Individual',
    monthlyCents: 199,
    yearlyCents: 199 * YEARLY_MONTHS_CHARGED,
    maxPeople: 1,
    maxPersonalBudgets: 1,
    sharedBudgets: 0,
  },
};

/** "$4.99" from 499. */
export function formatPrice(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function isPlanId(value: unknown): value is PlanId {
  return typeof value === 'string' && (PLAN_IDS as readonly string[]).includes(value);
}

/** How often a household pays, chosen at sign-up (S4.2). Nothing is charged while payments are paused. */
export const BILLING_PERIODS = ['monthly', 'yearly'] as const;
export type BillingPeriod = (typeof BILLING_PERIODS)[number];

export function isBillingPeriod(value: unknown): value is BillingPeriod {
  return typeof value === 'string' && (BILLING_PERIODS as readonly string[]).includes(value);
}

/** The price for one period: "$4.99" or "$54.89". */
export function periodPrice(plan: PlanId, period: BillingPeriod): string {
  return formatPrice(period === 'yearly' ? PLANS[plan].yearlyCents : PLANS[plan].monthlyCents);
}
