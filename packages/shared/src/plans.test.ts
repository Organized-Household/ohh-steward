import { describe, expect, it } from 'vitest';
import { PLANS, PLAN_CURRENCY, formatPrice, isBillingPeriod, isPlanId, periodPrice, placeLimitMessage } from './plans';

// DIP-S4.1 B-1 and OC-3: the owner's prices and limits.
describe('plans', () => {
  it('prices Family at $4.99 a month or $54.89 a year', () => {
    expect(formatPrice(PLANS.family.monthlyCents)).toBe('$4.99');
    expect(formatPrice(PLANS.family.yearlyCents)).toBe('$54.89');
  });

  it('prices Individual at $1.99 a month or $21.89 a year', () => {
    expect(formatPrice(PLANS.individual.monthlyCents)).toBe('$1.99');
    expect(formatPrice(PLANS.individual.yearlyCents)).toBe('$21.89');
  });

  it('charges 11 months for a year on both plans', () => {
    for (const plan of Object.values(PLANS)) expect(plan.yearlyCents).toBe(plan.monthlyCents * 11);
  });

  it('is in US dollars', () => {
    expect(PLAN_CURRENCY).toBe('USD');
  });

  it('gives Family 7 people and 8 budgets, and Individual 1 person and 1 budget', () => {
    expect(PLANS.family.maxPeople).toBe(7);
    expect(PLANS.family.maxPersonalBudgets + PLANS.family.sharedBudgets).toBe(8);
    expect(PLANS.individual.maxPeople).toBe(1);
    expect(PLANS.individual.maxPersonalBudgets + PLANS.individual.sharedBudgets).toBe(1);
  });

  it('knows its plan ids', () => {
    expect(isPlanId('family')).toBe(true);
    expect(isPlanId('individual')).toBe(true);
    expect(isPlanId('team')).toBe(false);
    expect(isPlanId(undefined)).toBe(false);
  });

  it('knows its billing periods and their prices', () => {
    expect(isBillingPeriod('monthly')).toBe(true);
    expect(isBillingPeriod('yearly')).toBe(true);
    expect(isBillingPeriod('weekly')).toBe(false);
    expect(isBillingPeriod(null)).toBe(false);
    expect(periodPrice('family', 'monthly')).toBe('$4.99');
    expect(periodPrice('family', 'yearly')).toBe('$54.89');
    expect(periodPrice('individual', 'monthly')).toBe('$1.99');
    expect(periodPrice('individual', 'yearly')).toBe('$21.89');
  });
});

describe('placeLimitMessage', () => {
  it('shows each database hint word for word (DIP-STEW-161 D-2), and the Family total otherwise', () => {
    expect(placeLimitMessage('A family can have 2 parents')).toBe('A family can have 2 parents.');
    expect(placeLimitMessage('A family can have 5 children')).toBe('A family can have 5 children.');
    expect(placeLimitMessage('All 7 places are used')).toBe('All 7 places are used.');
    expect(placeLimitMessage('This plan is for one person')).toBe('This plan is for one person.');
    expect(placeLimitMessage('All 5 places are used')).toBe('All 7 places are used.');
    expect(placeLimitMessage('<b>anything</b>')).toBe('All 7 places are used.');
    expect(placeLimitMessage(null)).toBe('All 7 places are used.');
    expect(placeLimitMessage(undefined)).toBe('All 7 places are used.');
  });
});
