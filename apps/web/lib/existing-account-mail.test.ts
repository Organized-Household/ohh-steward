import { describe, expect, it, vi } from 'vitest';
import { RegisterLimiter, handleRegister, type HouseholdOutcome, type RegisterDeps, type SignUpOutcome } from './register';
import { ExistingMailLimiter, EXISTING_MAIL_WINDOW_MS, sendExistingAccountMail, type ExistingAccountMailDeps } from './existing-account-mail';

// STEW-186 (DIP-STEW-186). Invented addresses only.
const USER = '7c1d2e3f-1111-4222-8333-444455556666';
const NOW = Date.parse('2026-12-22T05:00:00Z');
const RESET = 'https://steward.example/reset-password';
const form = {
  firstName: 'Rowan',
  lastName: 'Fernwood',
  email: ' Rowan@Example.COM ',
  password: 'maple-Syrup-42',
  plan: 'family',
  period: 'yearly',
  timeZone: 'America/Toronto',
  ageConfirmed: true,
};

function post(): Request {
  return new Request('https://steward.example/api/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': '203.0.113.9' },
    body: JSON.stringify(form),
  });
}

function deps(signUp: SignUpOutcome, household: HouseholdOutcome = 'created'): RegisterDeps {
  return {
    signUp: async () => signUp,
    createHousehold: async () => household,
    deleteUser: async () => undefined,
  };
}

async function register(d: RegisterDeps) {
  const told: string[] = [];
  const response = await handleRegister(post(), d, {
    limiter: new RegisterLimiter(),
    now: () => NOW,
    onExistingAccount: (email) => told.push(email),
  });
  return { status: response.status, body: await response.text(), told };
}

const fresh: SignUpOutcome = { ok: true, user: { id: USER, createdAt: new Date(NOW).toISOString(), identityCount: 1 } };
const noIdentities: SignUpOutcome = { ok: true, user: { id: USER, createdAt: '2026-11-01T00:00:00Z', identityCount: 0 } };

describe('register tells the already-registered mail, with the same answer (AC1)', () => {
  it('passes on the email in each "already" case and answers exactly like a new sign-up', async () => {
    const newOne = await register(deps(fresh));
    expect(newOne.told).toEqual([]);
    for (const d of [
      deps({ ok: false, status: 422, code: 'user_already_exists' }),
      deps({ ok: false, status: 422, code: 'email_exists' }),
      deps(noIdentities),
      deps(fresh, 'already_registered'),
    ]) {
      const result = await register(d);
      expect(result.status).toBe(200);
      expect(result.body).toBe(newOne.body);
      expect(result.told).toEqual(['rowan@example.com']);
    }
  });

  it('keeps the answer when the mail step throws', async () => {
    const response = await handleRegister(post(), deps(noIdentities), {
      limiter: new RegisterLimiter(),
      now: () => NOW,
      onExistingAccount: () => {
        throw new Error('boom');
      },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'check_email' });
  });
});

function mailDeps(ok = true) {
  const sent: [string, string][] = [];
  const logs: string[] = [];
  const d: ExistingAccountMailDeps = {
    sendReset: vi.fn(async (email: string, redirectTo: string) => {
      sent.push([email, redirectTo]);
      return { ok };
    }),
    log: (line) => logs.push(line),
  };
  return { d, sent, logs };
}

describe('sendExistingAccountMail (AC2, AC3)', () => {
  it('sends Supabase\'s reset email with the reset link', async () => {
    const { d, sent } = mailDeps();
    expect(await sendExistingAccountMail('rowan@example.com', d, { limiter: new ExistingMailLimiter(), now: () => NOW, redirectTo: RESET })).toBe('sent');
    expect(sent).toEqual([['rowan@example.com', RESET]]);
  });

  it('sends at most one per address per window', async () => {
    const { d, sent } = mailDeps();
    const limiter = new ExistingMailLimiter();
    const at = (t: number) => sendExistingAccountMail('Rowan@example.com', d, { limiter, now: () => t, redirectTo: RESET });
    expect(await at(NOW)).toBe('sent');
    expect(await at(NOW + 60_000)).toBe('skipped');
    expect(await at(NOW + EXISTING_MAIL_WINDOW_MS)).toBe('sent');
    expect(sent).toHaveLength(2);
  });

  it('never mails a hidden member login (no real inbox)', async () => {
    const { d, sent } = mailDeps();
    for (const email of ['a1b2@kids.ohh-steward.invalid', 'c3d4@members.ohh-steward.invalid']) {
      expect(await sendExistingAccountMail(email, d, { limiter: new ExistingMailLimiter(), now: () => NOW, redirectTo: RESET })).toBe('skipped');
    }
    expect(sent).toEqual([]);
  });

  it('logs a failure without the address', async () => {
    const { d, logs } = mailDeps(false);
    expect(await sendExistingAccountMail('rowan@example.com', d, { limiter: new ExistingMailLimiter(), now: () => NOW, redirectTo: RESET })).toBe('failed');
    expect(logs).toEqual(['[register] existing-account mail not sent']);
    expect(logs.join(' ')).not.toContain('rowan');
  });
});
