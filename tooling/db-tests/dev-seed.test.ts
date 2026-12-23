import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

// Dev test households (supabase/dev-seed/test-households.sql) against the local stack:
// an email account with no person gets a household as its active parent and owner, can
// then save its own idle timeout, and a second run changes nothing. Child addresses,
// anonymous accounts and accounts that already have a person are left alone.
if (!process.env.PGHOST) {
  throw new Error('PGHOST is not set: this test needs the local Supabase stack (see supabase/README.md).');
}

const seedFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../supabase/dev-seed/test-households.sql');

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
}

// psql with values passed as psql variables (quoted by psql with :'name'). No shell.
function psql(input: { script: string } | { file: string }, vars: Record<string, string> = {}, extra: string[] = []): Promise<Run> {
  const args = ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', ...extra];
  for (const [name, value] of Object.entries(vars)) args.push('-v', `${name}=${value}`);
  args.push('-f', 'script' in input ? '-' : input.file);
  return new Promise((resolve, reject) => {
    const child = spawn('psql', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end('script' in input ? input.script : '');
  });
}

async function sql(script: string, vars: Record<string, string> = {}): Promise<string> {
  const run = await psql({ script }, vars);
  if (run.code !== 0) throw new Error(run.stderr);
  return run.stdout.trim();
}

const runSeed = () => psql({ file: seedFile }, {}, ['--single-transaction']);

const ids = {
  fresh: randomUUID(),
  existing: randomUUID(),
  child: randomUUID(),
  anonymous: randomUUID(),
};
const existingHousehold = randomUUID();
const existingPerson = randomUUID();

const createUsers = `
insert into auth.users (id, instance_id, aud, role, email, is_anonymous, created_at, updated_at) values
  (:'fresh', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'seed-fresh@example.invalid', false, now(), now()),
  (:'existing', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'seed-existing@example.invalid', false, now(), now()),
  (:'child', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', :'child' || '@kids.ohh-steward.invalid', false, now(), now()),
  (:'anonymous', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, true, now(), now());
begin;
set constraints all deferred;
insert into steward.households (id, name, owner_person_id, time_zone)
  values (:'household', 'Seed Existing Home', :'person', 'UTC');
insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type)
  values (:'person', :'household', :'existing', 'Seed Existing Owner', 'parent', 'email');
commit;
`;

// One line per account: how many people it has, and for the fresh account its role,
// status and whether it owns its household.
const describeUser = `
select count(*) || ':' || coalesce(string_agg(p.role || '/' || p.status || '/' || (h.owner_person_id = p.id), ','), '')
from steward.people p join steward.households h on h.id = p.household_id
where p.auth_user_id = :'uid';
`;

const saveIdleAs = `
begin;
select set_config('request.jwt.claims', json_build_object('sub', :'uid', 'role', 'authenticated')::text, true);
set local role authenticated;
select steward.set_my_idle_timeout(5);
rollback;
`;

afterAll(async () => {
  await sql(
    `delete from steward.households where id in (select household_id from steward.people where auth_user_id in (:'fresh', :'existing', :'child', :'anonymous'));
     delete from auth.users where id in (:'fresh', :'existing', :'child', :'anonymous');`,
    ids,
  );
});

describe('dev test households seed', () => {
  it('gives an email account with no person a household, once, and leaves the rest alone', async () => {
    await sql(createUsers, { ...ids, household: existingHousehold, person: existingPerson });

    // Before: the fresh account has no person, so saving is refused (what the tablet saw).
    const before = await psql({ script: saveIdleAs }, { uid: ids.fresh });
    expect(before.code).not.toBe(0);
    expect(before.stderr).toMatch(/not_allowed/);

    const first = await runSeed();
    expect(first.code, first.stderr).toBe(0);
    expect(first.stderr).toMatch(/Test households created: [1-9]\d*/);

    expect(await sql(describeUser, { uid: ids.fresh })).toBe('1:parent/active/true');
    expect(await sql(describeUser, { uid: ids.existing })).toBe('1:parent/active/true');
    expect(await sql(`select household_id from steward.people where auth_user_id = :'uid'`, { uid: ids.existing })).toBe(
      existingHousehold,
    );
    expect(await sql(describeUser, { uid: ids.child })).toBe('0:');
    expect(await sql(describeUser, { uid: ids.anonymous })).toBe('0:');
    expect(
      await sql(
        `select h.name || '|' || h.time_zone || '|' || p.display_name || '|' || p.sign_in_type
         from steward.people p join steward.households h on h.id = p.household_id where p.auth_user_id = :'uid'`,
        { uid: ids.fresh },
      ),
    ).toBe('Test household|America/Toronto|Test parent|email');

    // After: the same account can save its own idle timeout.
    const after = await psql({ script: saveIdleAs }, { uid: ids.fresh });
    expect(after.code, after.stderr).toBe(0);
    expect(after.stdout.trim().split('\n').at(-1)).toBe('5');

    // A second run changes nothing.
    const second = await runSeed();
    expect(second.code, second.stderr).toBe(0);
    expect(second.stderr).toMatch(/Test households created: 0\b/);
    expect(await sql(describeUser, { uid: ids.fresh })).toBe('1:parent/active/true');
  });
});
