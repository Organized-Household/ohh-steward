// STEW-191: the only place this app makes a Supabase client (DIP-STEW-191 D-3). Every client reads
// tables and calls functions in the steward schema; Auth calls are not affected. A repo test checks
// that no other file imports createClient from @supabase/supabase-js.
import { STEWARD_SCHEMA } from '@ohh/shared';
import { createClient as createSupabaseClient, type SupabaseClient, type SupabaseClientOptions } from '@supabase/supabase-js';

export function createClient(url: string, key: string, options: SupabaseClientOptions<string> = {}): SupabaseClient {
  return createSupabaseClient(url, key, {
    ...options,
    db: { ...options.db, schema: STEWARD_SCHEMA },
  }) as unknown as SupabaseClient;
}
