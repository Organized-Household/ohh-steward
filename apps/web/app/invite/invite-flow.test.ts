import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AUTH_MESSAGES, CONNECTION_TEXT, INVITE_MESSAGES, TWO_STEP_CODE_TEXT } from '@ohh/shared';
import { INVITE_TEXT, InviteScreen, type Step } from './InviteContent';
import {
  acceptWithCode,
  acceptWithExistingAccount,
  acceptWithNewPassword,
  leaveCodeStep,
  lookupInvite,
  tokenFromHash,
  type FetchLike,
  type InviteView,
  type SignInAuth,
} from './invite-flow';
import InvitePage, { metadata } from './page';

// DIP-S5.1 D-2, R-3, R-6. Invented names only.
const TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ_-01234';
const BEA: InviteView = {
  householdName: 'Saving Elms',
  inviterName: 'Ava',
  displayName: 'Bea',
  email: 'bea@example.com',
  role: 'other_adult',
  expiresAt: '2026-12-20T17:00:00.000Z',
};
const textOf = (html: string) =>
  html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');

function answering(status: number, body: unknown) {
  const seen: { url: string; init: RequestInit }[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    seen.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  };
  return { seen, fetchImpl };
}

function screen(view: Step, message: string | null = null) {
  return renderToStaticMarkup(
    createElement(InviteScreen, {
      view,
      invite: BEA,
      message,
      busy: false,
      fields: { password: '', repeat: '', code: '' },
      onField: () => undefined,
      onChoose: () => undefined,
      onSubmit: () => undefined,
      storeLinks: { appStore: '', googlePlay: '' },
    }),
  );
}

describe('the invite page (R-6)', () => {
  it('is not indexed and has one heading', () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
    const html = renderToStaticMarkup(InvitePage());
    expect(html.match(/<h1/g)).toHaveLength(1);
  });

  it('shows the household, the role, the inviter and the email, then the same three choices for everyone (R-3)', () => {
    const text = textOf(screen({ step: 'choose' }));
    expect(text).toContain('Ava invited you to Saving Elms as Other adult.');
    expect(text).toContain('bea@example.com');
    expect(text).toContain(INVITE_TEXT.onlyYou);
    expect(text).toContain(INVITE_TEXT.setPassword);
    expect(text).toContain(INVITE_TEXT.haveAccount);
    expect(text).toContain("This isn't me");
    expect(screen({ step: 'choose' })).not.toMatch(/type="email"/);
  });

  it('shows "Nothing was changed" after This isn\'t me', () => {
    expect(textOf(screen({ step: 'notMe' }))).toContain('Nothing was changed. You can close this page.');
  });

  it('asks for a new password twice, or for their own password, with the show/hide eye', () => {
    const fresh = screen({ step: 'new' });
    expect(textOf(fresh)).toContain('New password');
    expect(textOf(fresh)).toContain('Type it again');
    expect(fresh).toMatch(/aria-label="Show password"/);
    const existing = screen({ step: 'existing' });
    expect(textOf(existing)).toContain('Your Steward password');
    expect(existing).toMatch(/autoComplete="current-password"/);
    expect(textOf(screen({ step: 'done', email: 'bea@example.com' }))).toContain(
      'Open Steward on your phone and sign in with bea@example.com.',
    );
  });

  it('never puts text into the page as HTML, and clears the token from the address bar', () => {
    const source = readFileSync(new URL('./InviteContent.tsx', import.meta.url), 'utf8');
    expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
    expect(source).toMatch(/window\.history\.replaceState\(null, '', window\.location\.pathname\)/);
    expect(source).toMatch(/persistSession: false/);
  });
});

describe('reading and looking up the link', () => {
  it('takes only a 43-character token after #', () => {
    expect(tokenFromHash(`#${TOKEN}`)).toBe(TOKEN);
    expect(tokenFromHash('#access_token=x&type=recovery')).toBeNull();
    expect(tokenFromHash('')).toBeNull();
  });

  it('posts the token and reads the invite', async () => {
    const { seen, fetchImpl } = answering(200, BEA);
    expect(await lookupInvite(TOKEN, fetchImpl)).toEqual({ kind: 'ready', invite: BEA });
    expect(seen[0]?.url).toBe('/api/invites/lookup');
    expect(JSON.parse(String(seen[0]?.init.body))).toEqual({ token: TOKEN });
  });

  it('says the invite ended for a closed one or a missing token, without asking', async () => {
    expect(await lookupInvite(TOKEN, answering(410, { error: 'invite_closed' }).fetchImpl)).toEqual({
      kind: 'stopped',
      message: INVITE_MESSAGES.inviteClosed,
    });
    const none = answering(200, BEA);
    expect(await lookupInvite(null, none.fetchImpl)).toEqual({ kind: 'stopped', message: INVITE_MESSAGES.inviteClosed });
    expect(none.seen).toEqual([]);
    // Any other answer from the server keeps the general failure line.
    expect(await lookupInvite(TOKEN, answering(500, {}).fetchImpl)).toEqual({ kind: 'stopped', message: INVITE_MESSAGES.failed });
  });

  // DIP-STEW-139 D-7: a request that never reached the server is "offline", so the page offers Try again
  // with the token it still holds.
  it('answers offline when the lookup never reached the server, and keeps closed invites closed', async () => {
    expect(
      await lookupInvite(TOKEN, async () => {
        throw new TypeError('Failed to fetch');
      }),
    ).toEqual({ kind: 'offline' });
    expect(await lookupInvite(TOKEN, answering(410, { error: 'invite_closed' }).fetchImpl)).toEqual({
      kind: 'stopped',
      message: INVITE_MESSAGES.inviteClosed,
    });
  });

  it('shows the offline line with Try again only for a dropped connection', () => {
    const offline = textOf(screen({ step: 'offline' }));
    expect(offline).toContain(CONNECTION_TEXT.offline);
    expect(offline).toContain(CONNECTION_TEXT.tryAgain);
    expect(textOf(screen({ step: 'stopped', message: INVITE_MESSAGES.inviteClosed }))).not.toContain(CONNECTION_TEXT.tryAgain);
  });
});

describe('Set a password', () => {
  it('checks the two passwords before sending', async () => {
    const { seen, fetchImpl } = answering(200, { email: 'bea@example.com' });
    expect(await acceptWithNewPassword(TOKEN, BEA.email, 'maple-one-1', 'maple-two-2', fetchImpl)).toEqual({
      kind: 'retry',
      message: AUTH_MESSAGES.passwordsDiffer,
    });
    expect(await acceptWithNewPassword(TOKEN, BEA.email, 'maple', 'maple', fetchImpl)).toEqual({
      kind: 'retry',
      message: AUTH_MESSAGES.passwordRule,
    });
    expect(seen).toEqual([]);
    expect(await acceptWithNewPassword(TOKEN, BEA.email, 'maple-Syrup-42', 'maple-Syrup-42', fetchImpl)).toEqual({
      kind: 'joined',
      email: 'bea@example.com',
    });
    expect(JSON.parse(String(seen[0]?.init.body))).toEqual({ token: TOKEN, password: 'maple-Syrup-42' });
    expect((seen[0]?.init.headers as Record<string, string>).authorization).toBeUndefined();
  });

  it('turns each refusal into the page\'s own words', async () => {
    const cases: [number, unknown, string][] = [
      [409, { error: 'email_exists' }, 'This email already has a Steward account. Sign in instead.'],
      [409, { error: 'already_in_household' }, 'This email already belongs to a household.'],
      [409, { error: 'limit_reached', hint: 'All 7 places are used' }, 'All 7 places are used.'],
      [409, { error: 'limit_reached', hint: 'A family can have 2 parents' }, 'A family can have 2 parents.'],
      [409, { error: 'limit_reached', hint: '<b>other</b>' }, 'All 7 places are used.'],
      [410, { error: 'invite_closed' }, INVITE_MESSAGES.inviteClosed],
      [400, { error: 'weak_password' }, AUTH_MESSAGES.passwordWeak],
      [503, { error: '<b>other</b>' }, INVITE_MESSAGES.failed],
    ];
    for (const [status, body, message] of cases) {
      const result = await acceptWithNewPassword(TOKEN, BEA.email, 'pw-Long-123', 'pw-Long-123', answering(status, body).fetchImpl);
      expect('message' in result ? result.message : null).toBe(message);
    }
  });
});

describe('I already have a Steward account (R-3)', () => {
  function fakeAuth(
    session: { access_token: string } | null,
    error: { code?: string } | null = null,
    levels: { currentLevel: string | null; nextLevel: string | null } | 'error' = { currentLevel: 'aal1', nextLevel: 'aal1' },
    goodCode = '246810',
  ) {
    const calls: string[] = [];
    const auth: SignInAuth = {
      mfa: {
        getAuthenticatorAssuranceLevel: async () => {
          calls.push('levels');
          return levels === 'error' ? { data: null, error: { message: 'down' } } : { data: levels, error: null };
        },
        listFactors: async () => ({ data: { totp: [{ id: 'f1', status: 'verified' }] }, error: null }),
        challengeAndVerify: async ({ factorId, code }) => {
          calls.push(`verify:${factorId}:${code}`);
          return code === goodCode
            ? { data: { access_token: 'bea-aal2' }, error: null }
            : { data: null, error: { status: 422, code: 'mfa_verification_failed' } };
        },
      },
      signInWithPassword: async (credentials) => {
        calls.push(`signIn:${credentials.email}`);
        return { data: { session }, error };
      },
      signOut: async (options) => {
        calls.push(`signOut:${options.scope}`);
        return {};
      },
    };
    return { auth, calls };
  }

  it('signs in as the invited email, accepts with that sign-in, then signs out of the page', async () => {
    const { auth, calls } = fakeAuth({ access_token: 'bea-session' });
    const { seen, fetchImpl } = answering(200, { email: 'bea@example.com' });
    expect(await acceptWithExistingAccount(TOKEN, BEA.email, 'her-own-password', auth, fetchImpl)).toEqual({
      kind: 'joined',
      email: 'bea@example.com',
    });
    expect(calls).toEqual(['signIn:bea@example.com', 'levels', 'signOut:local']);
    expect(JSON.parse(String(seen[0]?.init.body))).toEqual({ token: TOKEN });
    expect((seen[0]?.init.headers as Record<string, string>).authorization).toBe('Bearer bea-session');
  });

  it('stops at a wrong password, and passes on a household that already has them', async () => {
    const wrong = fakeAuth(null, { code: 'invalid_credentials' });
    const none = answering(200, {});
    expect(await acceptWithExistingAccount(TOKEN, BEA.email, 'nope', wrong.auth, none.fetchImpl)).toEqual({
      kind: 'retry',
      message: AUTH_MESSAGES.wrongCredentials,
    });
    expect(none.seen).toEqual([]);
    const { auth, calls } = fakeAuth({ access_token: 's' });
    expect(
      await acceptWithExistingAccount(TOKEN, BEA.email, 'pw', auth, answering(409, { error: 'already_in_household' }).fetchImpl),
    ).toEqual({ kind: 'ended', message: 'This email already belongs to a household.' });
    expect(calls).toContain('signOut:local');
  });

  it('asks for the two-step code before accepting, keeping that sign-in in memory (DIP-S3.6 D-6)', async () => {
    const { auth, calls } = fakeAuth({ access_token: 'bea-aal1' }, null, { currentLevel: 'aal1', nextLevel: 'aal2' });
    const { seen, fetchImpl } = answering(200, { email: 'bea@example.com' });
    expect(await acceptWithExistingAccount(TOKEN, BEA.email, 'her-own-password', auth, fetchImpl)).toEqual({ kind: 'code' });
    expect(seen).toEqual([]);
    expect(calls).toEqual(['signIn:bea@example.com', 'levels']);

    expect(await acceptWithCode(TOKEN, BEA.email, '111 111', auth, fetchImpl)).toEqual({
      kind: 'retry',
      message: TWO_STEP_CODE_TEXT.wrongCode,
    });
    expect(seen).toEqual([]);
    expect(calls).not.toContain('signOut:local');

    expect(await acceptWithCode(TOKEN, BEA.email, '246 810', auth, fetchImpl)).toEqual({ kind: 'joined', email: 'bea@example.com' });
    // Build note 4: the accept uses the token that came back from the code check.
    expect((seen[0]?.init.headers as Record<string, string>).authorization).toBe('Bearer bea-aal2');
    expect(calls.slice(-2)).toEqual(['verify:f1:246810', 'signOut:local']);
  });

  it('checks the code shape first, and Back drops the half-finished sign-in', async () => {
    const { auth, calls } = fakeAuth({ access_token: 'x' }, null, { currentLevel: 'aal1', nextLevel: 'aal2' });
    expect(await acceptWithCode(TOKEN, BEA.email, '12', auth, answering(200, {}).fetchImpl)).toEqual({
      kind: 'retry',
      message: TWO_STEP_CODE_TEXT.codeShape,
    });
    expect(calls.some((call) => call.startsWith('verify'))).toBe(false);
    await leaveCodeStep(auth);
    expect(calls).toEqual(['signOut:local']);
  });

  it('signs out and stops when the sign-in level cannot be read', async () => {
    const { auth, calls } = fakeAuth({ access_token: 'x' }, null, 'error');
    const { seen, fetchImpl } = answering(200, {});
    expect(await acceptWithExistingAccount(TOKEN, BEA.email, 'pw', auth, fetchImpl)).toEqual({
      kind: 'retry',
      message: INVITE_MESSAGES.failed,
    });
    expect(seen).toEqual([]);
    expect(calls).toEqual(['signIn:bea@example.com', 'levels', 'signOut:local']);
  });

  it('shows the code step with a number pad and no password field', () => {
    const html = screen({ step: 'code' });
    expect(textOf(html)).toContain(TWO_STEP_CODE_TEXT.prompt);
    expect(textOf(html)).toContain(TWO_STEP_CODE_TEXT.label);
    expect(html).toMatch(/inputmode="numeric"/i);
    expect(html).not.toMatch(/type="password"/);
  });
});
