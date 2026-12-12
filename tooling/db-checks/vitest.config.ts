import { defineConfig } from 'vitest/config';

// S1.2 reset script tests. They need a Postgres server (PGHOST); CI provides one
// as a service container in the `db-scripts` job. Not part of `pnpm run ci`.
export default defineConfig({
  test: {
    include: ['tooling/db-checks/**/*.test.ts'],
    testTimeout: 60000,
    hookTimeout: 60000,
    fileParallelism: false,
  },
});
