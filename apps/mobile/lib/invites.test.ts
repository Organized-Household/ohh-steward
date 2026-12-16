import { INVITE_MESSAGES } from '@ohh/shared';
import { describe, expect, it, vi } from 'vitest';
import type { RpcClient } from './idle-settings';
import {
  cancelInvite,
  checkAdultInviteForm,
  checkChildInviteForm,
  createInvite,
  invitedLine,
  inviteRefusalMessage,
  loadInvites,
  placesUsed,
  renewInvite,
  sendInviteEmail,
  shareMessage,
} from './invites';

const ID = '11111111-1111-4111-8111-111111111111';
const TOKEN = 'A'.repeat(43);
const ENDS = '2026-12-20T15:00:00Z';

function rpc(data: unknown, error: unknown = null): RpcClient & { rpc: ReturnType<typeof vi.fn> } {
  return { rpc: vi.fn(async () => ({ data, error })) } as never;
}

function response(status: number, body: unknown): Response {
  return new Response(body === null ? null : JSON.stringify(body), { status });
}

const ROW = { id: ID, display_name: 'Bea', role: 'parent', email: 'bea@example.com', expires_at: ENDS };

describe('loadInvites', () => {
  it('reads the open invites', async () => {
    expect(await loadInvites(rpc([ROW]))).toEqual([{ id: ID, displayName: 'Bea', role: 'parent', email: 'bea@example.com', expiresAt: ENDS }]);
  });
  it('gives null on an error, an odd row or a throw', async () => {
    expect(await loadInvites(rpc(null, { message: 'x' }))).toBeNull();
    expect(await loadInvites(rpc([{ ...ROW, role: 'owner' }]))).toBeNull();
    expect(await loadInvites(rpc([{ ...ROW, id: 'nope' }]))).toBeNull();
    expect(await loadInvites({ rpc: vi.fn(async () => Promise.reject(new Error('down'))) } as never)).toBeNull();
  });
});

describe('invitedLine', () => {
  it('names the role and the end date', () => {
    expect(invitedLine({ id: ID, displayName: 'Bea', role: 'other_adult', email: 'b@x.co', expiresAt: ENDS })).toBe('Invited · Other adult · ends December 20');
  });
});

describe('form checks', () => {
  it('accepts an adult with a name and email', () => {
    const result = checkAdultInviteForm({ displayName: ' Bea ', email: 'Bea@Example.com', role: 'parent' });
    expect(result).toEqual({ ok: true, input: expect.objectContaining({ displayName: 'Bea', email: 'bea@example.com', role: 'parent' }) });
  });
  it('names the fields that are wrong', () => {
    const result = checkAdultInviteForm({ displayName: '', email: 'nope', role: 'other_adult' });
    expect(result).toEqual({ ok: false, errors: { displayName: INVITE_MESSAGES.nameInvalid, email: INVITE_MESSAGES.emailInvalid } });
  });
  it('needs a birth month and year for a child (DIP-S5.7)', () => {
    const result = checkChildInviteForm({ displayName: 'Eve', email: 'eve@example.com', birth: null });
    expect(result).toEqual({ ok: false, errors: { birthMonth: INVITE_MESSAGES.birthMonthInvalid } });
    expect(checkChildInviteForm({ displayName: 'Eve', email: 'eve@example.com', birth: { year: 2014, month: 3 } })).toEqual({
      ok: true,
      input: { displayName: 'Eve', email: 'eve@example.com', role: 'child', birthYear: 2014, birthMonth: 3 },
    });
  });
});

describe('inviteRefusalMessage', () => {
  it('words each refusal for the screen', () => {
    expect(inviteRefusalMessage({ message: 'limit_reached' }, 'a@b.co').message).toBe(INVITE_MESSAGES.limitFamily);
    expect(inviteRefusalMessage({ message: 'limit_reached', hint: 'This plan is for one person' }, 'a@b.co').message).toBe(INVITE_MESSAGES.limitIndividual);
    expect(inviteRefusalMessage({ message: 'limit_reached', hint: 'A family can have 2 parents' }, 'a@b.co').message).toBe('A family can have 2 parents.');
    expect(inviteRefusalMessage({ message: 'limit_reached', hint: 'A family can have 5 children' }, 'a@b.co').message).toBe('A family can have 5 children.');
    expect(inviteRefusalMessage({ message: 'not_allowed' }, 'a@b.co').message).toBe(INVITE_MESSAGES.notAllowed);
    expect(inviteRefusalMessage({ message: 'already_member' }, 'a@b.co').errors.email).toBe('a@b.co is already in your household.');
    expect(inviteRefusalMessage({ message: 'details_missing' }, 'a@b.co').errors.birthMonth).toBe(INVITE_MESSAGES.birthMonthInvalid);
    expect(inviteRefusalMessage({ message: 'something new' }, 'a@b.co').message).toBe(INVITE_MESSAGES.failed);
  });
});

const INPUT = { displayName: 'Bea', email: 'bea@example.com', role: 'parent' as const, birthYear: null, birthMonth: null };

describe('createInvite', () => {
  it('passes the details and returns the link once', async () => {
    const client = rpc([{ invite_id: ID, token: TOKEN, expires_at: ENDS }]);
    expect(await createInvite(client, INPUT)).toEqual({ ok: true, inviteId: ID, token: TOKEN, expiresAt: ENDS });
    expect(client.rpc).toHaveBeenCalledWith('create_invite', { p_display_name: 'Bea', p_role: 'parent', p_birth_year: null, p_birth_month: null, p_email: 'bea@example.com' });
  });
  it('shows a refusal and refuses an odd answer', async () => {
    expect(await createInvite(rpc(null, { message: 'limit_reached' }), INPUT)).toEqual({ ok: false, message: INVITE_MESSAGES.limitFamily, errors: {} });
    expect(await createInvite(rpc([{ invite_id: ID, token: 'short', expires_at: ENDS }]), INPUT)).toEqual({ ok: false, message: INVITE_MESSAGES.failed, errors: {} });
  });
});

describe('renewInvite and cancelInvite', () => {
  it('renews with a new token', async () => {
    const client = rpc([{ token: TOKEN, expires_at: ENDS }]);
    expect(await renewInvite(client, ID)).toEqual({ ok: true, token: TOKEN, expiresAt: ENDS });
    expect(client.rpc).toHaveBeenCalledWith('renew_invite_token', { p_invite_id: ID });
  });
  it('says when an invite is closed or not theirs', async () => {
    expect(await renewInvite(rpc(null, { message: 'invite_closed' }), ID)).toEqual({ ok: false, message: INVITE_MESSAGES.inviteClosed });
    expect(await cancelInvite(rpc(null, { message: 'not_allowed' }), ID)).toEqual({ ok: false, message: INVITE_MESSAGES.notAllowed });
    expect(await cancelInvite(rpc(null), ID)).toEqual({ ok: true });
  });
});

describe('sendInviteEmail', () => {
  const invite = { id: ID, email: 'bea@example.com' };
  async function send(status: number, body: unknown) {
    return sendInviteEmail(vi.fn(async () => response(status, body)), 'https://web/api/people/send-invite', 'tok', invite);
  }
  it('says sent only when the route says so', async () => {
    expect(await send(200, { sent: true })).toEqual({ sent: true, message: 'Invite email sent to bea@example.com.', offerShare: false, linkChanged: true });
    expect((await send(200, {})).sent).toBe(false);
  });
  it('keeps the shared link when the route refused before renewing', async () => {
    for (const [status, body] of [
      [503, { error: 'not_configured' }],
      [403, {}],
      [410, {}],
      [400, {}],
      [401, {}],
    ] as const) {
      expect((await send(status, body)).linkChanged).toBe(false);
    }
    expect((await send(503, { error: 'not_configured' })).message).toBe(INVITE_MESSAGES.emailNotSetUp);
  });
  it('treats the link as changed after a failed send or a lost answer', async () => {
    expect(await send(502, { error: 'send_failed' })).toEqual({ sent: false, message: INVITE_MESSAGES.emailFailed, offerShare: true, linkChanged: true });
    const lost = await sendInviteEmail(vi.fn(async () => Promise.reject(new Error('offline'))), 'u', 't', invite);
    expect(lost.linkChanged).toBe(true);
  });
  it('sends the parent token and only the invite id', async () => {
    const fetchFn = vi.fn(async () => response(200, { sent: true }));
    await sendInviteEmail(fetchFn, 'u', 'tok', invite);
    expect(fetchFn).toHaveBeenCalledWith('u', expect.objectContaining({ body: JSON.stringify({ inviteId: ID }), headers: expect.objectContaining({ authorization: 'Bearer tok' }) }));
  });
});

describe('shareMessage and placesUsed', () => {
  it('puts the link in the message', () => {
    const text = shareMessage('development', { token: TOKEN, expiresAt: ENDS }, 'Ava', 'Saving Punzalans');
    expect(text).toContain('Ava invited you to Saving Punzalans on Steward.');
    expect(text).toContain(`/invite#${TOKEN}`);
  });
  it('counts invites as places', () => {
    expect(placesUsed(3, 2)).toBe(5);
  });
});
