import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handleKidSignIn, supabaseKidSignInDeps } from '../../apps/web/lib/kid-sign-in';
import {
  handleAddAdult,
  handleFirstPassword,
  handleResetMemberPassword,
  handleUsernameSignIn,
  supabaseMemberLoginDeps,
  type MemberLoginDeps,
} from '../../apps/web/lib/member-logins';

// S3.7 route tests (DIP-S3.7 D-7 and the reviewer's four build notes): the four handlers
// against the local Supabase stack's real Auth server, PostgREST and database. Invented
// households only; everything made here is deleted afterwards.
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

function psql(script: string, vars: Record<string, string> = {}): Promise<{ code: number | null; stdout: string; stderr: string }> {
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

interface EmailAdult {
  personId: string;
  email: string;
  password: string;
}

async function household(name: string, ownerName: string): Promise<{ id: string; code: string; owner: EmailAdult }> {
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

async function emailParent(householdId: string, name: string): Promise<EmailAdult> {
  const email = `${randomUUID()}@example.invalid`;
  const password = `${randomUUID()}Aa1!`;
  const authId = await authUser(email, password);
  const personId = randomUUID();
  await sql(
    `insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type)
     values (:'id', :'household', :'auth', :'name', 'parent', 'email');`,
    { id: personId, household: householdId, auth: authId, name },
  );
  return { personId, email, password };
}

async function child(householdId: string, name: string, username: string, pin: string): Promise<string> {
  const authId = await authUser(`${randomUUID()}@kids.ohh-steward.invalid`, pin);
  const personId = randomUUID();
  await sql(
    `insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type, username, birth_month)
     values (:'id', :'household', :'auth', :'name', 'child', 'username_pin', :'username', date_trunc('month', current_date - interval '11 years')::date);`,
    { id: personId, household: householdId, auth: authId, name, username },
  );
  return personId;
}

async function tokenFor(email: string, password: string): Promise<{ accessToken: string; refreshToken: string }> {
  const client = createClient(url!, publishableKey!, noSession);
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw new Error(`sign-in failed: ${error?.code ?? 'no session'}`);
  return { accessToken: data.session.access_token, refreshToken: data.session.refresh_token };
}

/** What an access token reads through PostgREST: whether my_person and budgets return any row. */
async function reads(accessToken: string): Promise<{ me: boolean; budgets: boolean }> {
  const client = createClient(url!, publishableKey!, { ...noSession, global: { headers: { Authorization: `Bearer ${accessToken}` } } });
  const me = await client.rpc('my_person');
  const budgets = await client.from('budgets').select('id');
  return { me: Array.isArray(me.data) ? me.data.length > 0 : me.data != null, budgets: (budgets.data?.length ?? 0) > 0 };
}

function counted(): { deps: MemberLoginDeps; authCalls: () => number } {
  const real = supabaseMemberLoginDeps(settings);
  let calls = 0;
  return {
    deps: { ...real, signIn: (email, secret) => ((calls += 1), real.signIn(email, secret)) },
    authCalls: () => calls,
  };
}

function post(path: string, body: unknown, token?: string): Request {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
}

// Every response body of this file, checked at the end for secrets and hidden addresses (note 4).
const bodies: string[] = [];
const secrets: string[] = [];

async function answer(response: Response) {
  const text = await response.text();
  bodies.push(text);
  return { status: response.status, text, json: text ? (JSON.parse(text) as Record<string, unknown>) : null };
}

const signIn = (code: string, username: string, secret: string) =>
  post('/api/auth/username-sign-in', { householdCode: code, username, secret });
const firstPassword = (code: string, username: string, temporaryPassword: string, newPassword: string, email?: string) =>
  post('/api/auth/first-password', { householdCode: code, username, temporaryPassword, newPassword, ...(email ? { email } : {}) });

const NEW_PASSWORD = 'river-lantern-42!';
const NEXT_PASSWORD = 'harbour-maple-77!';
// example.com (RFC 2606): the route refuses any .invalid address, which keeps the hidden domains out.
const AUNTIE_EMAIL = `${randomUUID()}@example.com`;
let a: Awaited<ReturnType<typeof household>>;
let b: Awaited<ReturnType<typeof household>>;
let blake: EmailAdult;
let auntieId = '';
let auntieAuth = '';
let temporary = '';
let directSession = { accessToken: '', refreshToken: '' };
let ownSession = { accessToken: '', refreshToken: '' };

beforeAll(async () => {
  a = await household('Logins Test A', 'Avery Logins');
  b = await household('Logins Test B', 'Morgan Logins');
  blake = await emailParent(a.id, 'Blake Logins');
  await child(a.id, 'Sam Logins', 'sam_logins', '042917');
});

afterAll(async () => {
  for (const id of households) await psql(`delete from steward.households where id = :'id';`, { id });
  for (const id of authUsers) await admin.auth.admin.deleteUser(id);
});

describe('a parent adds an adult (D-4)', () => {
  it('makes the login and shows the code, username and temporary password once', async () => {
    const owner = await tokenFor(a.owner.email, a.owner.password);
    const result = await answer(await handleAddAdult(
      post('/api/people/add-adult', { displayName: 'Test Auntie', role: 'other_adult', username: 'Test_Auntie' }, owner.accessToken),
      supabaseMemberLoginDeps(settings),
    ));
    expect(result.status).toBe(200);
    expect(Object.keys(result.json!).sort()).toEqual(['householdCode', 'temporaryPassword', 'username']);
    expect(result.json!.householdCode).toBe(a.code);
    expect(result.json!.username).toBe('test_auntie');
    temporary = String(result.json!.temporaryPassword);
    expect(temporary).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{10}$/);
    secrets.push(temporary);

    const row = await sql(
      `select p.id || '|' || p.auth_user_id || '|' || p.sign_in_type || '|' || (t.person_id is not null) || '|' || u.email
       from steward.people p join auth.users u on u.id = p.auth_user_id
       left join private.temporary_passwords t on t.person_id = p.id
       where p.household_id = :'h' and p.username = 'test_auntie';`,
      { h: a.id },
    );
    const [id, authId, type, hasTemp, email] = row.split('|');
    auntieId = id!;
    auntieAuth = authId!;
    authUsers.push(auntieAuth);
    expect([type, hasTemp]).toEqual(['username_password', 'true']);
    expect(email).toMatch(/@members\.ohh-steward\.invalid$/);
    expect(await sql(`select encrypted_password from auth.users where id = :'id';`, { id: auntieAuth })).not.toContain(temporary);
  });

  it('lets a second parent add an adult too (B-2) and refuses a child and another household', async () => {
    const second = await tokenFor(blake.email, blake.password);
    // The household already has 2 parents (Avery and Blake), so the new adult is an other adult (STEW-161).
    const made = await answer(await handleAddAdult(
      post('/api/people/add-adult', { displayName: 'Test Uncle', role: 'other_adult', username: 'test_uncle' }, second.accessToken),
      supabaseMemberLoginDeps(settings),
    ));
    expect(made.status).toBe(200);
    secrets.push(String(made.json!.temporaryPassword));
    const madeAuth = await sql(`select auth_user_id from steward.people where household_id = :'h' and username = 'test_uncle';`, { h: a.id });
    authUsers.push(madeAuth);
    const taken = await answer(await handleAddAdult(
      post('/api/people/add-adult', { displayName: 'Other', role: 'parent', username: 'sam_logins' }, second.accessToken),
      supabaseMemberLoginDeps(settings),
    ));
    expect([taken.status, taken.json]).toEqual([409, { error: 'username_taken' }]);
    const before = await sql(`select count(*) from auth.users where email like '%@members.ohh-steward.invalid';`);
    const full = await answer(await handleAddAdult(
      post('/api/people/add-adult', { displayName: 'Third Parent', role: 'parent', username: 'third_one' }, second.accessToken),
      supabaseMemberLoginDeps(settings),
    ));
    expect(full.status).toBe(409);
    expect(full.json).toEqual({ error: 'limit_reached', hint: 'A family can have 2 parents' });
    expect(await sql(`select count(*) from auth.users where email like '%@members.ohh-steward.invalid';`)).toBe(before);
  });
});

describe('a temporary password gives no session (D-2; build notes 1 and 2)', () => {
  it('answers 409 through the route and leaves no session behind', async () => {
    const result = await answer(await handleUsernameSignIn(signIn(a.code, 'test_auntie', temporary), supabaseMemberLoginDeps(settings)));
    expect([result.status, result.json]).toEqual([409, { error: 'password_change_required' }]);
    expect(await sql(`select count(*) from auth.sessions where user_id = :'id';`, { id: auntieAuth })).toBe('0');
  });

  it('a session made any other way reads nothing', async () => {
    const email = await sql(`select email from auth.users where id = :'id';`, { id: auntieAuth });
    directSession = await tokenFor(email, temporary);
    expect(await reads(directSession.accessToken)).toEqual({ me: false, budgets: false });
  });
});

describe('setting their own password (D-4; build note 1)', () => {
  it('refuses a wrong temporary password', async () => {
    const result = await answer(await handleFirstPassword(firstPassword(a.code, 'test_auntie', 'ABCDEFGH23', NEW_PASSWORD), supabaseMemberLoginDeps(settings)));
    expect([result.status, result.json]).toEqual([401, { error: 'wrong_credentials' }]);
  });

  it('sets it, signs in fresh, and the earlier session still reads nothing', async () => {
    const result = await answer(await handleFirstPassword(firstPassword(a.code, 'test_auntie', temporary.toLowerCase(), NEW_PASSWORD), supabaseMemberLoginDeps(settings)));
    expect(result.status).toBe(200);
    expect(Object.keys(result.json!).sort()).toEqual(['accessToken', 'expiresAt', 'refreshToken']);
    ownSession = { accessToken: String(result.json!.accessToken), refreshToken: String(result.json!.refreshToken) };
    secrets.push(NEW_PASSWORD);
    expect(await reads(ownSession.accessToken)).toEqual({ me: true, budgets: true });
    expect(await reads(directSession.accessToken)).toEqual({ me: false, budgets: false });
    const refreshed = await createClient(url!, publishableKey!, noSession).auth.refreshSession({ refresh_token: directSession.refreshToken });
    expect(refreshed.data.session).toBeNull();
    expect(await sql(`select count(*) from private.temporary_passwords where person_id = :'id';`, { id: auntieId })).toBe('0');
    expect(await sql(`select after::text from steward.audit_events where kind = 'password_set' and row_id = :'id';`, { id: auntieId }))
      .toBe('{"password": "set"}');
  });

  it('the temporary password no longer works and the new one does', async () => {
    expect((await answer(await handleUsernameSignIn(signIn(a.code, 'test_auntie', temporary), supabaseMemberLoginDeps(settings)))).status).toBe(401);
    const result = await answer(await handleUsernameSignIn(signIn(a.code, 'test_auntie', NEW_PASSWORD), supabaseMemberLoginDeps(settings)));
    expect(result.status).toBe(200);
    ownSession = { accessToken: String(result.json!.accessToken), refreshToken: String(result.json!.refreshToken) };
  });
});

describe('the owner resets an adult password (B-2; build note 1)', () => {
  it('refuses a second parent and the adult themselves', async () => {
    const second = await tokenFor(blake.email, blake.password);
    for (const token of [second.accessToken, ownSession.accessToken]) {
      const result = await answer(await handleResetMemberPassword(post('/api/people/reset-password', { personId: auntieId }, token), supabaseMemberLoginDeps(settings)));
      expect([result.status, result.json]).toEqual([403, { error: 'not_allowed' }]);
    }
  });

  it('gives a new temporary password, and the session from before reads nothing', async () => {
    const owner = await tokenFor(a.owner.email, a.owner.password);
    const result = await answer(await handleResetMemberPassword(post('/api/people/reset-password', { personId: auntieId }, owner.accessToken), supabaseMemberLoginDeps(settings)));
    expect(result.status).toBe(200);
    expect(result.json!.username).toBe('test_auntie');
    temporary = String(result.json!.temporaryPassword);
    secrets.push(temporary);
    expect(await reads(ownSession.accessToken)).toEqual({ me: false, budgets: false });
    expect(await sql(`select count(*) from auth.sessions where user_id = :'id';`, { id: auntieAuth })).toBe('0');
    expect((await answer(await handleUsernameSignIn(signIn(a.code, 'test_auntie', NEW_PASSWORD), supabaseMemberLoginDeps(settings)))).status).toBe(401);
    const again = await answer(await handleUsernameSignIn(signIn(a.code, 'test_auntie', temporary), supabaseMemberLoginDeps(settings)));
    expect(again.json).toEqual({ error: 'password_change_required' });
    expect(await sql(`select actor_person_id || '|' || after::text from steward.audit_events where kind = 'password_reset' and row_id = :'id';`, { id: auntieId }))
      .toBe(`${a.owner.personId}|{"password": "reset"}`);
  });

  it('a given email becomes the sign-in email (B-5) and is never echoed', async () => {
    const result = await answer(await handleFirstPassword(firstPassword(a.code, 'test_auntie', temporary, NEXT_PASSWORD, AUNTIE_EMAIL.toUpperCase()), supabaseMemberLoginDeps(settings)));
    expect(result.status).toBe(200);
    secrets.push(NEXT_PASSWORD, AUNTIE_EMAIL);
    expect(await sql(`select email from auth.users where id = :'id';`, { id: auntieAuth })).toBe(AUNTIE_EMAIL);
    expect(await reads((await tokenFor(AUNTIE_EMAIL, NEXT_PASSWORD)).accessToken)).toEqual({ me: true, budgets: true });
    expect((await answer(await handleUsernameSignIn(signIn(a.code, 'test_auntie', NEXT_PASSWORD), supabaseMemberLoginDeps(settings)))).status).toBe(200);
  });
});

describe('one count for both routes (build note 3)', () => {
  it('stops at five when the PIN route and the username route alternate', async () => {
    const kid = supabaseKidSignInDeps(settings);
    const member = counted();
    const statuses: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const response = i % 2 === 0
        ? await handleKidSignIn(post('/api/auth/kid-sign-in', { householdCode: a.code, username: 'sam_logins', pin: '000000' }), kid)
        : await handleUsernameSignIn(signIn(a.code, 'sam_logins', '000000'), member.deps);
      statuses.push((await answer(response)).status);
    }
    const fifth = await answer(await handleUsernameSignIn(signIn(a.code, 'sam_logins', '000000'), member.deps));
    expect(statuses).toEqual([401, 401, 401, 401]);
    expect([fifth.status, fifth.json!.error]).toEqual([429, 'paused']);
    const sixth = await answer(await handleUsernameSignIn(signIn(a.code, 'sam_logins', '042917'), member.deps));
    expect(sixth.status).toBe(429);
    expect(member.authCalls()).toBe(3);
  });

  it('stops at five when sign-in and first-password alternate for an adult', async () => {
    await sql(`delete from private.sign_in_attempts where person_id = :'id';`, { id: auntieId });
    const member = counted();
    const statuses: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const response = i % 2 === 0
        ? await handleUsernameSignIn(signIn(a.code, 'test_auntie', 'wrong-password'), member.deps)
        : await handleFirstPassword(firstPassword(a.code, 'test_auntie', 'ABCDEFGH23', 'another-one-1!'), member.deps);
      statuses.push((await answer(response)).status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 429]);
    expect((await answer(await handleUsernameSignIn(signIn(a.code, 'test_auntie', NEXT_PASSWORD), member.deps))).status).toBe(429);
    expect(member.authCalls()).toBe(5);
  });

  it('lets exactly five of eight parallel wrong tries reach Auth', async () => {
    await sql(`delete from private.sign_in_attempts where person_id = :'id';`, { id: auntieId });
    const member = counted();
    const results = await Promise.all(
      Array.from({ length: 8 }, () => handleUsernameSignIn(signIn(a.code, 'test_auntie', 'wrong-password'), member.deps)),
    );
    expect(member.authCalls()).toBe(5);
    expect(results.map((r) => r.status).sort()).toEqual([401, 401, 401, 401, 429, 429, 429, 429]);
    for (const r of results) bodies.push(await r.text());
  });

  it('another household\'s code finds nobody', async () => {
    const result = await answer(await handleUsernameSignIn(signIn(b.code, 'test_auntie', NEXT_PASSWORD), supabaseMemberLoginDeps(settings)));
    expect([result.status, result.json]).toEqual([401, { error: 'wrong_credentials' }]);
  });
});

describe('no secrets anywhere (build note 4)', () => {
  it('no error body holds a password, the hidden address or the Auth user', async () => {
    for (const text of bodies) {
      expect(text).not.toContain('ohh-steward.invalid');
      expect(text).not.toContain(auntieAuth);
    }
    const errors = bodies.filter((text) => text.includes('"error"'));
    expect(errors.length).toBeGreaterThan(10);
    for (const text of errors) for (const secret of secrets) expect(text).not.toContain(secret);
  });

  it('no history row holds a password, the hidden address or the email', async () => {
    const history = await sql(
      `select coalesce(string_agg(coalesce(before::text, '') || coalesce(after::text, ''), ' '), '') from steward.audit_events where household_id = :'h';`,
      { h: a.id },
    );
    for (const secret of [...secrets, 'ohh-steward.invalid']) expect(history).not.toContain(secret);
  });
});
