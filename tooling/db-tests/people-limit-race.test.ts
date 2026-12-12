import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';

// S2.1 AC3 (DIP-S2.1 §2, "Concurrency test"): two people added to a household of 4
// at the same moment must end with exactly 5. The limit trigger locks the household
// row, so the second insert waits for the first and then sees 5.
if (!process.env.PGHOST) {
  throw new Error('PGHOST is not set: this test needs the local Supabase stack (see supabase/README.md).');
}

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
}

// psql reading SQL from stdin, with values passed as psql variables (quoted by psql
// with :'name'), never pasted into the SQL text. No shell.
function psql(script: string, vars: Record<string, string>): Promise<Run> {
  const args = ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'];
  for (const [name, value] of Object.entries(vars)) args.push('-v', `${name}=${value}`);
  args.push('-f', '-');
  return new Promise((resolve, reject) => {
    const child = spawn('psql', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(script);
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const household = randomUUID();
const owner = randomUUID();

const setup = `
begin;
set constraints all deferred;
insert into public.households (id, name, owner_person_id, time_zone)
  values (:'household', 'Race Test Home', :'owner', 'UTC');
insert into public.people (id, household_id, display_name, role, sign_in_type)
  values (:'owner', :'household', 'Race Owner', 'parent', 'email');
insert into public.people (household_id, display_name, role, sign_in_type)
  select :'household', 'Race Member ' || g, 'other_adult', 'none' from generate_series(1, 3) g;
commit;
`;

const insertOne = `
begin;
insert into public.people (household_id, display_name, role, sign_in_type)
  values (:'household', :'name', 'other_adult', 'none');
select pg_sleep(:'hold'::double precision);
commit;
`;

const countActive = `
select count(*) from public.people
where household_id = :'household' and status = 'active' and deleted_at is null;
`;

const countLiveBudgets = `
select count(*) from public.budgets
where household_id = :'household' and archived_at is null and deleted_at is null;
`;

afterAll(async () => {
  await psql('delete from public.households where id = :\'household\';', { household });
});

describe('5-person limit under concurrency (S2.1 AC3)', () => {
  it('two parallel inserts into a household of 4 end with exactly 5 active people', async () => {
    const ready = await psql(setup, { household, owner });
    expect(ready.code, ready.stderr).toBe(0);
    expect((await psql(countActive, { household })).stdout.trim()).toBe('4');

    // Session A takes the household lock and holds it for 2 seconds; session B
    // starts 0.5 seconds later and must wait, then see 5 and be refused.
    const sessionA = psql(insertOne, { household, name: 'Race A', hold: '2' });
    await sleep(500);
    const sessionB = psql(insertOne, { household, name: 'Race B', hold: '0' });
    const [a, b] = await Promise.all([sessionA, sessionB]);

    const results = [a, b];
    const succeeded = results.filter((r) => r.code === 0);
    const refused = results.filter((r) => r.code !== 0);
    expect(succeeded).toHaveLength(1);
    expect(refused).toHaveLength(1);
    expect(refused[0]!.stderr).toMatch(/limit_reached/);
    expect((await psql(countActive, { household })).stdout.trim()).toBe('5');
    // S2.2: each person brings a personal budget, so the household ends with 6 live budgets.
    expect((await psql(countLiveBudgets, { household })).stdout.trim()).toBe('6');
  });
});
