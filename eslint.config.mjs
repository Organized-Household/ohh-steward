// Shared ESLint flat config for every workspace (S1.1).
import tseslint from 'typescript-eslint';

export const referenceGuard = {
  files: ['**/*.{ts,tsx,js,jsx,mjs,cjs}'],
  rules: {
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          {
            group: ['**/reference/**', 'reference/**', '**/september-2026/**'],
            message:
              'Importing from the September reference folder is not allowed (S1.1). Rebuild the code instead.',
          },
        ],
      },
    ],
  },
};

export const ignores = {
  ignores: [
    'reference/**',
    '**/reference/**',
    '**/dist/**',
    '**/.next/**',
    '**/.expo/**',
    '**/.turbo/**',
    '**/node_modules/**',
    '**/next-env.d.ts',
  ],
};

export default tseslint.config(ignores, ...tseslint.configs.recommended, referenceGuard);
