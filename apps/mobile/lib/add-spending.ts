// The "+" button's address (S6.1 AC2; DIP-S6.1 D-5, B-1). S6.2 passes the budget being looked
// at; the Add spending screen (S6.3) reads it back with readBudgetParam. The same screen opens one
// entry to edit with `?entry=<id>` (DIP-S6.3 B-2). Only a UUID ever goes into or comes out of the
// address.
export const ADD_SPENDING_PATH = '/add-spending';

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

/** The address that opens one entry to edit (DIP-S6.3 B-2); S6.4's list links to it. */
export function editEntryHref(entryId: string): string {
  return isUuid(entryId) ? `${ADD_SPENDING_PATH}?entry=${entryId}` : ADD_SPENDING_PATH;
}

export function readEntryParam(value: unknown): string | null {
  return isUuid(value) ? value : null;
}
