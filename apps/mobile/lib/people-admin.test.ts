import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  canMakeOwner,
  canRemove,
  handOffOwner,
  loadRemoved,
  managePerson,
  PEOPLE_ADMIN_MESSAGES,
  PEOPLE_ADMIN_TEXT,
  type Viewer,
} from './people-admin';
import type { FetchLike } from './kid-sign-in';
import type { RpcClient } from './idle-settings';

// DIP-S5.5 Tests (Vitest). The database and the route are the real gates; these cover every
// decision the phone makes, and that People asks first and draws it all inside its ShellPage.
const owner: Viewer = { role: 'parent', isOwner: true };
const parent: Viewer = { role: 'parent', isOwner: false };
const child: Viewer = { role: 'child', isOwner: false };
const adult: Viewer = { role: 'other_adult', isOwner: false };
const ownerRow = { role: 'parent' as const, isOwner: true };
const parentRow = { role: 'parent' as const, isOwner: false };
const childRow = { role: 'child' as const, isOwner: false };
const adultRow = { role: 'other_adult' as const, isOwner: false };

const ID = '6f1c0d4e-1b2a-4c3d-8e9f-0a1b2c3d4e5f';
const kit = { id: ID, displayName: 'Kit Test' };

describe('who sees Remove and Make owner (B-2 a)', () => {
  it('the owner may remove anyone but the owner, and make another parent owner', () => {
    expect([childRow, adultRow, parentRow].map((p) => canRemove(owner, p))).toEqual([true, true, true]);
    expect(canRemove(owner, ownerRow)).toBe(false);
    expect(canMakeOwner(owner, parentRow)).toBe(true);
    expect([ownerRow, childRow, adultRow].map((p) => canMakeOwner(owner, p))).toEqual([false, false, false]);
  });

  it('a parent who is not the owner may remove children and other adults only, and never makes an owner', () => {
    expect([childRow, adultRow].map((p) => canRemove(parent, p))).toEqual([true, true]);
    expect([parentRow, ownerRow].map((p) => canRemove(parent, p))).toEqual([false, false]);
    expect([parentRow, childRow].map((p) => canMakeOwner(parent, p))).toEqual([false, false]);
  });

  it('children, other adults and an unknown viewer see neither', () => {
    for (const viewer of [child, adult, null]) {
      for (const row of [ownerRow, parentRow, childRow, adultRow]) {
        expect(canRemove(viewer, row)).toBe(false);
        expect(canMakeOwner(viewer, row)).toBe(false);
      }
    }
  });
});

function rpcAnswer(answer: { data: unknown; error: { code?: string } | null } | 'throw') {
  const calls: { fn: string; args?: Record<string, unknown> }[] = [];
  const client: RpcClient = {
    rpc: async (fn, args) => {
      calls.push(args === undefined ? { fn } : { fn, args });
      if (answer === 'throw') throw new Error('offline');
      return answer;
    },
  };
  return { client, calls };
}

describe('the Removed list', () => {
  it('reads the rows the database sends, flags included', async () => {
    const { client, calls } = rpcAnswer({
      data: [{ id: ID, display_name: 'Kit Test', role: 'child', can_restore: true, can_delete: false }],
      error: null,
    });
    expect(await loadRemoved(client)).toEqual([{ id: ID, displayName: 'Kit Test', role: 'child', canRestore: true, canDelete: false }]);
    expect(calls).toEqual([{ fn: 'removed_people' }]);
  });

  it('gives null for any row it can not read, an error, or no connection', async () => {
    const bad = [
      { id: 'x', display_name: 'A', role: 'child', can_restore: true, can_delete: true },
      { id: ID, display_name: ' ', role: 'child', can_restore: true, can_delete: true },
      { id: ID, display_name: 'A', role: 'boss', can_restore: true, can_delete: true },
      { id: ID, display_name: 'A', role: 'child', can_restore: 'yes', can_delete: true },
    ];
    for (const row of bad) expect(await loadRemoved(rpcAnswer({ data: [row], error: null }).client)).toBeNull();
    expect(await loadRemoved(rpcAnswer({ data: null, error: { code: '42501' } }).client)).toBeNull();
    expect(await loadRemoved(rpcAnswer('throw').client)).toBeNull();
  });
});

function route(status: number, body?: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  };
  return { fetchFn, calls };
}

describe('remove, restore and delete through the route', () => {
  it('sends only the action and the id, with the parent’s own token', async () => {
    const { fetchFn, calls } = route(204);
    expect(await managePerson(fetchFn, 'https://example.test/api/people/manage', 'tok', 'remove', kit)).toEqual({
      ok: true,
      message: PEOPLE_ADMIN_MESSAGES.removed('Kit Test'),
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://example.test/api/people/manage');
    expect(calls[0]?.init.method).toBe('POST');
    expect(calls[0]?.init.headers).toEqual({ 'content-type': 'application/json', authorization: 'Bearer tok' });
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ action: 'remove', personId: ID });
  });

  it('names the person on success for each action', async () => {
    expect((await managePerson(route(204).fetchFn, 'u', 't', 'restore', kit)).message).toBe(PEOPLE_ADMIN_MESSAGES.restored('Kit Test'));
    expect((await managePerson(route(204).fetchFn, 'u', 't', 'delete', kit)).message).toBe(PEOPLE_ADMIN_MESSAGES.deleted('Kit Test'));
  });

  it('says plainly when the sign-in step failed after the change was saved, and offers a retry (note 1)', async () => {
    expect(await managePerson(route(503, { error: 'auth_retry' }).fetchFn, 'u', 't', 'remove', kit)).toEqual({
      ok: false,
      message: 'Removed, but their sign-in wasn’t blocked. Try again.',
      retry: true,
    });
    expect(await managePerson(route(503, { error: 'auth_retry' }).fetchFn, 'u', 't', 'restore', kit)).toEqual({
      ok: false,
      message: PEOPLE_ADMIN_MESSAGES.restoredNotUnblocked,
      retry: true,
    });
  });

  it('counts a delete whose sign-in could not be deleted as done, and says so', async () => {
    expect(await managePerson(route(500, { error: 'sign_in_not_deleted' }).fetchFn, 'u', 't', 'delete', kit)).toEqual({
      ok: true,
      message: PEOPLE_ADMIN_MESSAGES.deletedSignInKept('Kit Test'),
    });
  });

  it('maps refusals without a retry', async () => {
    const cases: [number, unknown, string][] = [
      [403, { error: 'not_allowed' }, PEOPLE_ADMIN_MESSAGES.notAllowed],
      [409, { error: 'limit_reached', hint: 'A family can have 2 parents' }, 'There’s no free place for Kit Test. A family can have 2 parents.'],
      [409, { error: 'limit_reached', hint: '<b>x</b>' }, 'There’s no free place for Kit Test. All 7 places are used.'],
      [409, { error: 'limit_reached' }, PEOPLE_ADMIN_MESSAGES.noPlace('Kit Test', null)],
      [503, { error: 'not_configured' }, PEOPLE_ADMIN_MESSAGES.notConfigured],
      [503, { error: 'unavailable' }, PEOPLE_ADMIN_MESSAGES.failed],
      [500, 'not json', PEOPLE_ADMIN_MESSAGES.failed],
    ];
    for (const [status, body, message] of cases) {
      expect(await managePerson(route(status, body).fetchFn, 'u', 't', 'restore', kit)).toEqual({ ok: false, message, retry: false });
    }
  });

  it('a failed reach is not a success and offers no retry', async () => {
    const fetchFn: FetchLike = async () => {
      throw new Error('offline');
    };
    expect(await managePerson(fetchFn, 'u', 't', 'remove', kit)).toEqual({ ok: false, message: PEOPLE_ADMIN_MESSAGES.failed, retry: false });
  });
});

describe('hand off the owner role (AC2)', () => {
  it('calls hand_off_owner with the person’s id', async () => {
    const { client, calls } = rpcAnswer({ data: null, error: null });
    expect(await handOffOwner(client, kit)).toEqual({ ok: true, message: PEOPLE_ADMIN_MESSAGES.ownerMoved('Kit Test') });
    expect(calls).toEqual([{ fn: 'hand_off_owner', args: { p_person_id: ID } }]);
  });

  it('maps a refusal and a failure', async () => {
    expect(await handOffOwner(rpcAnswer({ data: null, error: { code: '42501' } }).client, kit)).toEqual({
      ok: false,
      message: PEOPLE_ADMIN_MESSAGES.notAllowed,
      retry: false,
    });
    expect((await handOffOwner(rpcAnswer('throw').client, kit)).message).toBe(PEOPLE_ADMIN_MESSAGES.failed);
  });
});

describe('People asks first and keeps it all in the page frame (static)', () => {
  const people = readFileSync(join(__dirname, '..', 'app', '(app)', 'people.tsx'), 'utf8');
  const actions = readFileSync(join(__dirname, '..', 'components', 'PersonAdminActions.tsx'), 'utf8');
  const removed = readFileSync(join(__dirname, '..', 'components', 'RemovedPeopleCard.tsx'), 'utf8');

  it('draws the row actions and the Removed list between the ShellPage tags', () => {
    const open = people.indexOf('<ShellPage title');
    const close = people.lastIndexOf('</ShellPage>');
    for (const tag of ['<PersonAdminActions', '<RemovedPeopleCard']) {
      const at = people.indexOf(tag);
      expect(at, tag).toBeGreaterThan(open);
      expect(at, tag).toBeLessThan(close);
    }
  });

  it('shows the Removed list to parents only', () => {
    expect(people).toMatch(/people=\{viewerRole === 'parent' \? removed : \[\]\}/);
  });

  it('calls remove and make-owner only from the confirm step that names the person', () => {
    expect(actions.match(/onRemove\(/g)).toHaveLength(1);
    expect(actions.match(/onMakeOwner\(/g)).toHaveLength(1);
    expect(actions).toMatch(/confirming === 'remove'[\s\S]*removeConfirm\(person\.displayName\)[\s\S]*onRemove\(person\)/);
    expect(actions).toMatch(/confirming === 'owner'[\s\S]*ownerConfirm\(person\.displayName\)[\s\S]*onMakeOwner\(person\)/);
  });

  it('deletes only after a second confirm that names the person, and only where the database allows it', () => {
    expect(removed.match(/onDelete\(/g)).toHaveLength(1);
    expect(removed).toMatch(/step === 'second'[\s\S]*deleteConfirmAgain\(person\.displayName\)[\s\S]*onDelete\(person\)/);
    expect(removed).toContain('person.canDelete && person.canRestore');
    expect(PEOPLE_ADMIN_TEXT.deleteConfirmAgain('Kit Test')).toBe('Delete Kit Test for good? This can’t be undone.');
  });
});
