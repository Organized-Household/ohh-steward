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
    select(columns: 'name, nickname'): PromiseLike<{ data: unknown; error: unknown }>;
  };
}

export type AliasResult = { status: 'ok'; alias: string } | { status: 'none' };

/** The household's usable names; null for a name that is missing or unusable. */
export interface HouseholdNames {
  name: string | null;
  nickname: string | null;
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
    const { data, error } = await client.from('households').select('name, nickname');
    if (error || !Array.isArray(data) || data.length !== 1) return null;
    const row: unknown = data[0];
    if (typeof row !== 'object' || row === null) return null;
    const { name, nickname } = row as Record<string, unknown>;
    return {
      name: usableName(name) ? name : null,
      nickname: usableNickname(nickname) ? nickname.trim() : null,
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
