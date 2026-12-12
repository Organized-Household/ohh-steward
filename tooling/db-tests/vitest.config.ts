import { defineConfig } from 'vitest/config';

// S2.1 tests that run against a local Supabase stack (`supabase start`), in CI
// in the `db-tests` job. Not part of `pnpm run ci`. See supabase/README.md.
export default defineConfig({
  test: {
    include: ['tooling/db-tests/**/*.test.ts'],
    // S3.2's route tests need the stack's API keys and run from routes.vitest.config.ts.
    exclude: ['tooling/db-tests/**/*.routes.test.ts'],
    testTimeout: 60000,
    hookTimeout: 60000,
    fileParallelism: false,
  },
});
