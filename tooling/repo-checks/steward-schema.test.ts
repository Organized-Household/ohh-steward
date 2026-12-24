// STEW-191 (DIP-STEW-191 D-3, D-4): every Supabase client reads the steward schema, and the local
// stack, the type check and the migration agree on it.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file: string) => readFileSync(path.join(repoRoot, file), 'utf8');

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(path.join(repoRoot, dir))) {
    if (name === 'node_modules' || name === '.next' || name === 'dist' || name === '.expo') continue;
    const rel = path.join(dir, name);
    if (statSync(path.join(repoRoot, rel)).isDirectory()) out.push(...sources(rel));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.d.ts')) out.push(rel);
  }
  return out;
}

const WRAPPERS = ['apps/web/lib/supabase-client.ts', 'apps/mobile/lib/steward-client.ts'];

describe('steward schema (STEW-191)', () => {
  it('only the two wrappers import createClient from supabase-js', () => {
    const direct = [...sources('apps/web'), ...sources('apps/mobile')].filter(
      (file) => !WRAPPERS.includes(file) && /import\s*\{[^}]*\bcreateClient\b[^}]*\}\s*from\s*'@supabase\/supabase-js'/.test(read(file)),
    );
    expect(direct).toEqual([]);
  });

  it('the wrappers set the steward schema', () => {
    for (const file of WRAPPERS) {
      expect(read(file)).toContain('schema: STEWARD_SCHEMA');
    }
    expect(read('packages/shared/src/db-schema.ts')).toContain("STEWARD_SCHEMA = 'steward'");
  });

  it('the local stack exposes steward and CI checks steward types', () => {
    expect(read('supabase/config.toml')).toMatch(/schemas = \[[^\]]*"steward"[^\]]*\]/);
    expect(read('.github/workflows/ci.yml')).toContain('gen types typescript --schema steward');
  });
});
