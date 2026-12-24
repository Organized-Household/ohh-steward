import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handleKidSignIn, supabaseKidSignInDeps, type KidSignInDeps } from '../../apps/web/lib/kid-sign-in';
import { handleResetPin, supabaseResetPinDeps } from '../../apps/web/lib/reset-pin';

// S3.2 route tests (DIP-S3.2 §6, D-10, D-13): the two handlers against the local Supabase
// stack's real Auth server, PostgREST and database. Children get hidden addresses at
// @kids.ohh-steward.invalid through the admin API (TR-2 on the same Auth software).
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

// The real deps, with a count of the calls that reach Supabase Auth's password check.
function countedDeps(): { deps: KidSignInDeps; authCalls: () => number } {
  const real = supabaseKidSignInDeps(settings);
  let calls = 0;
  return {
    deps: {
      ...real,
      signIn: (email, pin) => {
        calls += 1;
        return real.signIn(email, pin);
      },
    },
    authCalls: () => calls,
  };
}

function signInRequest(householdCode: string, username: string, pin: string): Request {
  return new Request('http://localhost/api/auth/kid-sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ householdCode, username, pin }),
  });
}

function resetRequest(token: string, personId: string, pin: string): Request {
  return new Request('http://localhost/api/auth/reset-pin', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ personId, pin }),
  });
}

async function answer(response: Response) {
  const text = await response.text();
  return { status: response.status, text, json: text ? (JSON.parse(text) as Record<string, unknown>) : null };
}

const PIN = '042917';
const NEW_PIN = '553100';
let a: Awaited<ReturnType<typeof household>>;
let b: Awaited<ReturnType<typeof household>>;
let sam: Child;
let samB: Child;
let lee: Child;
let kit: Child;
let samSession: { accessToken: string; refreshToken: string };
let samTokenAfterReset = '';
let wrongPinText = '';

beforeAll(async () => {
  a = await household('Route Test A', 'Avery Route');
  b = await household('Route Test B', 'Morgan Route');
  sam = await child(a.id, 'Sam Route', 'sam', PIN);
  lee = await child(a.id, 'Lee Route', 'lee', '314159');
  kit = await child(a.id, 'Kit Route', 'kit', '271828');
  samB = await child(b.id, 'Sam B Route', 'sam', '222222');
});

afterAll(async () => {
  for (const id of households) await psql(`delete from steward.households where id = :'id';`, { id });
  for (const id of authUsers) await admin.auth.admin.deleteUser(id);
});

describe('child sign-in through the route (TC-3.2-1, TC-3.2-5)', () => {
  it('signs a child in with a spaced, lower-case code and a username in capitals', async () => {
    const spaced = `${a.code.slice(0, 3).toLowerCase()} ${a.code.slice(3).toLowerCase()}`;
    const result = await answer(await handleKidSignIn(signInRequest(spaced, ' SAM ', PIN), countedDeps().deps));
    expect(result.status).toBe(200);
    expect(Object.keys(result.json!).sort()).toEqual(['accessToken', 'expiresAt', 'refreshToken']);
    // AC5: no PIN, hidden address, person id or user object in the answer.
    expect(result.text).not.toContain(PIN);
    expect(result.text).not.toContain('kids.ohh-steward.invalid');
    expect(result.text).not.toContain(sam.personId);
    expect(result.text).not.toContain('"user"');
    samSession = { accessToken: String(result.json!.accessToken), refreshToken: String(result.json!.refreshToken) };
  });

  it('gives a session that works, as the child, on a client like the phone', async () => {
    const phone = createClient(url, publishableKey, noSession);
    const { error } = await phone.auth.setSession({ access_token: samSession.accessToken, refresh_token: samSession.refreshToken });
    expect(error).toBeNull();
    const { data } = await phone.auth.getUser();
    expect(data.user?.id).toBe(sam.authId);
  });

  it('sets first_signed_in_at on the first sign-in and keeps it on the second', async () => {
    const first = await sql(`select first_signed_in_at from steward.people where id = :'id';`, { id: sam.personId });
    expect(first).not.toBe('');
    expect((await handleKidSignIn(signInRequest(a.code, 'sam', PIN), countedDeps().deps)).status).toBe(200);
    expect(await sql(`select first_signed_in_at from steward.people where id = :'id';`, { id: sam.personId })).toBe(first);
  });

  it('keeps the PIN only as Auth\'s hash', async () => {
    const hash = await sql(`select encrypted_password from auth.users where id = :'id';`, { id: sam.authId });
    expect(hash).not.toBe(PIN);
    expect(hash).not.toContain(PIN);
    expect(hash).toMatch(/^\$2[aby]?\$/);
  });
});

describe('wrong credentials and households (TC-3.2-3, D-3)', () => {
  it('signs b\'s sam in only with b\'s code, never with a\'s', async () => {
    const counted = countedDeps();
    const wrong = await answer(await handleKidSignIn(signInRequest(a.code, 'sam', '222222'), counted.deps));
    expect(wrong.status).toBe(401);
    wrongPinText = wrong.text;
    expect((await handleKidSignIn(signInRequest(b.code, 'sam', '222222'), counted.deps)).status).toBe(200);
    expect(samB.personId).not.toBe(sam.personId);
  });

  it('answers an unknown household and an unknown username exactly like a wrong PIN, without asking Auth', async () => {
    const counted = countedDeps();
    const unknownCode = [...'23456789ABCDEFGHJKMNPQRSTUVWXYZ'].find((c) => !a.code.startsWith(c) && !b.code.startsWith(c))!.repeat(6);
    const unknownHousehold = await answer(await handleKidSignIn(signInRequest(unknownCode, 'sam', PIN), counted.deps));
    const unknownUser = await answer(await handleKidSignIn(signInRequest(a.code, 'nobody', PIN), counted.deps));
    expect(unknownHousehold).toEqual({ status: 401, text: wrongPinText, json: { error: 'wrong_credentials' } });
    expect(unknownUser).toEqual({ status: 401, text: wrongPinText, json: { error: 'wrong_credentials' } });
    expect(counted.authCalls()).toBe(0);
  });
});

describe('pause after five wrong PINs (TC-3.2-4)', () => {
  it('answers 401 four times, then paused with a time 15 minutes on', async () => {
    const counted = countedDeps();
    for (let i = 0; i < 4; i += 1) {
      expect((await handleKidSignIn(signInRequest(a.code, 'lee', '000000'), counted.deps)).status).toBe(401);
    }
    const fifth = await answer(await handleKidSignIn(signInRequest(a.code, 'lee', '000000'), counted.deps));
    expect(fifth.status).toBe(429);
    expect(fifth.json!.error).toBe('paused');
    const minutes = (Date.parse(String(fifth.json!.pausedUntil)) - Date.now()) / 60000;
    expect(minutes).toBeGreaterThan(14);
    expect(minutes).toBeLessThanOrEqual(15.1);
    expect(counted.authCalls()).toBe(5);
  });

  it('refuses even the right PIN during the pause, without asking Auth', async () => {
    const counted = countedDeps();
    const result = await answer(await handleKidSignIn(signInRequest(a.code, 'lee', '314159'), counted.deps));
    expect(result.status).toBe(429);
    expect(result.json!.error).toBe('paused');
    expect(counted.authCalls()).toBe(0);
  });

  it('counts from one again once the pause has ended', async () => {
    await sql(
      `update private.sign_in_attempts set paused_until = now() - interval '1 second', window_started_at = now() - interval '16 minutes'
       where person_id = :'id';`,
      { id: lee.personId },
    );
    expect((await handleKidSignIn(signInRequest(a.code, 'lee', '000000'), countedDeps().deps)).status).toBe(401);
    expect(await sql(`select failed_count from private.sign_in_attempts where person_id = :'id';`, { id: lee.personId })).toBe('1');
  });

  it('signs in when the right PIN is the fifth try, and clears the count', async () => {
    await sql(`update private.sign_in_attempts set failed_count = 4, window_started_at = now() where person_id = :'id';`, {
      id: lee.personId,
    });
    expect((await handleKidSignIn(signInRequest(a.code, 'lee', '314159'), countedDeps().deps)).status).toBe(200);
    expect(await sql(`select count(*) from private.sign_in_attempts where person_id = :'id';`, { id: lee.personId })).toBe('0');
  });

  it('lets exactly five of eight parallel wrong PINs reach Auth', async () => {
    const counted = countedDeps();
    const results = await Promise.all(
      Array.from({ length: 8 }, () => handleKidSignIn(signInRequest(a.code, 'kit', '000000'), counted.deps)),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(counted.authCalls()).toBe(5);
    expect(statuses).toEqual([401, 401, 401, 401, 429, 429, 429, 429]);
  });
});

describe('PIN reset by a parent (TC-3.2-2, D-7)', () => {
  it('changes the PIN at once and records it, without the PIN', async () => {
    const token = await adultToken(a.owner);
    const reset = await answer(await handleResetPin(resetRequest(token, sam.personId, NEW_PIN), supabaseResetPinDeps(settings)));
    expect(reset.status).toBe(204);
    expect((await handleKidSignIn(signInRequest(a.code, 'sam', PIN), countedDeps().deps)).status).toBe(401);
    const fresh = await answer(await handleKidSignIn(signInRequest(a.code, 'sam', NEW_PIN), countedDeps().deps));
    expect(fresh.status).toBe(200);
    // The child's session from before the reset no longer counts (Auth ends sessions on a password
    // change), so the child's own checks below use this new one.
    samTokenAfterReset = String(fresh.json!.accessToken);

    const rows = await sql(
      `select actor_person_id || '|' || table_name || '|' || coalesce(before::text, 'null') || '|' || after::text
       from steward.audit_events where kind = 'pin_reset' and row_id = :'id';`,
      { id: sam.personId },
    );
    expect(rows).toBe(`${a.owner.personId}|people|null|{"pin": "reset"}`);

    const parent = createClient(url, publishableKey, { ...noSession, global: { headers: { Authorization: `Bearer ${token}` } } });
    const seenByParent = await parent.from('audit_events').select('id').eq('kind', 'pin_reset');
    expect(seenByParent.error).toBeNull();
    expect(seenByParent.data).toHaveLength(1);

    const phone = createClient(url, publishableKey, { ...noSession, global: { headers: { Authorization: `Bearer ${samTokenAfterReset}` } } });
    const seenByChild = await phone.from('audit_events').select('id').eq('kind', 'pin_reset');
    expect(seenByChild.error).toBeNull();
    expect(seenByChild.data).toHaveLength(0);
  });

  it('refuses another household\'s parent and the child, and an unknown token', async () => {
    const deps = supabaseResetPinDeps(settings);
    const other = await adultToken(b.owner);
    expect((await answer(await handleResetPin(resetRequest(other, sam.personId, '999000'), deps))).json).toEqual({ error: 'not_allowed' });
    expect((await answer(await handleResetPin(resetRequest(samTokenAfterReset, sam.personId, '999000'), deps))).json).toEqual({
      error: 'not_allowed',
    });
    expect((await answer(await handleResetPin(resetRequest('not-a-token', sam.personId, '999000'), deps))).json).toEqual({
      error: 'not_signed_in',
    });
    expect(await sql(`select count(*) from steward.audit_events where kind = 'pin_reset' and row_id = :'id';`, { id: sam.personId })).toBe('1');
  });

  it('ends a pause, so the new PIN works at once', async () => {
    await sql(
      `insert into private.sign_in_attempts (person_id, failed_count, paused_until) values (:'id', 5, now() + interval '15 minutes')
       on conflict (person_id) do update set failed_count = 5, paused_until = excluded.paused_until;`,
      { id: kit.personId },
    );
    const token = await adultToken(a.owner);
    expect((await handleResetPin(resetRequest(token, kit.personId, '777001'), supabaseResetPinDeps(settings))).status).toBe(204);
    expect((await handleKidSignIn(signInRequest(a.code, 'kit', '777001'), countedDeps().deps)).status).toBe(200);
  });
});
