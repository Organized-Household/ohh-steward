import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { afterAll, describe, expect, it } from 'vitest';
import { RegisterLimiter, supabaseRegisterDeps } from '../../apps/web/lib/register';
import { handleRegisterExisting, supabaseRegisterExistingDeps } from '../../apps/web/lib/register-existing';

// STEW-193 route tests (DIP-STEW-193 Tests): an existing OHh login with no Steward household starts one
// through /api/register/existing, against the local stack's real Auth, PostgREST and database.
// Invented logins only; the guard refuses anything but the local stack.
const url = process.env.API_URL;
const publishableKey = process.env.PUBLISHABLE_KEY || process.env.ANON_KEY;
const secretKey = process.env.SECRET_KEY || process.env.SERVICE_ROLE_KEY;
if (!url || !publishableKey || !secretKey) {
  throw new Error('API_URL and the stack keys must be set: this test needs the local Supabase stack.');
}
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url)) {
  throw new Error('These tests run only against the local stack.');
}

const settings = { url, publishableKey, secretKey };
const noSession = { db: { schema: 'steward' }, auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const admin = createClient(url, secretKey, noSession);
const made: string[] = [];
const deps = supabaseRegisterExistingDeps(settings, supabaseRegisterDeps(settings).createHousehold);
const limits = () => ({ byAddress: new RegisterLimiter(), byUser: new RegisterLimiter() });
const FORM = { firstName: 'Kit', lastName: 'Existing', plan: 'family', period: 'monthly', timeZone: 'Asia/Manila', currency: 'PHP', ageConfirmed: true };

async function login(): Promise<{ id: string; token: string }> {
  const email = `stew193-${randomUUID()}@example.com`;
  const password = `Stew193-${randomUUID()}`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw new Error(`createUser failed: ${error?.code ?? 'no user'}`);
  made.push(data.user.id);
  const client = createClient(url!, publishableKey!, noSession);
  const signedIn = await client.auth.signInWithPassword({ email, password });
  if (signedIn.error || !signedIn.data.session) throw new Error('sign-in failed');
  return { id: data.user.id, token: signedIn.data.session.access_token };
}

function post(token: string): Request {
  return new Request('http://localhost/api/register/existing', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'x-real-ip': '192.0.2.10' },
    body: JSON.stringify(FORM),
  });
}

afterAll(async () => {
  for (const id of made) {
    const { data } = await admin.from('people').select('household_id').eq('auth_user_id', id);
    for (const row of data ?? []) await admin.from('households').delete().eq('id', row.household_id);
    await admin.auth.admin.deleteUser(id);
  }
});

describe('POST /api/register/existing on the local stack (STEW-193)', () => {
  it('starts a PHP household for a login with none, then answers already_registered', async () => {
    const { id, token } = await login();
    const first = await handleRegisterExisting(post(token), deps, limits());
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ status: 'created' });
    const { data } = await admin.from('people').select('household_id, role').eq('auth_user_id', id);
    expect(data).toHaveLength(1);
    const { data: household } = await admin.from('households').select('currency').eq('id', data![0].household_id).single();
    expect(household?.currency).toBe('PHP');
    const second = await handleRegisterExisting(post(token), deps, limits());
    expect(second.status).toBe(409);
  });

  it('refuses a token Auth does not accept', async () => {
    const res = await handleRegisterExisting(post('not-a-token'), deps, limits());
    expect(res.status).toBe(401);
  });
});
