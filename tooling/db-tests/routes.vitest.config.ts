import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// S3.2 route tests (DIP-S3.2 D-13): the web app's child sign-in and PIN reset handlers
// against the local Supabase stack's Auth, PostgREST and database, in CI's `db-tests` job.
// Not part of `pnpm run ci`. `@ohh/shared` is read from source, so no build is needed.
export default defineConfig({
  resolve: {
    alias: [{ find: /^@ohh\/shared$/, replacement: fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)) }],
  },
  test: {
    include: ['tooling/db-tests/**/*.routes.test.ts'],
    testTimeout: 60000,
    hookTimeout: 60000,
    fileParallelism: false,
  },
});
