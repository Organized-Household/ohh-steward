import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RegisterLimiter } from '../../apps/web/lib/register';
import { handleInviteAccept, sha256Hex, supabaseInviteDeps } from '../../apps/web/lib/invites';
import { handleRemoveTwoStep, supabaseRemoveTwoStepDeps } from '../../apps/web/lib/two-step';

// S3.6 route tests (DIP-S3.6 Tests): two-step sign-in against the local Supabase stack's real
// Auth server, PostgREST and database. Invented people only (DVP §4.2): the guard below refuses
// anything but the local stack, and every person is made here. The authenticator codes are made
// by a small test-only helper from the set-up key the local Auth server hands back; no key or
// code is logged or kept.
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

// RFC 6238 with Supabase's settings (SHA-1, 6 digits, 30 seconds), for this test only.
function base32(text: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const letter of text.replace(/=+$/, '').toUpperCase()) {
    const value = alphabet.indexOf(letter);
    if (value < 0) throw new Error('not base32');
    bits += value.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let index = 0; index + 8 <= bits.length; index += 8) bytes.push(parseInt(bits.slice(index, index + 8), 2));
  return Buffer.from(bytes);
}

function totp(secret: string, at = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const digest = createHmac('sha1', base32(secret)).update(counter).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const number = (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return number.toString().padStart(6, '0');
}

// A code at least five seconds from the end of its 30-second step, so it is still good when checked.
async function freshCode(secret: string): Promise<string> {
  const left = 30_000 - (Date.now() % 30_000);
  if (left < 5_000) await new Promise((resolve) => setTimeout(resolve, left + 250));
  return totp(secret);
}

const authUsers: string[] = [];
const households: string[] = [];

interface Adult {
  personId: string | null;
  authId: string;
  email: string;
  password: string;
}

async function login(): Promise<Adult> {
  const email = `${randomUUID()}@example.invalid`;
  const password = `${randomUUID()}Aa1!`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw new Error(`createUser failed: ${error?.code ?? 'no user'}`);
  authUsers.push(data.user.id);
  return { personId: null, authId: data.user.id, email, password };
}

async function household(name: string, ownerName: string): Promise<{ id: string; owner: Adult }> {
  const id = randomUUID();
  const owner = await login();
  owner.personId = randomUUID();
  await sql(
    `begin;
     set constraints all deferred;
     insert into steward.households (id, name, owner_person_id, time_zone) values (:'id', :'name', :'owner', 'America/Toronto');
     insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type)
       values (:'owner', :'id', :'auth', :'owner_name', 'parent', 'email');
     commit;`,
    { id, name, owner: owner.personId, auth: owner.authId, owner_name: ownerName },
  );
  households.push(id);
  return { id, owner };
}

async function parent(householdId: string, name: string): Promise<Adult> {
  const person = await login();
  person.personId = randomUUID();
  await sql(
    `insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type)
     values (:'id', :'household', :'auth', :'name', 'parent', 'email');`,
    { id: person.personId, household: householdId, auth: person.authId, name },
  );
  return person;
}

async function signIn(person: Adult): Promise<SupabaseClient> {
  const client = createClient(url!, publishableKey!, noSession);
  const { error } = await client.auth.signInWithPassword({ email: person.email, password: person.password });
  if (error) throw new Error(`sign-in failed: ${error.code ?? error.message}`);
  return client;
}

async function accessToken(client: SupabaseClient): Promise<string> {
  const { data } = await client.auth.getSession();
  if (!data.session) throw new Error('no session');
  return data.session.access_token;
}

// Turns two-step sign-in on for the person and returns the set-up key (kept in memory only).
async function turnOn(person: Adult): Promise<string> {
  const client = await signIn(person);
  const { data, error } = await client.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Phone', issuer: 'OHh Steward' });
  if (error || !data || data.type !== 'totp') throw new Error(`enroll failed: ${error?.code ?? 'no factor'}`);
  const secret = data.totp.secret;
  const verified = await client.auth.mfa.challengeAndVerify({ factorId: data.id, code: await freshCode(secret) });
  if (verified.error) throw new Error(`verify failed: ${verified.error.code ?? verified.error.message}`);
  await client.auth.signOut({ scope: 'local' });
  return secret;
}

async function passCode(client: SupabaseClient, code: string): Promise<{ ok: boolean; token: string | null }> {
  const { data: factors } = await client.auth.mfa.listFactors();
  const factor = factors?.totp.find((item) => item.status === 'verified');
  if (!factor) return { ok: false, token: null };
  const { data, error } = await client.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
  return { ok: !error && data !== null, token: data?.access_token ?? null };
}

async function seesHousehold(client: SupabaseClient): Promise<number> {
  const { data, error } = await client.from('households').select('id');
  if (error) throw new Error(`read failed: ${error.code}`);
  return data.length;
}

async function myTwoStepOk(client: SupabaseClient): Promise<boolean> {
  const { data, error } = await client.rpc('my_two_step_ok');
  if (error) throw new Error(`my_two_step_ok failed: ${error.code}`);
  return data === true;
}

function removeRequest(token: string, personId: string): Request {
  return new Request('http://localhost/api/people/remove-two-step', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ personId }),
  });
}

function acceptRequest(token: string, inviteToken: string): Request {
  return new Request('http://localhost/api/invites/accept', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ token: inviteToken }),
  });
}

let home: Awaited<ReturnType<typeof household>>;
let other: Awaited<ReturnType<typeof household>>;
let blake: Adult;
let blakeSecret = '';

beforeAll(async () => {
  home = await household('Two Step Home', 'Quinn Step');
  other = await household('Two Step Other', 'Rory Step');
  blake = await parent(home.id, 'Blake Step');
  blakeSecret = await turnOn(blake);
});

afterAll(async () => {
  for (const id of households) await psql(`delete from steward.households where id = :'id';`, { id });
  for (const id of authUsers) await admin.auth.admin.deleteUser(id);
});

describe('signing in with two-step on (D-1, D-3)', () => {
  it('a password alone reads nothing; the code opens the household', async () => {
    const client = await signIn(blake);
    expect(await myTwoStepOk(client)).toBe(false);
    expect(await seesHousehold(client)).toBe(0);
    const passed = await passCode(client, await freshCode(blakeSecret));
    expect(passed.ok).toBe(true);
    expect(await myTwoStepOk(client)).toBe(true);
    expect(await seesHousehold(client)).toBe(1);
  });

  it('refuses a wrong code', async () => {
    const client = await signIn(blake);
    const good = await freshCode(blakeSecret);
    const wrong = String((Number(good) + 1) % 1_000_000).padStart(6, '0');
    expect((await passCode(client, wrong)).ok).toBe(false);
    expect(await seesHousehold(client)).toBe(0);
  });

  it('leaves people without two-step as they were', async () => {
    const owner = await signIn(home.owner);
    expect(await myTwoStepOk(owner)).toBe(true);
    expect(await seesHousehold(owner)).toBe(1);
  });
});

describe('accepting an invite with an existing account (D-6, build note 4)', () => {
  it('refuses a password-only sign-in and accepts with the token from the code check', async () => {
    const bea = await login();
    const beaSecret = await turnOn(bea);
    const inviteToken = randomBytes(32).toString('base64url');
    await sql(
      `insert into private.invites (household_id, invited_by, display_name, role, email, token_hash, expires_at)
       values (:'household', :'by', 'Bea Step', 'other_adult', :'email', decode(:'hash', 'hex'), now() + interval '1 day');`,
      { household: home.id, by: home.owner.personId!, email: bea.email, hash: await sha256Hex(inviteToken) },
    );
    const deps = supabaseInviteDeps(settings);
    const client = await signIn(bea);
    const first = await handleInviteAccept(acceptRequest(await accessToken(client), inviteToken), deps, { limiter: new RegisterLimiter() });
    expect(first.status).toBe(403);
    expect(await first.json()).toEqual({ error: 'two_step_needed' });
    expect(await sql(`select count(*) from steward.people where auth_user_id = :'id';`, { id: bea.authId })).toBe('0');

    const passed = await passCode(client, await freshCode(beaSecret));
    expect(passed.ok).toBe(true);
    const second = await handleInviteAccept(acceptRequest(passed.token!, inviteToken), deps, { limiter: new RegisterLimiter() });
    expect(second.status).toBe(200);
    expect(await sql(`select count(*) from steward.people where auth_user_id = :'id';`, { id: bea.authId })).toBe('1');
  });
});

describe('a parent turns off another person\'s two-step (B-2, D-5)', () => {
  it('refuses another household and the person themselves', async () => {
    const outsider = await signIn(other.owner);
    const deps = supabaseRemoveTwoStepDeps(settings);
    expect((await handleRemoveTwoStep(removeRequest(await accessToken(outsider), blake.personId!), deps)).status).toBe(403);
    const own = await signIn(blake);
    const passed = await passCode(own, await freshCode(blakeSecret));
    expect((await handleRemoveTwoStep(removeRequest(passed.token!, blake.personId!), deps)).status).toBe(403);
    const { data } = await admin.auth.admin.mfa.listFactors({ userId: blake.authId });
    expect(data?.factors.length).toBe(1);
  });

  it('removes it, ends their sessions, writes history and a notice; a password then works', async () => {
    const before = await signIn(blake);
    const owner = await signIn(home.owner);
    const answer = await handleRemoveTwoStep(removeRequest(await accessToken(owner), blake.personId!), supabaseRemoveTwoStepDeps(settings));
    expect(answer.status).toBe(204);
    const { data } = await admin.auth.admin.mfa.listFactors({ userId: blake.authId });
    expect(data?.factors.length).toBe(0);
    expect(
      await sql(
        `select count(*) from steward.audit_events where kind = 'two_step_removed' and row_id = :'id' and actor_person_id = :'by';`,
        { id: blake.personId!, by: home.owner.personId! },
      ),
    ).toBe('1');
    expect(
      await sql(
        `select payload->>'removed_by_name' from steward.notices where kind = 'two_step_removed' and recipient_person_id = :'id';`,
        { id: blake.personId! },
      ),
    ).toBe('Quinn Step');
    // The session from before is ended; a new password sign-in reads the household.
    expect((await before.auth.refreshSession()).error).not.toBeNull();
    const after = await signIn(blake);
    expect(await myTwoStepOk(after)).toBe(true);
    expect(await seesHousehold(after)).toBe(1);

    // With nothing left to turn off, a second try changes nothing: no sign-out, no history.
    const again = await handleRemoveTwoStep(removeRequest(await accessToken(owner), blake.personId!), supabaseRemoveTwoStepDeps(settings));
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: 'nothing_to_remove' });
    expect(
      await sql(`select count(*) from steward.audit_events where kind = 'two_step_removed' and row_id = :'id';`, { id: blake.personId! }),
    ).toBe('1');
    expect((await after.auth.refreshSession()).error).toBeNull();
    expect(await seesHousehold(after)).toBe(1);
  });
});
