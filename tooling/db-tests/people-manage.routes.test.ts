import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handleKidSignIn, supabaseKidSignInDeps } from '../../apps/web/lib/kid-sign-in';
import { handlePeopleManage, supabasePeopleManageDeps } from '../../apps/web/lib/people-manage';

// S5.5 route tests (DIP-S5.5 D-2): remove, restore and delete for good through the route, against
// the local Supabase stack's real Auth server, PostgREST and database. Invented households only
// (DVP §4.2): the guard below refuses anything but the local stack, and every person is made here.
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

interface Child {
  personId: string;
  authId: string;
  email: string;
}

async function child(householdId: string, name: string, username: string, pin: string): Promise<Child> {
  const email = `${randomUUID()}@kids.ohh-steward.invalid`;
  const authId = await authUser(email, pin);
  const personId = randomUUID();
  await sql(
    `insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type, username, birth_month)
     values (:'id', :'household', :'auth', :'name', 'child', 'username_pin', :'username', date_trunc('month', current_date - interval '11 years')::date);`,
    { id: personId, household: householdId, auth: authId, name, username },
  );
  return { personId, authId, email };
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

function manage(token: string, action: string, personId: string): Request {
  return new Request('http://localhost/api/people/manage', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ action, personId }),
  });
}

function kidSignIn(householdCode: string, username: string, pin: string): Request {
  return new Request('http://localhost/api/auth/kid-sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ householdCode, username, pin }),
  });
}

async function answer(response: Response) {
  const text = await response.text();
  return { status: response.status, json: text ? (JSON.parse(text) as Record<string, unknown>) : null };
}

async function blocked(authId: string): Promise<boolean> {
  return (await sql(`select coalesce(banned_until > now(), false) from auth.users where id = :'id';`, { id: authId })) === 't';
}

const PIN = '604213';
let home: Awaited<ReturnType<typeof household>>;
let other: Awaited<ReturnType<typeof household>>;
let kid: Child;
let aunt: Adult & { authId: string };
let grown: Adult & { authId: string };
let ownerToken = '';

beforeAll(async () => {
  home = await household('Manage Route Home', 'Quinn Route');
  other = await household('Manage Route Other', 'Rory Route');
  kid = await child(home.id, 'Kai Route', 'kai', PIN);
  aunt = await adult(home.id, 'Aunt Route', 'other_adult');
  grown = await adult(home.id, 'Grown Route', 'child');
  ownerToken = await adultToken(home.owner);
});

afterAll(async () => {
  for (const id of households) await psql(`delete from steward.households where id = :'id';`, { id });
  for (const id of authUsers) await admin.auth.admin.deleteUser(id);
});

const deps = () => supabasePeopleManageDeps(settings);

describe('remove through the route (TC-5.5-1)', () => {
  it('refuses another household\'s owner and the person themselves, and changes nothing', async () => {
    const outsider = await adultToken(other.owner);
    expect((await answer(await handlePeopleManage(manage(outsider, 'remove', aunt.personId), deps()))).json).toEqual({ error: 'not_allowed' });
    const own = await adultToken(aunt);
    expect((await answer(await handlePeopleManage(manage(own, 'remove', kid.personId), deps()))).json).toEqual({ error: 'not_allowed' });
    expect(await sql(`select status from steward.people where id = :'id';`, { id: aunt.personId })).toBe('active');
    expect(await blocked(aunt.authId)).toBe(false);
  });

  it('removes a child: the database step, then the sign-in is blocked', async () => {
    expect((await handleKidSignIn(kidSignIn(home.code, 'kai', PIN), supabaseKidSignInDeps(settings))).status).toBe(200);
    expect((await handlePeopleManage(manage(ownerToken, 'remove', kid.personId), deps())).status).toBe(204);
    expect(await sql(`select status from steward.people where id = :'id';`, { id: kid.personId })).toBe('removed');
    expect(await blocked(kid.authId)).toBe(true);
    expect((await handleKidSignIn(kidSignIn(home.code, 'kai', PIN), supabaseKidSignInDeps(settings))).status).toBe(401);
  });

  it('removes an other adult, who then can\'t sign in', async () => {
    expect(await canSignIn(aunt)).toBe(true);
    expect((await handlePeopleManage(manage(ownerToken, 'remove', aunt.personId), deps())).status).toBe(204);
    expect(await blocked(aunt.authId)).toBe(true);
    expect(await canSignIn(aunt)).toBe(false);
  });

  it('repeats only the sign-in step on a retry', async () => {
    await admin.auth.admin.updateUserById(aunt.authId, { ban_duration: 'none' });
    expect(await blocked(aunt.authId)).toBe(false);
    expect((await handlePeopleManage(manage(ownerToken, 'remove', aunt.personId), deps())).status).toBe(204);
    expect(await blocked(aunt.authId)).toBe(true);
    expect(
      await sql(`select count(*) from steward.audit_events where kind = 'person_status_changed' and row_id = :'id';`, { id: aunt.personId }),
    ).toBe('1');
  });
});

describe('restore through the route (TC-5.5-4)', () => {
  it('restores the other adult, who can sign in again', async () => {
    expect((await handlePeopleManage(manage(ownerToken, 'restore', aunt.personId), deps())).status).toBe(204);
    expect(await sql(`select status from steward.people where id = :'id';`, { id: aunt.personId })).toBe('active');
    expect(await blocked(aunt.authId)).toBe(false);
    expect(await canSignIn(aunt)).toBe(true);
  });
});

describe('delete for good through the route (TC-5.5-3)', () => {
  it('refuses a removed child under 18', async () => {
    expect((await answer(await handlePeopleManage(manage(ownerToken, 'delete', kid.personId), deps()))).json).toEqual({ error: 'not_allowed' });
    expect(await sql(`select count(*) from steward.people where id = :'id';`, { id: kid.personId })).toBe('1');
  });

  it('deletes a removed grown child and their sign-in', async () => {
    expect((await handlePeopleManage(manage(ownerToken, 'remove', grown.personId), deps())).status).toBe(204);
    expect((await handlePeopleManage(manage(ownerToken, 'delete', grown.personId), deps())).status).toBe(204);
    expect(await sql(`select count(*) from steward.people where id = :'id';`, { id: grown.personId })).toBe('0');
    expect(await sql(`select count(*) from auth.users where id = :'id';`, { id: grown.authId })).toBe('0');
  });
});
