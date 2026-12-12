import { defineConfig } from 'vitest/config';

// Root repo checks only (S1.1). Workspace tests run from each workspace.
export default defineConfig({
  test: {
    include: ['tooling/repo-checks/**/*.test.ts'],
    exclude: ['reference/**', '**/node_modules/**'],
    testTimeout: 60000,
  },
});
