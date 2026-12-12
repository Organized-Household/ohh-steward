import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p: string) => readFileSync(path.join(repoRoot, p), 'utf8');

describe('reference folder is excluded from every tool (S1.1 AC1)', () => {
  it('pnpm workspaces list only apps/* and packages/*', () => {
    const globs = [...read('pnpm-workspace.yaml').matchAll(/^\s*-\s*'([^']+)'/gm)].map((m) => m[1]);
    expect(globs).toEqual(['apps/*', 'packages/*']);
  });

  it('no tsconfig includes the reference folder', () => {
    const files = [
      'tsconfig.base.json',
      'packages/shared/tsconfig.json',
      'packages/shared/tsconfig.build.json',
      'apps/web/tsconfig.json',
      'apps/mobile/tsconfig.json',
    ];
    for (const f of files) {
      const config = JSON.parse(read(f)) as { include?: string[] };
      for (const entry of config.include ?? []) {
        expect(entry, `${f} include`).not.toMatch(/reference/);
      }
    }
  });

  it('turbo and vitest configs read nothing from the reference folder', () => {
    expect(read('turbo.json')).not.toMatch(/reference/);
    const vitest = read('vitest.config.ts');
    expect(vitest).toMatch(/exclude: \['reference\/\*\*'/);
    expect(vitest.replace(/exclude: \[[^\]]*\]/, '')).not.toMatch(/reference/);
  });

  it('keeps the reference README', () => {
    expect(existsSync(path.join(repoRoot, 'reference/september-2026/README-REFERENCE.md'))).toBe(true);
  });
});

describe('CI workflow least privilege (S1.1 AC5)', () => {
  const ci = read('.github/workflows/ci.yml');

  it('uses no secrets', () => {
    expect(ci).not.toMatch(/secrets\./);
  });

  it('does not use pull_request_target', () => {
    expect(ci).not.toMatch(/pull_request_target/);
  });

  it('grants only contents: read', () => {
    const permissions = [...ci.matchAll(/^\s+([a-z-]+):\s*(read|write|none)\s*$/gm)].map((m) => `${m[1]}: ${m[2]}`);
    expect(permissions).toEqual(['contents: read']);
  });
});
