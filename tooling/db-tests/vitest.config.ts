import { defineConfig } from 'vitest/config';

// S2.1 tests that run against a local Supabase stack (`supabase start`), in CI
// in the `db-tests` job. Not part of `pnpm run ci`. See supabase/README.md.
export default defineConfig({
  test: {
    include: ['tooling/db-tests/**/*.test.ts'],
    testTimeout: 60000,
    hookTimeout: 60000,
    fileParallelism: false,
  },
});
