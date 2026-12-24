import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handleAccountDelete, supabaseAccountDeleteDeps } from '../../apps/web/lib/account-delete';

// S3.4 route tests (DIP-S3.4 D-3, TC-3.4-1 to TC-3.4-5): delete my own account through the route,
// against the local Supabase stack's real Auth server, PostgREST and database. Invented households
// only (DVP §4.2): the guard below refuses anything but the local stack, and every person is made here.
// Keys come from `supabase status -o env` in CI: the local stack's fixed development keys.
const url = process.env.API_URL;
const publishableKey = process.env.PUBLISHABLE_KEY || process.env.ANON_KEY;
const secretKey = process.env.SECRET_KEY || process.env.SERVICE_ROLE_KEY;
if (!url || !publishableKey || !secretKey || !process.env.PGHOST) {
  throw new Error('API_URL, the stack keys and PGHOST must be set: this test needs the local Supabase stack.');
}
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url)) {
  throw new Error('These tests run only against the local stack.');
}

const settings = { url, publishableKey, secretKey };
// STEW-191: Steward's tables and functions are in the steward schema.
const noSession = { db: { schema: 'steward' }, auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const admin = createClient(url, secretKey, noSession);

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
}

// psql reading SQL from stdin, values passed as psql variables (quoted with :'name'). No shell.
function psql(script: string, vars: Record<string, string> = {}): Promise<Run> {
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

async function sql(script: string, vars: Record<string, string> = {}): Promise<string> {
  const run = await psql(script, vars);
  if (run.code !== 0) throw new Error(`psql failed: ${run.stderr}`);
  return run.stdout.trim();
}

const authUsers: string[] = [];
const households: string[] = [];

async function authUser(email: string, password: string): Promise<string> {
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw new Error(`createUser failed: ${error?.code ?? 'no user'}`);
  authUsers.push(data.user.id);
  return data.user.id;
}

interface Adult {
  personId: string;
  email: string;
  password: string;
}

// A household whose owner is a parent with an email sign-in; returns its id, code and owner.
async function household(name: string, ownerName: string): Promise<{ id: string; code: string; owner: Adult }> {
  const id = randomUUID();
  const ownerId = randomUUID();
  const email = `${randomUUID()}@example.invalid`;
  const password = `${randomUUID()}Aa1!`;
  const authId = await authUser(email, password);
  const code = await sql(
    `begin;
     set constraints all deferred;
     insert into steward.households (id, name, owner_person_id, time_zone) values (:'id', :'name', :'owner', 'America/Toronto');
     insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type)
       values (:'owner', :'id', :'auth', :'owner_name', 'parent', 'email');
     commit;
     select login_code from steward.households where id = :'id';`,
    { id, name, owner: ownerId, auth: authId, owner_name: ownerName },
  );
  households.push(id);
  return { id, code, owner: { personId: ownerId, email, password } };
}

async function adultToken(adult: Adult): Promise<string> {
  const client = createClient(url!, publishableKey!, noSession);
  const { data, error } = await client.auth.signInWithPassword({ email: adult.email, password: adult.password });
  if (error || !data.session) throw new Error(`adult sign-in failed: ${error?.code ?? 'no session'}`);
  return data.session.access_token;
}


// An adult with an email sign-in in the household: a parent, an other adult or a grown child.
async function adult(householdId: string, name: string, role: 'parent' | 'other_adult' | 'child'): Promise<Adult & { authId: string }> {
  const email = `${randomUUID()}@example.invalid`;
  const password = `${randomUUID()}Aa1!`;
  const authId = await authUser(email, password);
  const personId = randomUUID();
  await sql(
    `insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type, birth_month)
     values (:'id', :'household', :'auth', :'name', :'role', 'email', case when :'role' = 'child' then date_trunc('month', current_date - interval '20 years')::date end);`,
    { id: personId, household: householdId, auth: authId, name, role },
  );
  return { personId, email, password, authId };
}

async function canSignIn(person: Adult): Promise<boolean> {
  const client = createClient(url!, publishableKey!, noSession);
  const { data, error } = await client.auth.signInWithPassword({ email: person.email, password: person.password });
  return !error && data.session !== null;
}

function deleteRequest(token: string, body: unknown = {}): Request {
  return new Request('http://localhost/api/account/delete', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
}

async function answer(response: Response) {
  const text = await response.text();
  return { status: response.status, json: text ? (JSON.parse(text) as Record<string, unknown>) : null };
}

const personCount = (id: string) => sql(`select count(*) from steward.people where id = :'id';`, { id });
const authCount = (id: string) => sql(`select count(*) from auth.users where id = :'id';`, { id });
const ownerOf = (id: string) => sql(`select owner_person_id from steward.households where id = :'id';`, { id });

// A sign-in that has no person row at all (an invented leftover), with its own token.
async function bareSignIn(): Promise<Adult & { authId: string }> {
  const email = `${randomUUID()}@example.invalid`;
  const password = `${randomUUID()}Aa1!`;
  const authId = await authUser(email, password);
  return { personId: '', email, password, authId };
}

let home: Awaited<ReturnType<typeof household>>;
let other: Awaited<ReturnType<typeof household>>;
let second: Adult & { authId: string };
let kid: Adult & { authId: string };
let aunt: Adult & { authId: string };

beforeAll(async () => {
  home = await household('Delete Route Home', 'Quinn Delete');
  other = await household('Delete Route Other', 'Rory Delete');
  second = await adult(home.id, 'Sky Delete', 'parent');
  kid = await adult(home.id, 'Kai Delete', 'child');
  aunt = await adult(home.id, 'Aunt Delete', 'other_adult');
});

afterAll(async () => {
  for (const id of households) await psql(`delete from steward.households where id = :'id';`, { id });
  for (const id of authUsers) await admin.auth.admin.deleteUser(id);
});

const deps = () => supabaseAccountDeleteDeps(settings);

describe('refusals (TC-3.4-3, TC-3.4-5)', () => {
  it('refuses a body that names whose account to delete, and deletes nothing', async () => {
    const token = await adultToken(home.owner);
    const result = await answer(await handleAccountDelete(deleteRequest(token, { personId: kid.personId }), deps()));
    expect(result).toEqual({ status: 400, json: { error: 'invalid_input' } });
    expect(await personCount(kid.personId)).toBe('1');
    expect(await authCount(kid.authId)).toBe('1');
  });

  it('asks the owner to hand off first, and refuses a child as the new owner', async () => {
    const token = await adultToken(home.owner);
    expect((await answer(await handleAccountDelete(deleteRequest(token), deps()))).json).toEqual({ error: 'hand_off_required' });
    expect((await answer(await handleAccountDelete(deleteRequest(token, { handOffTo: kid.personId }), deps()))).json).toEqual({
      error: 'not_allowed',
    });
    expect(await ownerOf(home.id)).toBe(home.owner.personId);
    expect(await personCount(home.owner.personId)).toBe('1');
  });

  it('refuses the last parent with no new owner to name', async () => {
    const token = await adultToken(other.owner);
    expect((await answer(await handleAccountDelete(deleteRequest(token), deps()))).json).toEqual({ error: 'hand_off_required' });
    expect((await answer(await handleAccountDelete(deleteRequest(token, { handOffTo: second.personId }), deps()))).json).toEqual({
      error: 'not_allowed',
    });
    expect(await personCount(other.owner.personId)).toBe('1');
  });
});

describe('deleting your own account (TC-3.4-1, TC-3.4-4)', () => {
  it('a child deletes their account and sign-in; each parent gets a notice', async () => {
    const token = await adultToken(kid);
    expect((await handleAccountDelete(deleteRequest(token), deps())).status).toBe(204);
    expect(await personCount(kid.personId)).toBe('0');
    expect(await sql(`select count(*) from steward.budgets where owner_person_id = :'id';`, { id: kid.personId })).toBe('0');
    expect(await authCount(kid.authId)).toBe('0');
    expect(await canSignIn(kid)).toBe(false);
    expect(
      await sql(
        `select string_agg(recipient_person_id::text || ':' || (payload ->> 'name'), ',' order by recipient_person_id)
         from steward.notices where household_id = :'id' and kind = 'child_deleted_account';`,
        { id: home.id },
      ),
    ).toBe(
      [home.owner.personId, second.personId]
        .sort()
        .map((id) => `${id}:Kai Delete`)
        .join(','),
    );
  });

  it('an other adult deletes their account and sign-in; no notice', async () => {
    const token = await adultToken(aunt);
    expect((await handleAccountDelete(deleteRequest(token), deps())).status).toBe(204);
    expect(await personCount(aunt.personId)).toBe('0');
    expect(await authCount(aunt.authId)).toBe('0');
    expect(
      await sql(`select count(*) from steward.notices where household_id = :'id' and kind = 'child_deleted_account';`, { id: home.id }),
    ).toBe('2');
  });
});

describe('owner hand-off (TC-3.4-2)', () => {
  it('the owner hands off to the other parent and is deleted with their sign-in', async () => {
    const token = await adultToken(home.owner);
    expect((await handleAccountDelete(deleteRequest(token, { handOffTo: second.personId }), deps())).status).toBe(204);
    expect(await ownerOf(home.id)).toBe(second.personId);
    expect(await personCount(home.owner.personId)).toBe('0');
    expect(await canSignIn(home.owner)).toBe(false);
    expect(
      await sql(`select count(*) from steward.audit_events where household_id = :'id' and kind = 'owner_changed';`, { id: home.id }),
    ).toBe('1');
  });
});

describe('the retry after sign_in_not_deleted (B-2 a, reviewer note 1)', () => {
  it('deletes the caller\'s own leftover sign-in when no person row uses it', async () => {
    const leftover = await bareSignIn();
    const token = await adultToken(leftover);
    expect((await handleAccountDelete(deleteRequest(token), deps())).status).toBe(204);
    expect(await authCount(leftover.authId)).toBe('0');
  });

  it('a removed person can\'t delete their sign-in, and nobody can reach an unrelated leftover sign-in', async () => {
    const unrelated = await bareSignIn();
    const removed = await adult(other.id, 'Rem Delete', 'other_adult');
    const token = await adultToken(removed);
    await sql(`update steward.people set status = 'removed' where id = :'id';`, { id: removed.personId });
    for (const body of [{}, { handOffTo: unrelated.authId }]) {
      const result = await answer(await handleAccountDelete(deleteRequest(token, body), deps()));
      expect(result).toEqual({ status: 403, json: { error: 'not_allowed' } });
    }
    expect(
      (await answer(await handleAccountDelete(deleteRequest(token, { authUserId: unrelated.authId }), deps()))).json,
    ).toEqual({ error: 'invalid_input' });
    expect(await personCount(removed.personId)).toBe('1');
    expect(await authCount(removed.authId)).toBe('1');
    expect(await authCount(unrelated.authId)).toBe('1');
  });
});
