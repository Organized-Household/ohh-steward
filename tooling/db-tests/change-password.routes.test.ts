import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handleChangePassword, supabaseChangePasswordDeps } from '../../apps/web/lib/change-password';

// STEW-164 route tests (DIP-STEW-164 D-9, plus the reviewer's two: another session's refresh
// token is refused after the change, and the session made to check the current secret is gone).
// The handler runs against the local Supabase stack's real Auth server, PostgREST and database.
// Invented households only; everything made here is deleted afterwards.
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

interface Member {
  personId: string;
  authId: string;
  email: string;
  secret: string;
}

async function authUser(email: string, password: string): Promise<string> {
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw new Error(`createUser failed: ${error?.code ?? 'no user'}`);
  authUsers.push(data.user.id);
  return data.user.id;
}

async function household(name: string, ownerName: string): Promise<{ id: string; owner: Member }> {
  const id = randomUUID();
  const ownerId = randomUUID();
  const email = `${randomUUID()}@example.invalid`;
  const secret = `${randomUUID()}Aa1!`;
  const authId = await authUser(email, secret);
  await sql(
    `begin;
     set constraints all deferred;
     insert into steward.households (id, name, owner_person_id, time_zone) values (:'id', :'name', :'owner', 'America/Toronto');
     insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type)
       values (:'owner', :'id', :'auth', :'owner_name', 'parent', 'email');
     commit;`,
    { id, name, owner: ownerId, auth: authId, owner_name: ownerName },
  );
  households.push(id);
  return { id, owner: { personId: ownerId, authId, email, secret } };
}

async function member(householdId: string, name: string, role: 'child' | 'other_adult', username: string,
                      secret: string): Promise<Member> {
  const domain = role === 'child' ? 'kids.ohh-steward.invalid' : 'members.ohh-steward.invalid';
  const email = `${randomUUID()}@${domain}`;
  const authId = await authUser(email, secret);
  const personId = randomUUID();
  await sql(
    `insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type, username, birth_month)
     values (:'id', :'household', :'auth', :'name', :'role', :'type', :'username',
             case when :'role' = 'child' then date_trunc('month', current_date - interval '11 years')::date end);`,
    { id: personId, household: householdId, auth: authId, name, role, username,
      type: role === 'child' ? 'username_pin' : 'username_password' },
  );
  return { personId, authId, email, secret };
}

interface Session { accessToken: string; refreshToken: string }

async function signIn(email: string, password: string): Promise<{ ok: true; session: Session } | { ok: false; code?: string }> {
  const client = createClient(url!, publishableKey!, noSession);
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.session) return { ok: false, code: error?.code };
  return { ok: true, session: { accessToken: data.session.access_token, refreshToken: data.session.refresh_token } };
}

async function session(m: Member): Promise<Session> {
  const result = await signIn(m.email, m.secret);
  if (!result.ok) throw new Error(`sign-in failed: ${result.code ?? 'no session'}`);
  return result.session;
}

/** Whether an access token still reads the caller's own person through PostgREST. */
async function reads(accessToken: string): Promise<boolean> {
  const client = createClient(url!, publishableKey!, { ...noSession, global: { headers: { Authorization: `Bearer ${accessToken}` } } });
  const me = await client.rpc('my_person');
  return Array.isArray(me.data) && me.data.length > 0;
}

async function refreshes(refreshToken: string): Promise<boolean> {
  const client = createClient(url!, publishableKey!, noSession);
  const { data, error } = await client.auth.refreshSession({ refresh_token: refreshToken });
  return !error && data.session !== null;
}

const sessionCount = (authId: string) => sql(`select count(*) from auth.sessions where user_id = :'u';`, { u: authId });

const bodies: string[] = [];
const secrets: string[] = [];

async function change(token: string, currentSecret: string, newSecret: string) {
  const response = await handleChangePassword(
    new Request('http://localhost/api/auth/change-password', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ currentSecret, newSecret }),
    }),
    supabaseChangePasswordDeps(settings),
  );
  const text = await response.text();
  bodies.push(text);
  return { status: response.status, json: text ? (JSON.parse(text) as Record<string, unknown>) : null };
}

let a: Awaited<ReturnType<typeof household>>;
let casey: Member;
let sam: Member;

beforeAll(async () => {
  a = await household('Change Test A', 'Avery Change');
  casey = await member(a.id, 'Casey Change', 'other_adult', 'casey_change', 'harbour-maple-77!');
  sam = await member(a.id, 'Sam Change', 'child', 'sam_change', '042917');
  secrets.push(a.owner.secret, casey.secret, sam.secret);
});

afterAll(async () => {
  for (const id of households) await psql(`delete from steward.households where id = :'id';`, { id });
  for (const id of authUsers) await admin.auth.admin.deleteUser(id);
});

describe('an email owner changes their password (D-3, D-5)', () => {
  it('keeps this phone signed in and signs out every other session', async () => {
    const phone = await session(a.owner);
    const tablet = await session(a.owner);
    expect(await sessionCount(a.owner.authId)).toBe('2');

    const next = `${randomUUID()}Bb2?`;
    secrets.push(next);
    expect(await change(phone.accessToken, a.owner.secret, next)).toEqual({ status: 200, json: { ok: true } });

    // Only the phone's session is left: the tablet's and the one made to check the current password are gone.
    expect(await sessionCount(a.owner.authId)).toBe('1');
    expect(await reads(phone.accessToken)).toBe(true);
    expect(await reads(tablet.accessToken)).toBe(false);
    expect(await refreshes(tablet.refreshToken)).toBe(false);
    expect(await refreshes(phone.refreshToken)).toBe(true);

    expect((await signIn(a.owner.email, a.owner.secret)).ok).toBe(false);
    expect((await signIn(a.owner.email, next)).ok).toBe(true);
    a.owner.secret = next;

    const history = await sql(
      `select actor_person_id || '|' || after::text from steward.audit_events where kind = 'password_set' and row_id = :'p';`,
      { p: a.owner.personId },
    );
    expect(history).toBe(`${a.owner.personId}|{"password": "changed"}`);
  });

  it('leaves no check session behind when the current password is right but the new one is refused', async () => {
    const phone = await session(a.owner);
    const before = await sessionCount(a.owner.authId);
    expect((await change(phone.accessToken, a.owner.secret, 'x')).json).toEqual({ error: 'weak_password' });
    expect(await sessionCount(a.owner.authId)).toBe(before);
    expect(await reads(phone.accessToken)).toBe(true);
  });
});

describe('a username adult and a child (B-1)', () => {
  it('lets an adult with a username change their password', async () => {
    const phone = await session(casey);
    const other = await session(casey);
    const next = 'lantern-river-88!';
    secrets.push(next);
    expect((await change(phone.accessToken, casey.secret, next)).status).toBe(200);
    expect(await reads(phone.accessToken)).toBe(true);
    expect(await reads(other.accessToken)).toBe(false);
    expect(await refreshes(other.refreshToken)).toBe(false);
    expect((await signIn(casey.email, next)).ok).toBe(true);
    casey.secret = next;
  });

  it('lets a child change their PIN, and only to 6 digits', async () => {
    const phone = await session(sam);
    expect((await change(phone.accessToken, sam.secret, '12345a')).json).toEqual({ error: 'invalid_input' });
    expect((await change(phone.accessToken, sam.secret, '204917')).status).toBe(200);
    expect(await reads(phone.accessToken)).toBe(true);
    expect((await signIn(sam.email, sam.secret)).ok).toBe(false);
    expect((await signIn(sam.email, '204917')).ok).toBe(true);
    const history = await sql(`select after::text from steward.audit_events where kind = 'password_set' and row_id = :'p';`, { p: sam.personId });
    expect(history).toBe('{"pin": "changed"}');
    sam.secret = '204917';
  });
});

describe('wrong current secret (D-2)', () => {
  it('counts every try and pauses at the fifth', async () => {
    await sql(`delete from private.sign_in_attempts where person_id = :'p';`, { p: a.owner.personId });
    const phone = await session(a.owner);
    for (let i = 1; i <= 4; i += 1) {
      expect(await change(phone.accessToken, `wrong-${i}`, 'new-secret-9!')).toEqual({ status: 401, json: { error: 'wrong_current' } });
    }
    const fifth = await change(phone.accessToken, 'wrong-5', 'new-secret-9!');
    expect(fifth.status).toBe(429);
    expect(fifth.json!.error).toBe('paused');
    // Even the right password waits out the pause.
    expect((await change(phone.accessToken, a.owner.secret, 'new-secret-9!')).status).toBe(429);
    expect((await signIn(a.owner.email, a.owner.secret)).ok).toBe(true);
    await sql(`delete from private.sign_in_attempts where person_id = :'p';`, { p: a.owner.personId });
  });

  it('refuses a token from a session that was ended', async () => {
    const phone = await session(casey);
    await admin.auth.admin.signOut(phone.accessToken, 'local');
    const result = await change(phone.accessToken, casey.secret, 'another-one-5!');
    expect(result.status).toBe(401);
  });
});

describe('nothing secret leaves the route (D-3)', () => {
  it('never sends back a password, PIN or address', () => {
    for (const body of bodies) {
      expect(body).not.toContain('ohh-steward.invalid');
      expect(body).not.toContain('@example.invalid');
      for (const secret of secrets) expect(body).not.toContain(secret);
    }
  });
});
