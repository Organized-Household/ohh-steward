import { ESLint } from 'eslint';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const filePath = path.join(repoRoot, 'apps/web/app/guard-check.ts');

async function restrictedImportErrors(code: string) {
  const eslint = new ESLint({ cwd: repoRoot, overrideConfigFile: path.join(repoRoot, 'eslint.config.mjs') });
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? []).filter((m) => m.ruleId === 'no-restricted-imports');
}

describe('reference folder guard (S1.1 AC4)', () => {
  it('fails lint on an import from the reference folder and names the import', async () => {
    const errors = await restrictedImportErrors(
      "import x from '../../reference/september-2026/apps/web/lib/supabase/client';\nexport default x;\n",
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]?.severity).toBe(2);
    expect(errors[0]?.message).toContain('reference/september-2026/apps/web/lib/supabase/client');
  });

  it('allows imports from workspace packages', async () => {
    const errors = await restrictedImportErrors(
      "import { PACKAGE_NAME } from '@ohh/shared';\nexport default PACKAGE_NAME;\n",
    );
    expect(errors).toHaveLength(0);
  });
});
