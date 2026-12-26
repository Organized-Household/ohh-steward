// The family's name for the Home banner (DIP-UX1 B-2, D-4; DIP-UX2 D-5): the household's
// nickname when a parent has set one, otherwise the household's own name. The households_read
// policy returns only the caller's own household, so a plain select is enough. An answer counts
// only when it is exactly one row; each name counts only when it is usable, so a wrong or missing
// row never shows as the family's name.

/** Same limit as the database's households name check. */
export const HOUSEHOLD_NAME_MAX = 60;
/** Same limit as the database's households nickname check (characters, not code units). */
export const NICKNAME_MAX = 40;

export interface HouseholdTableClient {
  from(table: 'households'): {
    select(columns: typeof HOUSEHOLD_NAME_COLUMNS): PromiseLike<{ data: unknown; error: unknown }>;
  };
}

/** The household columns the shell, Settings and the Menu read (DIP-STEW-143 D-1: the plan rides along). */
export const HOUSEHOLD_NAME_COLUMNS = 'name, nickname, plan, billing_period';

/** The plans a household can be on (OC-3). */
export type HouseholdPlan = 'family' | 'individual';

export type AliasResult = { status: 'ok'; alias: string } | { status: 'none' };

/** The household's usable names and its plan; null for a value that is missing or unusable. */
export interface HouseholdNames {
  name: string | null;
  nickname: string | null;
  plan: HouseholdPlan | null;
  /** STEW-197 D-3: monthly or yearly, read with the plan for the profile card; null when unknown. */
  period?: HouseholdPeriod | null;
}

export type HouseholdPeriod = 'monthly' | 'yearly';

/** The billing period as read, or null for any other value (STEW-197). */
export function periodOf(value: unknown): HouseholdPeriod | null {
  return value === 'monthly' || value === 'yearly' ? value : null;
}

/** The plan as read, or null for any other value (DIP-STEW-143 D-2: null shows what Family shows). */
export function planOf(value: unknown): HouseholdPlan | null {
  return value === 'family' || value === 'individual' ? value : null;
}

function usableName(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && value.length <= HOUSEHOLD_NAME_MAX;
}

function usableNickname(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && Array.from(value.trim()).length <= NICKNAME_MAX;
}

/** One row from households, or null for any other answer. */
export async function loadHouseholdNames(client: HouseholdTableClient): Promise<HouseholdNames | null> {
  try {
    const { data, error } = await client.from('households').select(HOUSEHOLD_NAME_COLUMNS);
    if (error || !Array.isArray(data) || data.length !== 1) return null;
    const row: unknown = data[0];
    if (typeof row !== 'object' || row === null) return null;
    const { name, nickname, plan, billing_period: period } = row as Record<string, unknown>;
    return {
      name: usableName(name) ? name : null,
      nickname: usableNickname(nickname) ? nickname.trim() : null,
      plan: planOf(plan),
      period: periodOf(period),
    };
  } catch {
    return null;
  }
}

/** The banner's name: the nickname, else the household name, else none. */
export function aliasFrom(names: HouseholdNames | null): AliasResult {
  const alias = names?.nickname ?? names?.name ?? null;
  return alias === null ? { status: 'none' } : { status: 'ok', alias };
}

export async function loadHouseholdAlias(client: HouseholdTableClient): Promise<AliasResult> {
  return aliasFrom(await loadHouseholdNames(client));
}
