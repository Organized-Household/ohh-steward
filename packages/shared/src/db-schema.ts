// STEW-191: Steward's tables, views and functions live in the steward schema (DIP-STEW-191 D-3).
// Every Supabase client in the web app and the phone app reads and calls there by default.
export const STEWARD_SCHEMA = 'steward' as const;
