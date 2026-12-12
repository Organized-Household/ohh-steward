import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';

if (!process.env.PGHOST) {
  throw new Error('PGHOST is not set: the S1.2 reset script tests need a Postgres server (see supabase/README.md).');
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const file = (relative: string) => path.join(repoRoot, relative);
const PREVIEW = file('supabase/reset/preview.sql');
const GENERATE = file('supabase/reset/generate-reset.sql');
const LIST = file('supabase/verify/list-objects.sql');
const FIXTURE = file('tooling/db-checks/fixture.sql');
const SCRATCH_DB = 'ohh_reset_scripts_test';
const workDir = mkdtempSync(path.join(tmpdir(), 'ohh-reset-'));

interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
}

// psql with an argument array only (no shell), stopping on the first error.
function psql(database: string, args: string[]): Run {
  const result = spawnSync('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-d', database, ...args], {
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function ok(run: Run): string {
  if (run.status !== 0) throw new Error(`psql failed (${run.status}): ${run.stderr}`);
  return run.stdout;
}

const sql = (statement: string) => ok(psql(SCRATCH_DB, ['-At', '-c', statement]));
const preview = () => psql(SCRATCH_DB, ['-f', PREVIEW]);
const generate = () => psql(SCRATCH_DB, ['-At', '-f', GENERATE]);
const listObjects = () => ok(psql(SCRATCH_DB, ['-At', '-f', LIST]));
function applyReset(text: string): Run {
  const target = path.join(workDir, 'reset.sql');
  writeFileSync(target, text);
  return psql(SCRATCH_DB, ['--single-transaction', '-f', target]);
}
const publicObjects = (listing: string) => /^public_objects=(\d+)$/m.exec(listing)?.[1];
const fixtureTablesPresent = () =>
  sql(
    "select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'",
  ).trim();

beforeEach(() => {
  ok(psql('postgres', ['-c', `drop database if exists ${SCRATCH_DB} with (force)`]));
  ok(psql('postgres', ['-c', `create database ${SCRATCH_DB}`]));
  ok(psql(SCRATCH_DB, ['-q', '-f', FIXTURE]));
});

describe('preview.sql (AC1, test 6a)', () => {
  it('lists tables with row counts, other objects, outside dependencies, cron jobs and history', () => {
    const run = preview();
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    const out = run.stdout;
    expect(out).toMatch(/audit_log_entry\s*\|\s*1\b/);
    expect(out).toMatch(/household\s*\|\s*2\b/);
    expect(out).toMatch(/household_member\s*\|\s*1\b/);
    expect(out).toMatch(/view\s*\|\s*v_household_size/);
    expect(out).toMatch(/function\s*\|\s*fn_audit\(\)/);
    expect(out).toMatch(/function\s*\|\s*fn_bootstrap_household\(\)/);
    expect(out).toMatch(/enum\s*\|\s*member_role/);
    expect(out).toMatch(/sequence\s*\|\s*receipt_number_seq/);

    const outside = out.slice(out.indexOf('Objects outside public'));
    expect(outside).toMatch(/trigger trg_bootstrap_household_on_signup on table auth\.users/);

    expect(out).toMatch(/rollover-budget-periods-daily\s*\|\s*0 3 \* \* \*/);
    for (const version of ['20260904214009', '20260905133453', '20260907140000']) {
      expect(out).toContain(version);
    }
    expect(out).toMatch(/kept: [1-9]\d* objects owned by extensions/);
    expect(out).not.toMatch(/citext/i);
  });

  it('changes nothing', () => {
    const before = listObjects();
    ok(preview());
    expect(listObjects()).toBe(before);
    expect(sql('select count(*) from cron.job').trim()).toBe('1');
  });
});

describe('generate-reset.sql (AC1, test 6b)', () => {
  it('is deterministic and contains only the allowed statements', () => {
    const first = ok(generate());
    const second = ok(generate());
    expect(second).toBe(first);

    const lines = first.trimEnd().split('\n');
    expect(lines[0]).toBe(
      '-- OHh Steward S1.2 dev reset. Generated from the live catalog by supabase/reset/generate-reset.sql.',
    );
    expect(lines[1]).toBe(
      '-- Runs once, on Supabase dev only, in one transaction. No CASCADE: any unexpected dependency aborts it.',
    );
    expect(lines[2]).toBe('begin;');
    expect(lines.at(-1)).toBe('commit;');
    expect(lines).toEqual([
      lines[0],
      lines[1],
      'begin;',
      "select cron.unschedule('rollover-budget-periods-daily');",
      'drop trigger trg_bootstrap_household_on_signup on auth.users;',
      'drop view public.v_household_size;',
      'drop table public.audit_log_entry, public.household, public.household_member;',
      'drop function public.fn_audit(), public.fn_bootstrap_household();',
      'drop type public.member_role;',
      'drop sequence public.receipt_number_seq;',
      "delete from supabase_migrations.schema_migrations where version in ('20260904214009', '20260905133453', '20260907140000');",
      'commit;',
    ]);

    // The header comment itself says "No CASCADE", so only statements are checked.
    const lower = lines.filter((line) => !line.startsWith('--')).join('\n').toLowerCase();
    for (const banned of ['cascade', 'drop schema', 'truncate', 'storage.']) {
      expect(lower).not.toContain(banned);
    }
    const authMentions = lines.filter((line) => line.includes('auth.'));
    expect(authMentions).toEqual(['drop trigger trg_bootstrap_household_on_signup on auth.users;']);
  });

  it('quotes names that need quoting', () => {
    sql('create table public."Odd ""Name"" here" (id int)');
    const generated = ok(generate());
    expect(generated).toContain('public."Odd ""Name"" here"');
    ok(applyReset(generated));
    expect(publicObjects(listObjects())).toBe('0');
  });
});

describe('applying the generated reset (AC2, test 6c)', () => {
  it('empties public, keeps auth.users, removes the trigger, cron job and history', () => {
    const columnsBefore = sql(
      "select string_agg(column_name || ':' || data_type, ',' order by ordinal_position) from information_schema.columns where table_schema = 'auth' and table_name = 'users'",
    );
    expect(publicObjects(listObjects())).not.toBe('0');

    const run = applyReset(ok(generate()));
    expect(run.status).toBe(0);

    const listing = listObjects();
    expect(publicObjects(listing)).toBe('0');
    expect(listing).not.toMatch(/^migration\t/m);
    expect(sql('select count(*) from auth.users').trim()).toBe('2');
    expect(
      sql(
        "select string_agg(column_name || ':' || data_type, ',' order by ordinal_position) from information_schema.columns where table_schema = 'auth' and table_name = 'users'",
      ),
    ).toBe(columnsBefore);
    expect(sql("select count(*) from pg_trigger where tgrelid = 'auth.users'::regclass and not tgisinternal").trim()).toBe('0');
    expect(sql('select count(*) from cron.job').trim()).toBe('0');
    expect(sql('select count(*) from supabase_migrations.schema_migrations').trim()).toBe('0');
    expect(sql("select count(*) from pg_extension where extname = 'citext'").trim()).toBe('1');
  });
});

describe('negative cases', () => {
  it('6d: an unknown dependency stops the generator without SQL', () => {
    sql('create schema storage');
    sql('create table storage.objects (id int)');
    sql('alter table storage.objects enable row level security');
    sql('create function public.fn_can_read() returns boolean language sql as $$ select true $$');
    sql('create policy objects_read on storage.objects using (public.fn_can_read())');

    const run = generate();
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain('objects_read');
    expect(run.stdout).not.toMatch(/drop/i);
  });

  it('6e: a change between generation and apply is visible as a different generation', () => {
    const generated = ok(generate());
    sql('create table public.added_later (id int)');
    expect(applyReset(generated).status).toBe(0);
    expect(listObjects()).toMatch(/^table\tadded_later$/m);
    expect(ok(generate())).not.toBe(generated);
  });

  it('6f: an unexpected dependency at apply time rolls the whole reset back', () => {
    const generated = ok(generate());
    const before = listObjects();
    sql('create schema other');
    sql('create view other.v_members as select id from public.household_member');

    const run = applyReset(generated);
    expect(run.status).not.toBe(0);
    expect(fixtureTablesPresent()).toBe('3');
    expect(listObjects()).toBe(before);
    expect(sql('select count(*) from cron.job').trim()).toBe('1');
    expect(sql("select count(*) from pg_trigger where tgrelid = 'auth.users'::regclass and not tgisinternal").trim()).toBe('1');
  });

  it('preview, generator and object list are all read-only reports', () => {
    const text = readFileSync(PREVIEW, 'utf8') + readFileSync(GENERATE, 'utf8') + readFileSync(LIST, 'utf8');
    expect(text).toMatch(/begin transaction read only;/);
    expect(text.match(/begin transaction read only;/g)).toHaveLength(3);
  });
});
