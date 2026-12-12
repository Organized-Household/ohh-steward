// The "+" button's address (S6.1 AC2; DIP-S6.1 D-5, B-1). S6.2 passes the budget being looked
// at; S6.3's Add spending screen reads it back with readBudgetParam. Only a UUID ever goes
// into or comes out of the address.
export const ADD_SPENDING_PATH = '/add-spending';

export const ADD_SPENDING_PLACEHOLDER = 'Adding spending comes in a later update.';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

export function addSpendingHref(budgetId?: string | null): string {
  return isUuid(budgetId) ? `${ADD_SPENDING_PATH}?budget=${budgetId}` : ADD_SPENDING_PATH;
}

export function readBudgetParam(value: unknown): string | null {
  return isUuid(value) ? value : null;
}
