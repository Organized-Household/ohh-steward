import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { AGE_ATTESTATION, AGE_ATTESTATIONS } from '@ohh/shared';
import {
  RegisterLimiter,
  callerAddress,
  handleRegister,
  type HouseholdOutcome,
  type RegisterDeps,
  type SignUpOutcome,
} from './register';
import { REGISTER_MESSAGES, checkRegisterForm, cleanTimeZone } from './register-form';

// DIP-S4.2 D-3, D-7, R-1, R-2, R-5. Invented names only.
const USER = '7c1d2e3f-1111-4222-8333-444455556666';
const NOW = Date.parse('2026-12-13T20:00:00Z');
const PASSWORD = 'maple-Syrup-42';

const good = {
  firstName: '  Rowan ',
  lastName: ' Fernwood',
  email: ' Rowan@Example.COM ',
  password: PASSWORD,
  plan: 'family',
  period: 'yearly',
  timeZone: 'America/Vancouver',
  currency: 'PHP',
  ageConfirmed: true,
};

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request('https://example.invalid/api/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': '203.0.113.7', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const fresh: SignUpOutcome = {
  ok: true,
  user: { id: USER, createdAt: new Date(NOW + 400).toISOString(), identityCount: 1 },
};

function fakeDeps(signUp: SignUpOutcome | Error, household: HouseholdOutcome | Error = 'created') {
  const calls: string[] = [];
  const seen = {
    signUp: [] as unknown[],
    redirects: [] as string[],
    household: [] as [string, unknown][],
    versions: [] as string[],
    deleted: [] as string[],
  };
  const deps: RegisterDeps = {
    signUp: async (input, emailRedirectTo) => {
      calls.push('signUp');
      seen.signUp.push(input);
      seen.redirects.push(emailRedirectTo);
      if (signUp instanceof Error) throw signUp;
      return signUp;
    },
    createHousehold: async (userId, input, version) => {
      calls.push('createHousehold');
      seen.household.push([userId, input]);
      seen.versions.push(version);
      if (household instanceof Error) throw household;
      return household;
    },
    deleteUser: async (userId) => {
      calls.push('deleteUser');
      seen.deleted.push(userId);
    },
  };
  return { calls, seen, deps };
}

async function send(request: Request, deps: RegisterDeps | null, limiter = new RegisterLimiter()) {
  const response = await handleRegister(request, deps, { limiter, now: () => NOW });
  const text = await response.text();
  return { status: response.status, text, json: text ? JSON.parse(text) : null, cache: response.headers.get('cache-control') };
}

describe('the confirm link opens /email-confirmed (DIP-STEW-196 D-1)', () => {
  it('asks Supabase to send the link to the sign-up site\'s /email-confirmed page', async () => {
    const { deps, seen } = fakeDeps(fresh);
    await send(post(good), deps);
    expect(seen.redirects).toEqual(['https://example.invalid/email-confirmed']);
  });
});

describe('the sign-up form rules (D-3, R-5)', () => {
  it('trims and normalizes good details', () => {
    const check = checkRegisterForm(good);
    expect(check).toEqual({
      ok: true,
      value: {
        firstName: 'Rowan',
        lastName: 'Fernwood',
        email: 'rowan@example.com',
        password: PASSWORD,
        plan: 'family',
        period: 'yearly',
        timeZone: 'America/Vancouver',
        currency: 'PHP',
        ageConfirmed: true,
      },
    });
  });

  it('keeps a well-formed currency code and turns anything else into CAD (DIP-STEW-189 D-3)', () => {
    expect(checkRegisterForm({ ...good, currency: 'USD' })).toMatchObject({ ok: true, value: { currency: 'USD' } });
    expect(checkRegisterForm({ ...good, currency: 'peso' })).toMatchObject({ ok: true, value: { currency: 'CAD' } });
    expect(checkRegisterForm({ ...good, currency: undefined })).toMatchObject({ ok: true, value: { currency: 'CAD' } });
  });

  it('names each field that is wrong', () => {
    const check = checkRegisterForm({ firstName: '   ', lastName: 'x'.repeat(61), email: 'nope', password: '', plan: 'team', period: 'weekly' });
    expect(check).toEqual({
      ok: false,
      errors: {
        firstName: REGISTER_MESSAGES.firstName,
        lastName: REGISTER_MESSAGES.lastName,
        email: REGISTER_MESSAGES.email,
        password: REGISTER_MESSAGES.passwordMissing,
        plan: REGISTER_MESSAGES.plan,
        period: REGISTER_MESSAGES.period,
        ageConfirmed: REGISTER_MESSAGES.ageConfirmed,
      },
    });
  });

  it('accepts 60-character names and refuses passwords over 72 bytes', () => {
    expect(checkRegisterForm({ ...good, firstName: 'a'.repeat(60), lastName: 'b'.repeat(60) }).ok).toBe(true);
    const check = checkRegisterForm({ ...good, password: 'é'.repeat(37) });
    expect(check).toEqual({ ok: false, errors: { password: REGISTER_MESSAGES.passwordTooLong } });
  });

  it('STEW-181: refuses a password under 8 characters or without a letter and a number', () => {
    for (const password of ['abc123', 'abcdefgh', '12345678']) {
      expect(checkRegisterForm({ ...good, password })).toEqual({ ok: false, errors: { password: REGISTER_MESSAGES.passwordRule } });
    }
  });

  it('refuses a body that is not an object', () => {
    expect(checkRegisterForm(null).ok).toBe(false);
    expect(checkRegisterForm('family').ok).toBe(false);
  });

  it('keeps a time zone in the usual shape and otherwise uses Toronto (R-4)', () => {
    expect(cleanTimeZone('Europe/London')).toBe('Europe/London');
    expect(cleanTimeZone('Etc/GMT+5')).toBe('Etc/GMT+5');
    expect(cleanTimeZone("America/Toronto'; drop")).toBe('America/Toronto');
    expect(cleanTimeZone('')).toBe('America/Toronto');
    expect(cleanTimeZone(42)).toBe('America/Toronto');
    expect(checkRegisterForm({ ...good, timeZone: undefined })).toMatchObject({ ok: true, value: { timeZone: 'America/Toronto' } });
  });
});

describe('POST /api/register (B-3, R-1, R-2)', () => {
  it('signs up, makes the household for the user Auth returned, and says to check email (AC1)', async () => {
    const { calls, seen, deps } = fakeDeps(fresh);
    const result = await send(post({ ...good, userId: 'someone-else' }), deps);
    expect(result.status).toBe(200);
    expect(result.json).toEqual({ status: 'check_email' });
    expect(result.cache).toBe('no-store');
    expect(calls).toEqual(['signUp', 'createHousehold']);
    // The user id comes from the sign-up result, never from the request body (R-2).
    expect(seen.household[0]?.[0]).toBe(USER);
    expect(seen.household[0]?.[1]).toMatchObject({ firstName: 'Rowan', lastName: 'Fernwood', plan: 'family', period: 'yearly' });
    expect(result.text).not.toContain(USER);
  });

  it('gives the same answer when the email already has an account, and makes nothing (R-1)', async () => {
    const existing = fakeDeps({ ok: true, user: { id: USER, createdAt: '2026-11-01T00:00:00Z', identityCount: 0 } });
    const result = await send(post(good), existing.deps);
    expect(result).toMatchObject({ status: 200, json: { status: 'check_email' } });
    expect(existing.calls).toEqual(['signUp']);

    for (const code of ['user_already_exists', 'email_exists']) {
      const refused = fakeDeps({ ok: false, status: 422, code });
      const answer = await send(post(good), refused.deps);
      expect(answer).toMatchObject({ status: 200, json: { status: 'check_email' } });
      expect(refused.calls).toEqual(['signUp']);
    }
  });

  it('gives the same answer when the sign-in already has a household, and deletes nothing (R-2)', async () => {
    const { calls, deps } = fakeDeps(fresh, 'already_registered');
    const result = await send(post(good), deps);
    expect(result).toMatchObject({ status: 200, json: { status: 'check_email' } });
    expect(calls).toEqual(['signUp', 'createHousehold']);
  });

  it('removes the sign-in it just made when the household fails', async () => {
    const { calls, seen, deps } = fakeDeps(fresh, 'failed');
    const result = await send(post(good), deps);
    expect(result).toMatchObject({ status: 503, json: { error: 'unavailable' } });
    expect(calls).toEqual(['signUp', 'createHousehold', 'deleteUser']);
    expect(seen.deleted).toEqual([USER]);

    const thrown = fakeDeps(fresh, new Error('network'));
    expect((await send(post(good), thrown.deps)).status).toBe(503);
    expect(thrown.calls).toEqual(['signUp', 'createHousehold', 'deleteUser']);
  });

  it('keeps a sign-in it did not make, even when the household fails', async () => {
    const older = fakeDeps({ ok: true, user: { id: USER, createdAt: '2026-12-13T19:00:00Z', identityCount: 1 } }, 'failed');
    expect((await send(post(good), older.deps)).status).toBe(503);
    expect(older.calls).toEqual(['signUp', 'createHousehold']);

    const unknown = fakeDeps({ ok: true, user: { id: USER, createdAt: null, identityCount: 1 } }, 'failed');
    expect((await send(post(good), unknown.deps)).status).toBe(503);
    expect(unknown.calls).toEqual(['signUp', 'createHousehold']);
  });

  it('answers a wrong field with 400 and the field messages, without calling Auth', async () => {
    const { calls, deps } = fakeDeps(fresh);
    const result = await send(post({ ...good, plan: 'enterprise' }), deps);
    expect(result).toMatchObject({ status: 400, json: { error: 'invalid_input', fields: { plan: REGISTER_MESSAGES.plan } } });
    expect(calls).toEqual([]);
    expect((await send(post('not json'), deps)).status).toBe(400);
    expect((await send(post({ ...good, firstName: 'x'.repeat(5000) }), deps)).status).toBe(400);
  });

  it('passes on a weak password and a rate limit from Auth', async () => {
    const weak = await send(post(good), fakeDeps({ ok: false, status: 422, code: 'weak_password' }).deps);
    expect(weak).toMatchObject({ status: 400, json: { error: 'weak_password' } });
    const limited = await send(post(good), fakeDeps({ ok: false, status: 429, code: 'over_email_send_rate_limit' }).deps);
    expect(limited).toMatchObject({ status: 429, json: { error: 'too_many_tries' } });
    const other = await send(post(good), fakeDeps({ ok: false, status: 500, code: 'unexpected_failure' }).deps);
    expect(other).toMatchObject({ status: 503, json: { error: 'unavailable' } });
    const thrown = await send(post(good), fakeDeps(new Error('network')).deps);
    expect(thrown).toMatchObject({ status: 503, json: { error: 'unavailable' } });
  });

  it('answers 503 when the server key is not set', async () => {
    const result = await send(post(good), null);
    expect(result).toMatchObject({ status: 503, json: { error: 'not_configured' } });
  });

  it('allows 5 tries from one address in 10 minutes (R-5)', async () => {
    const limiter = new RegisterLimiter();
    const { calls, deps } = fakeDeps(fresh);
    for (let i = 0; i < 5; i += 1) expect((await send(post(good), deps, limiter)).status).toBe(200);
    expect(await send(post(good), deps, limiter)).toMatchObject({ status: 429, json: { error: 'too_many_tries' } });
    expect(calls.filter((call) => call === 'signUp')).toHaveLength(5);
    // Another address is counted on its own.
    expect((await send(post(good, { 'x-real-ip': '198.51.100.4' }), deps, limiter)).status).toBe(200);
  });

  it('lets an address try again once the window has passed', () => {
    const limiter = new RegisterLimiter({ tries: 2, windowMs: 1000, maxAddresses: 10 });
    expect(limiter.allow('a', 0)).toBe(true);
    expect(limiter.allow('a', 10)).toBe(true);
    expect(limiter.allow('a', 20)).toBe(false);
    expect(limiter.allow('a', 1001)).toBe(true);
  });

  it('keeps a bounded number of addresses', () => {
    const limiter = new RegisterLimiter({ tries: 1, windowMs: 1000, maxAddresses: 2 });
    expect(limiter.allow('a', 0)).toBe(true);
    expect(limiter.allow('b', 0)).toBe(true);
    expect(limiter.allow('c', 0)).toBe(true);
    // 'a' was the oldest and was dropped, so it may try again.
    expect(limiter.allow('a', 1)).toBe(true);
    expect(limiter.allow('c', 1)).toBe(false);
  });

  it('reads the caller address from the host headers', () => {
    const request = (headers: Record<string, string>) => new Request('https://example.invalid', { headers });
    expect(callerAddress(request({ 'x-real-ip': '203.0.113.7', 'x-forwarded-for': '198.51.100.4' }))).toBe('203.0.113.7');
    expect(callerAddress(request({ 'x-forwarded-for': '198.51.100.4, 10.0.0.1' }))).toBe('198.51.100.4');
    expect(callerAddress(request({}))).toBe('unknown');
  });

  it('logs nothing, so no email, name or password is written anywhere', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level));
    await send(post(good), fakeDeps(fresh, 'failed').deps);
    await send(post({ ...good, email: 'bad' }), fakeDeps(fresh).deps);
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });
});

describe('the 18+ statement (DIP-S4.6)', () => {
  const MIGRATIONS = join(__dirname, '..', '..', '..', 'supabase', 'migrations');

  it.each([
    ['missing', undefined],
    ['false', false],
    ['the text "true"', 'true'],
    ['the number 1', 1],
    ['null', null],
  ])('refuses the form when the box is %s, with the field message (AC2)', (_label, value) => {
    const check = checkRegisterForm({ ...good, ageConfirmed: value });
    expect(check).toEqual({ ok: false, errors: { ageConfirmed: REGISTER_MESSAGES.ageConfirmed } });
  });

  it.each([undefined, false, 'true', 1])('answers 400 and never calls Auth when the box is %s (AC2)', async (value) => {
    const { calls, deps } = fakeDeps(fresh);
    const result = await send(post({ ...good, ageConfirmed: value }), deps);
    expect(result.status).toBe(400);
    expect(result.json).toEqual({ error: 'invalid_input', fields: { ageConfirmed: REGISTER_MESSAGES.ageConfirmed } });
    expect(calls).toEqual([]);
  });

  it("records the server's own wording version, whatever the request says (AC3)", async () => {
    const { seen, deps } = fakeDeps(fresh);
    const result = await send(
      post({ ...good, ageWordingVersion: 'made-up', p_age_wording_version: 'made-up', version: 'made-up' }),
      deps,
    );
    expect(result.status).toBe(200);
    expect(seen.versions).toEqual([AGE_ATTESTATION.version]);
  });

  it('records the Individual wording version for an Individual sign-up (DIP-STEW-142 D-3)', async () => {
    const { seen, deps } = fakeDeps(fresh);
    const result = await send(post({ ...good, plan: 'individual', ageWordingVersion: 'age-18-v1' }), deps);
    expect(result.status).toBe(200);
    expect(seen.versions).toEqual([AGE_ATTESTATIONS.individual.version]);
    expect(AGE_ATTESTATIONS.individual.version).toBe('age-18-individual-v1');
  });

  it('the database keeps the same words for the Individual version (DIP-STEW-142 D-3)', () => {
    const file = readdirSync(MIGRATIONS).find((name) => name.endsWith('_individual_age_wording.sql'));
    expect(file).toBeDefined();
    const sql = readFileSync(join(MIGRATIONS, file ?? ''), 'utf8');
    const seed = /values \('([^']+)', '((?:[^']|'')+)'\)/.exec(sql);
    expect(seed?.[1]).toBe(AGE_ATTESTATIONS.individual.version);
    expect(seed?.[2]?.replace(/''/g, "'")).toBe(AGE_ATTESTATIONS.individual.wording);
  });

  it('the database keeps the same words for the version the server sends (B-1)', () => {
    const file = readdirSync(MIGRATIONS).find((name) => name.endsWith('_age_attestation.sql'));
    expect(file).toBeDefined();
    const sql = readFileSync(join(MIGRATIONS, file ?? ''), 'utf8');
    const seed = /values \('([^']+)', '((?:[^']|'')+)'\)/.exec(sql);
    expect(seed?.[1]).toBe(AGE_ATTESTATION.version);
    expect(seed?.[2]?.replace(/''/g, "'")).toBe(AGE_ATTESTATION.wording);
  });

  it('takes no birth date (AC4)', () => {
    const check = checkRegisterForm({ ...good, birthDate: '2000-01-01', dateOfBirth: '2000-01-01' });
    expect(check.ok).toBe(true);
    if (check.ok) expect(Object.keys(check.value).some((key) => /birth/i.test(key))).toBe(false);
  });
});
