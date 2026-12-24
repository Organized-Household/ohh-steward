import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// S2.5 (DIP-S2.5 D-7, D-8): the access suite runs only on a fresh local stack with invented
// people, and its coverage table matches the suite.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file: string) => readFileSync(path.join(repoRoot, file), 'utf8');
const SUITE = 'supabase/tests/database/s2_5_access_suite.test.sql';
const README = 'supabase/tests/README.md';
const CASE_ID = /\b(?:PP|HB|PC|NA|OA|CC|CH|CP|SH|DH|AN|BD|MN)-\d+\b/g;

// The body of one job in a workflow, up to the next job or the end.
function jobBody(yaml: string, job: string): string {
  const start = yaml.search(new RegExp(`^ {2}${job}:\\s*$`, 'm'));
  if (start < 0) return '';
  const rest = yaml.slice(start).split('\n');
  const body = [rest[0]];
  for (const line of rest.slice(1)) {
    if (/^ {2}[a-z][a-z0-9-]*:\s*$/.test(line) || /^\S/.test(line)) break;
    body.push(line);
  }
  return body.join('\n');
}

function filesUnder(dir: string): string[] {
  return readdirSync(path.join(repoRoot, dir)).flatMap((name) => {
    const rel = path.join(dir, name);
    return statSync(path.join(repoRoot, rel)).isDirectory() ? filesUnder(rel) : [rel];
  });
}

const ids = (text: string) => [...new Set(text.match(CASE_ID) ?? [])].sort();

describe('db-tests job (S2.5 AC2, AC4)', () => {
  const job = jobBody(read('.github/workflows/ci.yml'), 'db-tests');

  it('exists', () => {
    expect(job).not.toBe('');
  });

  it('uses no secret and no environment', () => {
    expect(job).not.toMatch(/secrets\./);
    expect(job).not.toMatch(/^\s*environment:/m);
  });

  it('runs the suite on a local stack, never against a linked or hosted database', () => {
    expect(job).toMatch(/supabase start\b/);
    expect(job).toMatch(/supabase test db\b/);
    expect(job).not.toMatch(/--db-url|--linked/);
  });
});

describe('access suite data (S2.5 AC4)', () => {
  it('starts with the fresh-database guard and ends in rollback', () => {
    const suite = read(SUITE);
    const guard = suite.indexOf('if exists (select 1 from steward.households) then');
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(suite.indexOf('select plan('));
    expect(suite.trimEnd()).toMatch(/rollback;$/);
  });

  it('uses only @example.invalid e-mail addresses in the database tests', () => {
    for (const file of filesUnder('supabase/tests')) {
      const emails = read(file).match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]+/g) ?? [];
      for (const email of emails) expect(email, `${file}: ${email}`).toMatch(/@example\.invalid$/);
    }
  });
});

describe('access suite coverage table (S2.5 D-8)', () => {
  const readme = read(README);
  const section = readme.slice(readme.indexOf('## Access suite coverage (S2.5)'));
  const tableIds = ids(section.split('\n').filter((line) => line.startsWith('|')).join('\n'));
  const suiteIds = ids(read(SUITE));

  it('lists case ids', () => {
    expect(tableIds.length).toBeGreaterThan(0);
  });

  it('names every case id the suite uses', () => {
    expect(suiteIds.filter((id) => !tableIds.includes(id))).toEqual([]);
  });

  it('names no case id the suite does not use', () => {
    expect(tableIds.filter((id) => !suiteIds.includes(id))).toEqual([]);
  });
});
