import { defineConfig } from 'vitest/config';

export default defineConfig({
  // tsconfig keeps jsx "preserve" for Next.js; tests need the automatic runtime.
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    include: ['app/**/*.test.ts', 'lib/**/*.test.ts'],
  },
});
