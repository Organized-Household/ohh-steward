import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  TWO_STEP_CODE_TEXT,
  TWO_STEP_TEXT,
  canTurnOffFor,
  canUseTwoStep,
  cancelSetup,
  confirmSetup,
  isOnlyParent,
  loadAuthenticators,
  loadPeopleWithTwoStep,
  nextAuthenticatorName,
  qrSvgFrom,
  removeAuthenticator,
  answerStillCurrent,
  resolveSessionKind,
  serverTwoStep,
  verifyTwoStepCode,
  sessionNeedsCode,
  startSetup,
  tokenLevel,
  turnOffTwoStep,
  turnOffTwoStepFor,
  type TwoStepMfa,
} from './two-step';

// S3.6 on the phone (DIP-S3.6 D-3, D-4, D-5, build notes 3 and 5). Invented people only.
const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = (claims: Record<string, unknown>) => `${b64({ alg: 'HS256' })}.${b64(claims)}.sig`;
const me = (role: 'parent' | 'other_adult' | 'child') => ({ status: 'ok' as const, me: { displayName: 'Ana Test', role, isOwner: role === 'parent' } });

describe('who sees Two-step sign-in in Settings (B-1 (a))', () => {
  it('parents and other adults, not children, and nobody while loading or on error', () => {
    expect(canUseTwoStep(me('parent'))).toBe(true);
    expect(canUseTwoStep(me('other_adult'))).toBe(true);
    expect(canUseTwoStep(me('child'))).toBe(false);
    expect(canUseTwoStep(null)).toBe(false);
    expect(canUseTwoStep({ status: 'error' })).toBe(false);
  });
});

describe('whether a sign-in still owes its code (D-3)', () => {
  const verified = [{ status: 'verified' }];
  it('reads the token\'s aal claim', () => {
    expect(tokenLevel(token({ aal: 'aal2' }))).toBe('aal2');
    expect(tokenLevel(token({}))).toBeNull();
    expect(tokenLevel('not-a-token')).toBeNull();
  });

  it('asks for the code only with a confirmed authenticator and no aal2', () => {
    expect(sessionNeedsCode({ access_token: token({ aal: 'aal1' }), user: { factors: verified } })).toBe(true);
    expect(sessionNeedsCode({ access_token: token({}), user: { factors: verified } })).toBe(true);
    expect(sessionNeedsCode({ access_token: token({ aal: 'aal2' }), user: { factors: verified } })).toBe(false);
    expect(sessionNeedsCode({ access_token: token({ aal: 'aal1' }), user: { factors: [{ status: 'unverified' }] } })).toBe(false);
    expect(sessionNeedsCode({ access_token: token({ aal: 'aal1' }), user: {} })).toBe(false);
  });
});

// DIP-S3.6-F1: the database answers when the session's own copy of the account misses an authenticator.
describe('asking the database whether a sign-in owes its code (DIP-S3.6-F1)', () => {
  const answering = (result: { data: unknown; error: { code?: string } | null } | 'throw') => {
    const calls: string[] = [];
    const client = {
      rpc(fn: string) {
        calls.push(fn);
        if (result === 'throw') return Promise.reject(new Error('offline'));
        return Promise.resolve(result);
      },
    };
    return { client, calls };
  };

  it('reads my_two_step_ok: true, false, or unknown for an error, a wrong shape or a failed call', async () => {
    expect(await serverTwoStep(answering({ data: true, error: null }).client)).toBe('ok');
    expect(await serverTwoStep(answering({ data: false, error: null }).client)).toBe('needs-code');
    expect(await serverTwoStep(answering({ data: null, error: { code: '42501' } }).client)).toBe('unknown');
    expect(await serverTwoStep(answering({ data: 'false', error: null }).client)).toBe('unknown');
    expect(await serverTwoStep(answering('throw').client)).toBe('unknown');
    const { client, calls } = answering({ data: true, error: null });
    await serverTwoStep(client);
    expect(calls).toEqual(['my_two_step_ok']);
  });

  it('sends a sign-in to the code screen when the database says so, even with no authenticator in the session', async () => {
    const { client, calls } = answering({ data: false, error: null });
    expect(await resolveSessionKind(client, { access_token: token({ aal: 'aal1' }), user: {} })).toBe('needs-code');
    expect(await resolveSessionKind(client, { access_token: token({}), user: { factors: [] } })).toBe('needs-code');
    expect(calls).toEqual(['my_two_step_ok', 'my_two_step_ok']);
  });

  it('keeps two-step optional: no authenticator and the database agrees means signed in', async () => {
    expect(await resolveSessionKind(answering({ data: true, error: null }).client, { access_token: token({ aal: 'aal1' }), user: {} })).toBe('signed-in');
  });

  it('uses the session first and skips the network when the answer is already known', async () => {
    const owes = answering({ data: true, error: null });
    expect(await resolveSessionKind(owes.client, { access_token: token({ aal: 'aal1' }), user: { factors: [{ status: 'verified' }] } })).toBe('needs-code');
    expect(owes.calls).toEqual([]);
    const passed = answering({ data: false, error: null });
    expect(await resolveSessionKind(passed.client, { access_token: token({ aal: 'aal2' }), user: {} })).toBe('signed-in');
    expect(passed.calls).toEqual([]);
  });

  it('gives up on a call that never settles and goes on as signed in (D-2)', async () => {
    const hanging = { rpc: () => new Promise<never>(() => undefined) };
    expect(await serverTwoStep(hanging, 20)).toBe('unknown');
    expect(await resolveSessionKind({ rpc: () => new Promise<never>(() => undefined) }, { access_token: token({ aal: 'aal1' }), user: {} })).toBe('signed-in');
  }, 10000);

  it('goes on as signed in when the database cannot be asked (D-2)', async () => {
    expect(await resolveSessionKind(answering('throw').client, { access_token: token({ aal: 'aal1' }), user: {} })).toBe('signed-in');
    expect(await resolveSessionKind(answering({ data: null, error: { code: 'PGRST' } }).client, { access_token: token({ aal: 'aal1' }), user: {} })).toBe('signed-in');
    expect(await resolveSessionKind(null, { access_token: token({ aal: 'aal1' }), user: {} })).toBe('signed-in');
  });
});

describe('an answer for a refreshed or unlocked session reaches the screens only while it is current (DIP-S3.6-F1 D-3)', () => {
  const first = { user: { id: P1 } };
  const refreshed = { user: { id: P1 } };
  it('a refreshed session for the same person reaches state', () => {
    expect(answerStillCurrent(refreshed, refreshed, P1, 'signed-in')).toBe(true);
    expect(answerStillCurrent(refreshed, refreshed, P1, 'needs-code')).toBe(true);
  });
  it('an older session, another person, a sign-out or a lock drops the answer', () => {
    expect(answerStillCurrent(first, refreshed, P1, 'signed-in')).toBe(false);
    expect(answerStillCurrent(refreshed, refreshed, P2, 'signed-in')).toBe(false);
    expect(answerStillCurrent(refreshed, null, P1, 'signed-out')).toBe(false);
    expect(answerStillCurrent(refreshed, refreshed, null, 'loading')).toBe(false);
    expect(answerStillCurrent(refreshed, refreshed, P1, 'locked')).toBe(false);
  });
  it('the auth callback stores the new session before the refresh branch checks it', () => {
    const source = readFileSync(join(__dirname, 'session.tsx'), 'utf8');
    const callback = source.slice(source.indexOf('client.auth.onAuthStateChange('));
    const stored = callback.indexOf('sessionRef.current = session;');
    expect(stored).toBeGreaterThan(-1);
    expect(stored).toBeLessThan(callback.indexOf('answerStillCurrent(session, sessionRef.current'));
    const unlock = source.slice(source.indexOf('const unlock = useCallback'));
    expect(unlock.indexOf('await stateFor(client, session)')).toBeLessThan(unlock.indexOf('if (sessionRef.current !== session'));
  });
});

describe('the code screen finds the authenticator from the server, not the session (DIP-S3.6-F1)', () => {
  it('challenges the factor that listFactors returns, when the session listed none', async () => {
    const challenged: string[] = [];
    const mfa = {
      listFactors: async () => ({ data: { all: [{ id: 'f-old', status: 'verified', factor_type: 'totp' }], totp: [{ id: 'f-old', status: 'verified' }] }, error: null }),
      challengeAndVerify: async ({ factorId }: { factorId: string; code: string }) => {
        challenged.push(factorId);
        return { data: { access_token: token({ aal: 'aal2' }) }, error: null };
      },
    };
    const session = { access_token: token({ aal: 'aal1' }), user: { factors: [] } };
    expect(sessionNeedsCode(session)).toBe(false);
    const result = await verifyTwoStepCode(mfa as never, '123456');
    expect(result.ok).toBe(true);
    expect(challenged).toEqual(['f-old']);
  });
  it('the code screen never reads the session\'s own list of authenticators', () => {
    const screen = readFileSync(join(__dirname, '..', 'app', 'two-step.tsx'), 'utf8');
    expect(screen).not.toMatch(/\.factors\b/);
    expect(screen).toMatch(/verifyTwoStepCode\(auth\.mfa, code\)/);
  });
});

function fakeMfa(factors: { id: string; status: string; friendly_name?: string }[], options: { enrollFails?: boolean; unenrollError?: { status?: number; code?: string } } = {}) {
  const calls: string[] = [];
  const list = factors.map((factor) => ({ ...factor, factor_type: 'totp' }));
  const mfa: TwoStepMfa = {
    listFactors: async () => ({ data: { all: list, totp: list.filter((factor) => factor.status === 'verified') }, error: null }),
    enroll: async ({ friendlyName, issuer }) => {
      calls.push(`enroll:${friendlyName}:${issuer}`);
      if (options.enrollFails) return { data: null, error: { status: 500 } };
      return {
        data: { id: 'new', type: 'totp', totp: { qr_code: 'data:image/svg+xml;utf-8,<svg viewBox="0 0 1 1"></svg>', secret: 'JBSWY3DPEHPK3PXP', uri: 'otpauth://totp/OHh%20Steward:ana' } },
        error: null,
      };
    },
    unenroll: async ({ factorId }) => {
      calls.push(`unenroll:${factorId}`);
      return { data: null, error: options.unenrollError ?? null };
    },
    challengeAndVerify: async ({ factorId, code }) => {
      calls.push(`verify:${factorId}:${code}`);
      return code === '135791' ? { data: { access_token: 'aal2' }, error: null } : { data: null, error: { status: 422, code: 'mfa_verification_failed' } };
    },
  };
  return { mfa, calls };
}

describe('turning it on (D-4)', () => {
  it('clears a half-set-up authenticator first, then starts "Authenticator 1"', async () => {
    const { mfa, calls } = fakeMfa([{ id: 'old', status: 'unverified', friendly_name: 'Authenticator 1' }]);
    const result = await startSetup(mfa);
    expect(result.ok).toBe(true);
    expect(calls).toEqual(['unenroll:old', 'enroll:Authenticator 1:OHh Steward']);
    expect(result.ok && result.setup.qrSvg).toBe('<svg viewBox="0 0 1 1"></svg>');
  });

  it('names the backup "Authenticator 2" and stops at two', async () => {
    expect((await startSetup(fakeMfa([{ id: 'a', status: 'verified', friendly_name: 'Authenticator 1' }]).mfa)).ok && 'started').toBe('started');
    expect(nextAuthenticatorName(['Authenticator 1'])).toBe('Authenticator 2');
    expect(nextAuthenticatorName(['Authenticator 2'])).toBe('Authenticator 1');
    const full = fakeMfa([
      { id: 'a', status: 'verified', friendly_name: 'Authenticator 1' },
      { id: 'b', status: 'verified', friendly_name: 'Authenticator 2' },
    ]);
    expect(await startSetup(full.mfa)).toEqual({ ok: false, message: TWO_STEP_TEXT.full });
    expect(full.calls).toEqual([]);
  });

  it('says so, and keeps no key, when set-up can\'t start', async () => {
    expect(await startSetup(fakeMfa([], { enrollFails: true }).mfa)).toEqual({ ok: false, message: TWO_STEP_TEXT.startFailed });
    expect(qrSvgFrom('data:image/svg+xml;utf-8,<p>')).toBeNull();
  });

  it('confirms with the first good code, and leaving removes an unconfirmed one', async () => {
    const { mfa, calls } = fakeMfa([]);
    expect(await confirmSetup(mfa, 'new', '12')).toEqual({ ok: false, message: TWO_STEP_CODE_TEXT.codeShape });
    expect(await confirmSetup(mfa, 'new', '000000')).toEqual({ ok: false, message: TWO_STEP_CODE_TEXT.wrongCode });
    expect(await confirmSetup(mfa, 'new', '135 791')).toEqual({ ok: true });
    await cancelSetup(mfa, 'new');
    expect(calls).toEqual(['verify:new:000000', 'verify:new:135791', 'unenroll:new']);
  });
});

describe('Settings: the list, Remove and Turn off (D-4)', () => {
  it('lists confirmed authenticators by name', async () => {
    const { mfa } = fakeMfa([
      { id: 'b', status: 'verified', friendly_name: 'Authenticator 2' },
      { id: 'x', status: 'unverified', friendly_name: 'Authenticator 3' },
      { id: 'a', status: 'verified', friendly_name: 'Authenticator 1' },
    ]);
    expect(await loadAuthenticators(mfa)).toEqual({
      status: 'ok',
      authenticators: [
        { id: 'a', name: 'Authenticator 1' },
        { id: 'b', name: 'Authenticator 2' },
      ],
    });
  });

  it('removes one, or all, and asks for a fresh sign-in when Supabase wants the code first', async () => {
    const one = fakeMfa([]);
    expect(await removeAuthenticator(one.mfa, { id: 'b', name: 'Authenticator 2' })).toEqual({ ok: true, message: 'Authenticator 2 is removed.' });
    const all = fakeMfa([]);
    expect(await turnOffTwoStep(all.mfa, [{ id: 'a', name: 'Authenticator 1' }, { id: 'b', name: 'Authenticator 2' }])).toEqual({
      ok: true,
      message: TWO_STEP_TEXT.turnedOff,
    });
    expect(all.calls).toEqual(['unenroll:a', 'unenroll:b']);
    const aal = fakeMfa([], { unenrollError: { status: 403, code: 'insufficient_aal' } });
    expect(await turnOffTwoStep(aal.mfa, [{ id: 'a', name: 'Authenticator 1' }])).toEqual({ ok: false, message: TWO_STEP_TEXT.needsCodeFirst });
  });

  it('tells the only parent that nobody else can turn it off (B-4 (a))', () => {
    expect(isOnlyParent(me('parent'), [{ role: 'parent' }, { role: 'child' }])).toBe(true);
    expect(isOnlyParent(me('parent'), [{ role: 'parent' }, { role: 'parent' }])).toBe(false);
    expect(isOnlyParent(me('other_adult'), [{ role: 'parent' }])).toBe(false);
    expect(isOnlyParent(me('parent'), null)).toBe(false);
  });
});

describe('a parent turns it off for someone else (D-5)', () => {
  it('shows only for a parent, on people the database lists', async () => {
    const client = { rpc: async () => ({ data: [{ person_id: P1.toUpperCase() }, { person_id: 'bad' }], error: null }) };
    const ids = await loadPeopleWithTwoStep(client);
    expect([...ids]).toEqual([P1]);
    expect(canTurnOffFor('parent', P1, ids)).toBe(true);
    expect(canTurnOffFor('parent', P2, ids)).toBe(false);
    expect(canTurnOffFor('other_adult', P1, ids)).toBe(false);
    expect([...(await loadPeopleWithTwoStep({ rpc: async () => ({ data: null, error: { code: '42501' } }) }))]).toEqual([]);
  });

  it('sends only the person\'s id with the parent\'s token, and words each answer', async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const answering = (status: number, body: unknown) => async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return new Response(status === 204 ? null : JSON.stringify(body), { status });
    };
    const ana = { id: P1, displayName: 'Ana' };
    expect(await turnOffTwoStepFor(answering(204, null), 'https://x.invalid/api/people/remove-two-step', 'tok', ana)).toEqual({
      ok: true,
      message: 'Two-step sign-in is off for Ana. They’re signed out everywhere.',
    });
    expect(JSON.parse(String(seen[0]?.init.body))).toEqual({ personId: P1 });
    expect((seen[0]?.init.headers as Record<string, string>).authorization).toBe('Bearer tok');
    expect(await turnOffTwoStepFor(answering(403, { error: 'not_allowed' }), 'u', 't', ana)).toEqual({ ok: false, message: TWO_STEP_TEXT.personNotAllowed });
    expect(await turnOffTwoStepFor(answering(500, { error: 'not_finished' }), 'u', 't', ana)).toEqual({ ok: false, message: TWO_STEP_TEXT.personNotFinished });
    expect(await turnOffTwoStepFor(answering(409, { error: 'nothing_to_remove' }), 'u', 't', ana)).toEqual({
      ok: false,
      message: 'Two-step sign-in is already off for Ana.',
    });
    expect(
      await turnOffTwoStepFor(async () => {
        throw new Error('offline');
      }, 'u', 't', ana),
    ).toEqual({ ok: false, message: TWO_STEP_TEXT.personFailed });
  });
});

describe('the screens (build notes 3 and 5)', () => {
  const root = join(__dirname, '..');
  const read = (path: string) => readFileSync(join(root, path), 'utf8');

  it('every page past sign-in, and the Menu, go to the code screen while the code is owed', () => {
    expect(read('app/(app)/_layout.tsx')).toMatch(/state\.status === 'needs-code'\) return <Redirect href="\/two-step" \/>/);
    expect(read('app/menu.tsx')).toMatch(/'needs-code'\) return <Redirect href="\/two-step" \/>/);
    expect(read('app/index.tsx')).toMatch(/'needs-code'\) return <Redirect href="\/two-step" \/>/);
    expect(read('app/sign-in.tsx')).toMatch(/'needs-code'\) return <Redirect href="\/two-step" \/>/);
  });

  it('the set-up page is in the shell and never logs, stores or copies the key', () => {
    const page = read('app/(app)/two-step-setup.tsx');
    expect(page).toMatch(/<ShellPage/);
    const files = ['app/(app)/two-step-setup.tsx', 'app/two-step.tsx', 'components/TwoStepSection.tsx', 'lib/two-step.ts'];
    for (const file of files) {
      const text = read(file);
      expect(text).not.toMatch(/console\.|SecureStore|AsyncStorage|Clipboard|expo-clipboard/);
    }
    // The key and picture are dropped when the page closes or the code confirms.
    expect(page).toMatch(/cancelSetup\(client\.auth\.mfa, pending\.current\)/);
    expect(page).toMatch(/pending\.current = null;\n    setPhase\(\{ phase: 'done'/);
  });

  it('adds no native module: react-native-svg was already in the app', () => {
    const pkg = JSON.parse(read('package.json')) as { dependencies: Record<string, string> };
    expect(pkg.dependencies['react-native-svg']).toBe('15.16.0');
    expect(Object.keys(pkg.dependencies).some((name) => /clipboard|otp|totp/i.test(name))).toBe(false);
    expect(readdirSync(join(root, 'app'))).toContain('two-step.tsx');
  });
});
