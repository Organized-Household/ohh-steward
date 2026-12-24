import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// S1.2 (DIP-S1.2 step 9): the database workflows, the reset file and the migrations folder.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file: string) => readFileSync(path.join(repoRoot, file), 'utf8');
const WORKFLOWS = '.github/workflows';
const DEV_REF = 'poqvothxwmjbtitqtbgh';
const PROD_REF = 'epyrsgsmvorxewmuuexr';

const workflowFiles = readdirSync(path.join(repoRoot, WORKFLOWS)).filter((name) => /\.ya?ml$/.test(name));

// The text of the top-level `on:` block.
function triggers(yaml: string): string {
  const match = /^on:\n((?:[ ].*\n|\n)*)/m.exec(yaml);
  return match?.[1] ?? '';
}
const secretsIn = (yaml: string) => [...new Set([...yaml.matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map((m) => m[1]))].sort();
const jobCount = (yaml: string) => {
  const jobs = /^jobs:\n((?:[ ].*\n|\n)*)/m.exec(yaml)?.[1] ?? '';
  return [...jobs.matchAll(/^ {2}[a-z][a-z0-9-]*:\s*$/gm)].length;
};

// Splits a workflow into the bodies of its `run:` blocks (single line or `|` block).
function runBlocks(yaml: string): string[] {
  const lines = yaml.split('\n');
  const blocks: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const match = /^(\s*)(?:- )?run:\s*(.*)$/.exec(lines[i] ?? '');
    if (!match) continue;
    const indent = (match[1] ?? '').length;
    const rest = match[2] ?? '';
    if (rest && !/^[|>][-+]?$/.test(rest)) {
      blocks.push(rest);
      continue;
    }
    const body: string[] = [];
    for (i += 1; i < lines.length; i += 1) {
      const line = lines[i] ?? '';
      if (line.trim() !== '' && line.search(/\S/) <= indent) {
        i -= 1;
        break;
      }
      body.push(line);
    }
    blocks.push(body.join('\n'));
  }
  return blocks;
}

describe('db-dev.yml (S1.2 AC1, AC3, AC5)', () => {
  const yaml = read(`${WORKFLOWS}/db-dev.yml`);

  it('runs only on push to dev', () => {
    const on = triggers(yaml);
    expect(on).toMatch(/^ {2}push:\n {4}branches: \[dev\]\n/);
    expect(on).not.toMatch(/pull_request|workflow_dispatch|schedule|workflow_run/);
  });

  it('uses only the dev secret, in the dev-database environment, behind the dev target check', () => {
    expect(secretsIn(yaml)).toEqual(['SUPABASE_DEV_DB_URL']);
    expect(yaml).not.toContain('SUPABASE_PROD_DB_URL');
    const jobs = jobCount(yaml);
    expect(jobs).toBe(3);
    expect(yaml.match(/^ {4}environment: dev-database$/gm)).toHaveLength(jobs);
    expect(yaml.match(/- name: Check target is dev/g)).toHaveLength(jobs);
    expect(yaml).toContain(`*${DEV_REF}*) echo "Target is the dev project."`);
    expect(yaml).toContain(`*${PROD_REF}*) echo "::error::`);
  });

  it('skips the reset preview once the reset has run, so migrations still apply', () => {
    const preview = yaml.slice(yaml.indexOf('\n  preview:'), yaml.indexOf('\n  reset:'));
    const reset = yaml.slice(yaml.indexOf('\n  reset:'), yaml.indexOf('\n  migrate:'));
    expect(preview).toContain('reset_done: ${{ steps.history.outputs.done }}');
    expect(preview.indexOf('id: history')).toBeLessThan(preview.indexOf('Preview objects and row counts'));
    // The preview, the generator and the upload all wait on that check.
    expect(preview.match(/^ {8}if: steps\.history\.outputs\.done != 'true'$/gm)).toHaveLength(3);
    expect(reset).toContain('RESET_DONE: ${{ needs.preview.outputs.reset_done }}');
    expect(reset).toContain('[ "$RESET_DONE" != "true" ] || skip');
    // The generator's refusal of unknown dependencies is unchanged.
    expect(read('supabase/reset/generate-reset.sql')).toContain("raise exception 'Unknown dependency outside public: %'");
  });

  it('serializes runs and never cancels one in progress', () => {
    expect(yaml).toMatch(/^concurrency:\n {2}group: db-dev\n {2}cancel-in-progress: false$/m);
  });
});

describe('db-dev-seed.yml (dev test households)', () => {
  const yaml = read(`${WORKFLOWS}/db-dev-seed.yml`);

  it('runs on push to dev or by hand, never on pull requests, and only from dev', () => {
    const on = triggers(yaml);
    expect(on).toMatch(/^ {2}push:\n {4}branches: \[dev\]\n/);
    expect(on).toMatch(/^ {2}workflow_dispatch:$/m);
    expect(on).not.toMatch(/pull_request|schedule|workflow_run/);
    expect(yaml).toMatch(/^ {4}if: github\.ref == 'refs\/heads\/dev'$/m);
  });

  it('uses only the dev secret, in the dev-database environment, behind the dev target check', () => {
    expect(secretsIn(yaml)).toEqual(['SUPABASE_DEV_DB_URL']);
    expect(jobCount(yaml)).toBe(1);
    expect(yaml).toMatch(/^ {4}environment: dev-database$/m);
    const check = yaml.indexOf('- name: Check target is dev');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(yaml.indexOf('psql'));
    expect(yaml).toContain(`*${DEV_REF}*) echo "Target is the dev project."`);
    expect(yaml).toContain(`*${PROD_REF}*) echo "::error::`);
  });

  it('runs the seed in one transaction and stops on the first error', () => {
    expect(yaml).toContain('psql "$DB_URL" -X -v ON_ERROR_STOP=1 --single-transaction -f supabase/dev-seed/test-households.sql');
    expect(yaml).toContain('set -o pipefail');
  });

  it('the seed only adds rows, for accounts with no person, and never touches child addresses', () => {
    const seed = read('supabase/dev-seed/test-households.sql');
    expect(seed).toContain('not exists (select 1 from steward.people p where p.auth_user_id = u.id)');
    expect(seed).toContain("u.email not ilike '%@kids.ohh-steward.invalid'");
    expect(seed).not.toMatch(/\b(update|delete|truncate|drop|alter|grant|revoke)\b/i);
    expect(seed).not.toMatch(/@(?!kids\.ohh-steward\.invalid)[a-z0-9-]+\.[a-z]/i);
  });
});

describe('db-prod.yml (S1.2 AC3, AC5)', () => {
  const yaml = read(`${WORKFLOWS}/db-prod.yml`);

  it('is manual only, from main only, behind the production environment', () => {
    expect(triggers(yaml).trim()).toBe('workflow_dispatch:');
    expect(yaml).toContain("if: github.ref == 'refs/heads/main'");
    expect(yaml).toMatch(/^ {4}environment: production$/m);
  });

  it('uses only the prod secret, behind the prod target check', () => {
    expect(secretsIn(yaml)).toEqual(['SUPABASE_PROD_DB_URL']);
    expect(yaml).toContain(`*${PROD_REF}*) echo "Target is the prod project."`);
    expect(yaml).toContain(`*${DEV_REF}*) echo "::error::`);
  });
});

describe('all workflows (S1.2 negative security criterion)', () => {
  it('none uses pull_request_target', () => {
    for (const name of workflowFiles) expect(read(`${WORKFLOWS}/${name}`)).not.toContain('pull_request_target');
  });

  it('ci.yml has no secret', () => {
    expect(read(`${WORKFLOWS}/ci.yml`)).not.toMatch(/secrets\./);
  });

  it('no workflow that runs on pull_request references a secret', () => {
    for (const name of workflowFiles) {
      const yaml = read(`${WORKFLOWS}/${name}`);
      if (/pull_request/.test(triggers(yaml))) expect(secretsIn(yaml), name).toEqual([]);
    }
  });

  it('every workflow grants only contents: read', () => {
    for (const name of workflowFiles) {
      const yaml = read(`${WORKFLOWS}/${name}`);
      const grants = [...yaml.matchAll(/^[ ]+[a-z-]+: (read|write)[ ]*$/gm)].map((m) => m[0].trim());
      expect(grants, name).toEqual(['contents: read']);
      expect(yaml, name).toMatch(/^permissions:\n {2}contents: read$/m);
    }
  });

  it('database workflows never put expressions inside a run block', () => {
    for (const name of ['db-dev.yml', 'db-prod.yml', 'db-dev-seed.yml']) {
      for (const block of runBlocks(read(`${WORKFLOWS}/${name}`))) expect(block, name).not.toContain('${{');
    }
  });

  it('nothing disables TLS', () => {
    const files = [...workflowFiles.map((name) => `${WORKFLOWS}/${name}`)];
    for (const dir of ['supabase/reset', 'supabase/verify', 'supabase/migrations', 'supabase/dev-seed']) {
      if (!existsSync(path.join(repoRoot, dir))) continue;
      for (const name of readdirSync(path.join(repoRoot, dir))) files.push(`${dir}/${name}`);
    }
    for (const file of files) expect(read(file), file).not.toMatch(/sslmode=disable/i);
  });
});

describe('supabase/reset/dev-reset.sql, if present (S1.2 AC2)', () => {
  const file = 'supabase/reset/dev-reset.sql';

  it.runIf(existsSync(path.join(repoRoot, file)))('has the generated shape and no banned statement', () => {
    const lines = read(file).trimEnd().split('\n');
    expect(lines[0]).toBe(
      '-- OHh Steward S1.2 dev reset. Generated from the live catalog by supabase/reset/generate-reset.sql.',
    );
    expect(lines[1]).toBe(
      '-- Runs once, on Supabase dev only, in one transaction. No CASCADE: any unexpected dependency aborts it.',
    );
    expect(lines[2]).toBe('begin;');
    expect(lines.at(-1)).toBe('commit;');
    const statements = lines.filter((line) => !line.startsWith('--'));
    const lower = statements.join('\n').toLowerCase();
    for (const banned of ['cascade', 'drop schema', 'truncate', 'storage.']) expect(lower).not.toContain(banned);
    for (const line of statements.filter((l) => l.includes('auth.'))) {
      expect(line).toMatch(/^drop trigger ("[^"]+"|[a-z_][a-z0-9_$]*) on auth\.users;$/);
    }
  });
});

describe('supabase/migrations (S1.2 AC3)', () => {
  const dir = 'supabase/migrations';

  it('names every migration <14-digit timestamp>_<snake_case>.sql', () => {
    const names = readdirSync(path.join(repoRoot, dir)).filter((name) => name !== '.gitkeep');
    for (const name of names) expect(name).toMatch(/^\d{14}_[a-z0-9]+(?:_[a-z0-9]+)*\.sql$/);
  });

  it('is forward-only: no migration on origin/dev is changed or deleted', () => {
    const hasOriginDev =
      spawnSync('git', ['rev-parse', '--verify', '--quiet', 'origin/dev'], { cwd: repoRoot }).status === 0;
    if (!hasOriginDev) {
      if (process.env.REQUIRE_ORIGIN_DEV === '1') throw new Error('origin/dev is not available, so forward-only cannot be checked.');
      console.warn('Forward-only migration check skipped: origin/dev is not available here (CI db-scripts runs it).');
      return;
    }
    const diff = spawnSync('git', ['diff', '--name-status', 'origin/dev...HEAD', '--', dir], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    expect(diff.status).toBe(0);
    const changed = diff.stdout
      .split('\n')
      .filter(Boolean)
      .filter((line) => !line.startsWith('A\t'));
    expect(changed).toEqual([]);
  });
});
