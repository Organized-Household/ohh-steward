// The family's alias for the Home banner (DIP-UX1 B-2, D-4): the household's own name. The
// households_read policy returns only the caller's own household, so a plain select is enough.
// An answer counts only when it is exactly one row with a usable name; anything else falls
// back to the app name, so a wrong or missing row never shows as the family's name.

/** Same limit as the database's households name check. */
export const HOUSEHOLD_NAME_MAX = 60;

export interface HouseholdTableClient {
  from(table: 'households'): {
    select(columns: 'name'): PromiseLike<{ data: unknown; error: unknown }>;
  };
}

export type AliasResult = { status: 'ok'; alias: string } | { status: 'none' };

function usableName(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && value.length <= HOUSEHOLD_NAME_MAX;
}

export async function loadHouseholdAlias(client: HouseholdTableClient): Promise<AliasResult> {
  try {
    const { data, error } = await client.from('households').select('name');
    if (error || !Array.isArray(data) || data.length !== 1) return { status: 'none' };
    const row: unknown = data[0];
    if (typeof row !== 'object' || row === null) return { status: 'none' };
    const name = (row as Record<string, unknown>).name;
    return usableName(name) ? { status: 'ok', alias: name } : { status: 'none' };
  } catch {
    return { status: 'none' };
  }
}
