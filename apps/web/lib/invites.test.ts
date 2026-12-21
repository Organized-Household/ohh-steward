import { describe, expect, it } from 'vitest';
import { RegisterLimiter } from './register';
import {
  handleInviteAccept,
  handleInviteLookup,
  handleSendInvite,
  inviteEmail,
  resendSender,
  sha256Hex,
  type AcceptOutcome,
  type EmailSender,
  type InviteDeps,
  type InviteDetails,
} from './invites';

// DIP-S5.1 D-2, D-5, R-1, R-2, R-3, R-5. Invented names only.
const TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ_-01234';
const NEW_TOKEN = 'ZYXWVUTSRQPONMLKJIHGFEDCBAzyxwvutsrqpon_-98';
const INVITE_ID = '6f1c2b8e-0c4e-4a57-9d55-1f0a9e3b7c21';
const LOGIN = '7a1b2c3d-0000-4000-8000-000000000001';
const PASSWORD = 'maple-Syrup-42';

const BEA: InviteDetails = {
  inviteId: INVITE_ID,
  householdName: 'Saving Elms',
  inviterName: 'Ava',
  displayName: 'Bea',
  email: 'bea@example.com',
  role: 'parent',
  expiresAt: '2026-12-20T17:00:00.000Z',
};

function post(path: string, body: unknown, token: string | null = null): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-real-ip': '203.0.113.9' };
  if (token !== null) headers.authorization = token.startsWith('raw:') ? token.slice(4) : `Bearer ${token}`;
  return new Request(`https://example.invalid${path}`, {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function fakeDeps(over: Partial<InviteDeps> = {}) {
  const calls = {
    lookup: [] as string[],
    getUser: [] as string[],
    createLogin: [] as [string, string][],
    twoStepOk: [] as string[],
    accept: [] as [string, string][],
    deleteLogin: [] as string[],
    renew: [] as [string, string][],
    log: [] as string[],
  };
  const deps: InviteDeps = {
    lookup: async (hash) => {
      calls.lookup.push(hash);
      return hash === (await sha256Hex(TOKEN)) || hash === (await sha256Hex(NEW_TOKEN)) ? BEA : null;
    },
    getUser: async (token) => {
      calls.getUser.push(token);
      if (token === 'bea-token') return { id: 'bea-auth', email: 'Bea@Example.com' };
      if (token === 'other-token') return { id: 'other-auth', email: 'someone@example.com' };
      if (token === 'parent-token') return { id: 'parent-auth', email: 'ava@example.com' };
      return null;
    },
    createLogin: async (email, password) => {
      calls.createLogin.push([email, password]);
      return { ok: true, userId: LOGIN };
    },
    twoStepOk: async (token) => {
      calls.twoStepOk.push(token);
      return true;
    },
    accept: async (hash, userId) => {
      calls.accept.push([hash, userId]);
      return { ok: true, personId: 'person-1' };
    },
    deleteLogin: async (userId) => {
      calls.deleteLogin.push(userId);
    },
    renew: async (token, inviteId) => {
      calls.renew.push([token, inviteId]);
      return { ok: true, token: NEW_TOKEN, expiresAt: BEA.expiresAt };
    },
    log: (line) => {
      calls.log.push(line);
    },
    ...over,
  };
  return { calls, deps };
}

async function read(response: Response) {
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : null, text };
}

const limiter = () => new RegisterLimiter();

describe('looking up an invite (R-6)', () => {
  it('gives the household, the inviter, the name, the email and the role by the token hash', async () => {
    const { calls, deps } = fakeDeps();
    const result = await read(await handleInviteLookup(post('/api/invites/lookup', { token: TOKEN }), deps, { limiter: limiter() }));
    expect(result.status).toBe(200);
    expect(result.json).toEqual({
      householdName: 'Saving Elms',
      inviterName: 'Ava',
      displayName: 'Bea',
      email: 'bea@example.com',
      role: 'parent',
      expiresAt: BEA.expiresAt,
    });
    expect(calls.lookup).toEqual([await sha256Hex(TOKEN)]);
    expect(calls.lookup[0]).toMatch(/^[0-9a-f]{64}$/);
  });

  it('gives one answer for any closed or unknown invite, and refuses a bad token shape', async () => {
    const { deps } = fakeDeps({ lookup: async () => null });
    expect((await read(await handleInviteLookup(post('/x', { token: TOKEN }), deps, { limiter: limiter() }))).json).toEqual({
      error: 'invite_closed',
    });
    for (const body of [{ token: 'short' }, {}, 'not json', { token: `${TOKEN}x` }]) {
      expect((await handleInviteLookup(post('/x', body), deps, { limiter: limiter() })).status).toBe(400);
    }
  });

  it('is limited per address like sign-up (R-2)', async () => {
    const { deps } = fakeDeps();
    const small = new RegisterLimiter({ tries: 1, windowMs: 1000, maxAddresses: 10 });
    expect((await handleInviteLookup(post('/x', { token: TOKEN }), deps, { limiter: small, now: () => 1 })).status).toBe(200);
    expect((await read(await handleInviteLookup(post('/x', { token: TOKEN }), deps, { limiter: small, now: () => 2 }))).json).toEqual({
      error: 'too_many_tries',
    });
  });

  it('answers not_configured without settings and unavailable when the database fails', async () => {
    expect((await handleInviteLookup(post('/x', { token: TOKEN }), null, { limiter: limiter() })).status).toBe(503);
    const { deps } = fakeDeps({
      lookup: async () => {
        throw new Error('down');
      },
    });
    expect((await read(await handleInviteLookup(post('/x', { token: TOKEN }), deps, { limiter: limiter() }))).json).toEqual({
      error: 'unavailable',
    });
  });
});

describe('accepting with a new password (AC2, B-5)', () => {
  it('makes a confirmed sign-in for the invited email, then accepts', async () => {
    const { calls, deps } = fakeDeps();
    const result = await read(
      await handleInviteAccept(post('/api/invites/accept', { token: TOKEN, password: PASSWORD, email: 'x@evil.example' }), deps, {
        limiter: limiter(),
      }),
    );
    expect(result).toMatchObject({ status: 200, json: { email: 'bea@example.com' } });
    expect(calls.createLogin).toEqual([['bea@example.com', PASSWORD]]);
    expect(calls.accept).toEqual([[await sha256Hex(TOKEN), LOGIN]]);
    expect(calls.deleteLogin).toEqual([]);
    expect(result.text).not.toContain(PASSWORD);
    expect(result.text).not.toContain(TOKEN);
  });

  it('checks the token and the password before anything is made', async () => {
    const { calls, deps } = fakeDeps();
    expect((await read(await handleInviteAccept(post('/x', { token: TOKEN }), deps, { limiter: limiter() }))).json).toEqual({
      error: 'password_missing',
    });
    expect(
      (await read(await handleInviteAccept(post('/x', { token: TOKEN, password: 'é'.repeat(37) }), deps, { limiter: limiter() }))).json,
    ).toEqual({ error: 'password_too_long' });
    expect(
      (await read(await handleInviteAccept(post('/x', { token: TOKEN, password: 'shortpw' }), deps, { limiter: limiter() }))).json,
    ).toEqual({ error: 'weak_password' });
    expect((await handleInviteAccept(post('/x', { token: 'bad', password: PASSWORD }), deps, { limiter: limiter() })).status).toBe(400);
    expect(calls.lookup).toEqual([]);
    expect(calls.createLogin).toEqual([]);
  });

  it('makes nothing for a closed invite', async () => {
    const { calls, deps } = fakeDeps({ lookup: async () => null });
    expect((await read(await handleInviteAccept(post('/x', { token: TOKEN, password: PASSWORD }), deps, { limiter: limiter() }))).json).toEqual({
      error: 'invite_closed',
    });
    expect(calls.createLogin).toEqual([]);
  });

  it('says to sign in instead when the email already has an account (R-3)', async () => {
    for (const code of ['email_exists', 'user_already_exists']) {
      const { calls, deps } = fakeDeps({ createLogin: async () => ({ ok: false, code }) });
      const result = await read(await handleInviteAccept(post('/x', { token: TOKEN, password: PASSWORD }), deps, { limiter: limiter() }));
      expect(result).toMatchObject({ status: 409, json: { error: 'email_exists' } });
      expect(calls.accept).toEqual([]);
    }
    const { deps } = fakeDeps({ createLogin: async () => ({ ok: false, code: 'weak_password' }) });
    expect((await read(await handleInviteAccept(post('/x', { token: TOKEN, password: 'abc' }), deps, { limiter: limiter() }))).json).toEqual({
      error: 'weak_password',
    });
  });

  it('deletes only the sign-in it made when the accept is refused (R-1)', async () => {
    const refusals: [AcceptOutcome, number, Record<string, unknown>][] = [
      [{ ok: false, error: 'limit_reached', hint: 'All 7 places are used' }, 409, { error: 'limit_reached', hint: 'All 7 places are used' }],
      [{ ok: false, error: 'invite_closed' }, 410, { error: 'invite_closed' }],
      [{ ok: false, error: 'not_allowed' }, 410, { error: 'invite_closed' }],
      [{ ok: false, error: 'already_in_household' }, 409, { error: 'already_in_household' }],
    ];
    for (const [outcome, status, json] of refusals) {
      const { calls, deps } = fakeDeps({ accept: async () => outcome });
      const result = await read(await handleInviteAccept(post('/x', { token: TOKEN, password: PASSWORD }), deps, { limiter: limiter() }));
      expect(result).toMatchObject({ status, json });
      expect(calls.deleteLogin).toEqual([LOGIN]);
    }
  });

  it('deletes the sign-in when the accept fails, and logs only the id when that fails too', async () => {
    const { calls, deps } = fakeDeps({
      accept: async () => {
        throw new Error('down');
      },
      deleteLogin: async () => {
        throw new Error('down');
      },
    });
    const result = await read(await handleInviteAccept(post('/x', { token: TOKEN, password: PASSWORD }), deps, { limiter: limiter() }));
    expect(result).toMatchObject({ status: 503, json: { error: 'unavailable' } });
    expect(calls.log).toEqual([`invite accept: a sign-in made by this request could not be deleted (${LOGIN})`]);
    expect(calls.log.join(' ')).not.toMatch(new RegExp(`${PASSWORD}|${TOKEN}|bea@example`));
  });
});

describe('accepting with an existing account (R-3)', () => {
  it('accepts for the signed-in account with the invited email, and makes no sign-in', async () => {
    const { calls, deps } = fakeDeps();
    const result = await read(await handleInviteAccept(post('/x', { token: TOKEN, password: 'ignored' }, 'bea-token'), deps, { limiter: limiter() }));
    expect(result).toMatchObject({ status: 200, json: { email: 'bea@example.com' } });
    expect(calls.accept).toEqual([[await sha256Hex(TOKEN), 'bea-auth']]);
    expect(calls.createLogin).toEqual([]);
    expect(calls.deleteLogin).toEqual([]);
  });

  it('refuses a sign-in with another email, and passes on a household refusal', async () => {
    const { calls, deps } = fakeDeps();
    expect((await read(await handleInviteAccept(post('/x', { token: TOKEN }, 'other-token'), deps, { limiter: limiter() }))).json).toEqual({
      error: 'wrong_account',
    });
    expect(calls.accept).toEqual([]);
    const taken = fakeDeps({ accept: async () => ({ ok: false, error: 'already_in_household' }) });
    const result = await read(await handleInviteAccept(post('/x', { token: TOKEN }, 'bea-token'), taken.deps, { limiter: limiter() }));
    expect(result).toMatchObject({ status: 409, json: { error: 'already_in_household' } });
    expect(taken.calls.deleteLogin).toEqual([]);
  });

  it('refuses a password-only sign-in of an account with two-step on, and accepts once the code is passed (DIP-S3.6 D-6)', async () => {
    const owed = fakeDeps({ twoStepOk: async () => false });
    const result = await read(await handleInviteAccept(post('/x', { token: TOKEN }, 'bea-token'), owed.deps, { limiter: limiter() }));
    expect(result).toMatchObject({ status: 403, json: { error: 'two_step_needed' } });
    expect(owed.calls.accept).toEqual([]);
    const { calls, deps } = fakeDeps();
    expect((await handleInviteAccept(post('/x', { token: TOKEN }, 'bea-token'), deps, { limiter: limiter() })).status).toBe(200);
    expect(calls.twoStepOk).toEqual(['bea-token']);
    const down = fakeDeps({ twoStepOk: async () => Promise.reject(new Error('down')) });
    expect((await handleInviteAccept(post('/x', { token: TOKEN }, 'bea-token'), down.deps, { limiter: limiter() })).status).toBe(503);
    expect(down.calls.accept).toEqual([]);
  });

  it('refuses a token Auth does not accept, or a broken header', async () => {
    const { deps } = fakeDeps();
    expect((await handleInviteAccept(post('/x', { token: TOKEN }, 'expired'), deps, { limiter: limiter() })).status).toBe(401);
    expect((await handleInviteAccept(post('/x', { token: TOKEN }, 'raw:Basic abc'), deps, { limiter: limiter() })).status).toBe(401);
  });
});

describe('sending an invite email (B-3, R-5)', () => {
  function sender(answer: string | null | Error) {
    const sent: { to: string; subject: string; text: string }[] = [];
    const value: EmailSender = {
      send: async (message) => {
        sent.push(message);
        if (answer instanceof Error) throw answer;
        return answer;
      },
    };
    return { sent, value };
  }

  it('renews the link with the parent token and emails only the invited address', async () => {
    const { calls, deps } = fakeDeps();
    const mail = sender('re_123');
    const result = await read(await handleSendInvite(post('/x', { inviteId: INVITE_ID }, 'parent-token'), deps, mail.value, 'production'));
    expect(result).toMatchObject({ status: 200, json: { sent: true, expiresAt: BEA.expiresAt } });
    expect(calls.renew).toEqual([['parent-token', INVITE_ID]]);
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]?.to).toBe('bea@example.com');
    expect(mail.sent[0]?.subject).toBe('Ava invited you to Saving Elms on Steward');
    expect(mail.sent[0]?.text).toContain(`https://ohh-steward.vercel.app/invite#${NEW_TOKEN}`);
    expect(mail.sent[0]?.text).not.toContain(TOKEN);
    expect(result.text).not.toContain(NEW_TOKEN);
  });

  it('answers not_configured before renewing, so a shared link keeps working', async () => {
    const { calls, deps } = fakeDeps();
    expect((await read(await handleSendInvite(post('/x', { inviteId: INVITE_ID }, 'parent-token'), deps, null, 'production'))).json).toEqual({
      error: 'not_configured',
    });
    expect(calls.renew).toEqual([]);
  });

  it('says send_failed unless the provider gave an id', async () => {
    for (const answer of [null, new Error('down')]) {
      const { deps } = fakeDeps();
      const result = await read(await handleSendInvite(post('/x', { inviteId: INVITE_ID }, 'parent-token'), deps, sender(answer).value, 'production'));
      expect(result).toMatchObject({ status: 502, json: { error: 'send_failed' } });
    }
  });

  it('passes on a refusal and checks the request', async () => {
    const mail = sender('re_1');
    const notParent = fakeDeps({ renew: async () => ({ ok: false, error: 'not_allowed' }) });
    expect((await handleSendInvite(post('/x', { inviteId: INVITE_ID }, 'parent-token'), notParent.deps, mail.value, 'production')).status).toBe(403);
    const ended = fakeDeps({ renew: async () => ({ ok: false, error: 'invite_closed' }) });
    expect((await handleSendInvite(post('/x', { inviteId: INVITE_ID }, 'parent-token'), ended.deps, mail.value, 'production')).status).toBe(410);
    const { deps } = fakeDeps();
    expect((await handleSendInvite(post('/x', { inviteId: INVITE_ID }), deps, mail.value, 'production')).status).toBe(401);
    expect((await handleSendInvite(post('/x', { inviteId: INVITE_ID }, 'expired'), deps, mail.value, 'production')).status).toBe(401);
    expect((await handleSendInvite(post('/x', { inviteId: 'nope' }, 'parent-token'), deps, mail.value, 'production')).status).toBe(400);
    expect(mail.sent).toEqual([]);
  });

  it('writes a plain email with the end date', () => {
    const email = inviteEmail(BEA, 'https://example.invalid/invite#t', '2026-12-20T17:00:00.000Z');
    expect(email.text).toMatch(/^Hi Bea,\n\nAva invited you to Saving Elms on Steward\. Set your password here: https:\/\/example\.invalid\/invite#t\. The link works once and ends on December 2\d\./);
    expect(email.text).toContain('If you were not expecting this, you can ignore this email.');
  });
});

describe('the Resend sender (B-3, R-5)', () => {
  function withEnv(values: Record<string, string | undefined>, run: () => Promise<void> | void) {
    const before = { key: process.env.RESEND_API_KEY, from: process.env.INVITE_FROM };
    process.env.RESEND_API_KEY = values.key;
    process.env.INVITE_FROM = values.from;
    if (values.key === undefined) delete process.env.RESEND_API_KEY;
    if (values.from === undefined) delete process.env.INVITE_FROM;
    return Promise.resolve(run()).finally(() => {
      if (before.key === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = before.key;
      if (before.from === undefined) delete process.env.INVITE_FROM;
      else process.env.INVITE_FROM = before.from;
    });
  }

  it('is off until both settings are set', async () => {
    await withEnv({}, () => expect(resendSender()).toBeNull());
    await withEnv({ key: 'test-key' }, () => expect(resendSender()).toBeNull());
    await withEnv({ from: 'Steward <hello@example.com>' }, () => expect(resendSender()).toBeNull());
    await withEnv({ key: 'test-key', from: 'not an address' }, () => expect(resendSender()).toBeNull());
  });

  it('posts the email and gives the id, or null when refused', async () => {
    await withEnv({ key: 'test-key', from: 'Steward <hello@example.com>' }, async () => {
      const seen: { url: string; init: RequestInit }[] = [];
      const ok = resendSender((async (url: string, init: RequestInit) => {
        seen.push({ url, init });
        return new Response(JSON.stringify({ id: 're_9' }), { status: 200 });
      }) as unknown as typeof fetch);
      expect(await ok?.send({ to: 'bea@example.com', subject: 's', text: 't' })).toBe('re_9');
      expect(seen[0]?.url).toBe('https://api.resend.com/emails');
      expect(JSON.parse(String(seen[0]?.init.body))).toEqual({ from: 'Steward <hello@example.com>', to: ['bea@example.com'], subject: 's', text: 't' });
      expect((seen[0]?.init.headers as Record<string, string>).authorization).toBe('Bearer test-key');
      const refused = resendSender((async () => new Response('{}', { status: 422 })) as unknown as typeof fetch);
      expect(await refused?.send({ to: 'bea@example.com', subject: 's', text: 't' })).toBeNull();
      const noId = resendSender((async () => new Response('{}', { status: 200 })) as unknown as typeof fetch);
      expect(await noId?.send({ to: 'bea@example.com', subject: 's', text: 't' })).toBeNull();
    });
  });
});
