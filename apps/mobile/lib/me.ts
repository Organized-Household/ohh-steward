// Who is signed in, for the menu (S6.1; DIP-S6.1 D-1, D-6). The database answers for the
// caller's own active person only. An answer counts only when it has the expected shape;
// anything else is an error, so an unknown role never gets the parent menu.
import type { RpcClient } from './idle-settings';

export const PERSON_ROLES = ['parent', 'other_adult', 'child'] as const;
export type PersonRole = (typeof PERSON_ROLES)[number];

/** Same limit as the database's people_display_name_length check. */
export const DISPLAY_NAME_MAX = 60;

export interface Me {
  displayName: string;
  role: PersonRole;
  isOwner: boolean;
}

export type MeResult = { status: 'ok'; me: Me } | { status: 'none' } | { status: 'error' };

function isRole(value: unknown): value is PersonRole {
  return typeof value === 'string' && (PERSON_ROLES as readonly string[]).includes(value);
}

function toMe(value: unknown): Me | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  const name = row.display_name;
  if (typeof name !== 'string' || name.trim() === '' || name.length > DISPLAY_NAME_MAX) return null;
  if (!isRole(row.role) || typeof row.is_owner !== 'boolean') return null;
  return { displayName: name, role: row.role, isOwner: row.is_owner };
}

export async function loadMe(client: RpcClient): Promise<MeResult> {
  try {
    const { data, error } = await client.rpc('my_person');
    if (error || !Array.isArray(data) || data.length > 1) return { status: 'error' };
    if (data.length === 0) return { status: 'none' };
    const me = toMe(data[0]);
    return me ? { status: 'ok', me } : { status: 'error' };
  } catch {
    return { status: 'error' };
  }
}
