import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const tempDir = mkdtempSync(path.join(os.tmpdir(), 'ohh-secret-scan-'));

function scan(file: string) {
  return spawnSync('pnpm', ['exec', 'secretlint', '--no-gitignore', file], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
}

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('secret scan (S1.1 AC3)', () => {
  it('fails on a file that holds a key', () => {
    // Built at runtime so no key literal exists in the repository.
    const fakeKey = ['AKIA', 'Z'.repeat(16)].join('');
    const file = path.join(tempDir, 'leaky.txt');
    writeFileSync(file, `aws_access_key_id = ${fakeKey}\n`);
    const result = scan(file);
    expect(result.status).not.toBe(0);
  });

  it('passes on a clean file', () => {
    const file = path.join(tempDir, 'clean.txt');
    writeFileSync(file, 'nothing to see here\n');
    const result = scan(file);
    expect(result.status).toBe(0);
  });
});
