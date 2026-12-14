// S3.4 (DIP-S3.4 B-1, B-2, B-3, D-4): what the Delete account page offers, what it sends, and how it
// reads the answers. TC-3.4-1 to TC-3.4-5 on the phone side; the database and route tests hold the rules.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  DELETE_ACCOUNT_MESSAGES,
  DELETE_ACCOUNT_PATH,
  DELETE_ACCOUNT_TEXT,
  deleteAccountBody,
  deleteMyAccount,
  deleteViewFor,
  INDIVIDUAL_DELETE_TEXT,
  lastParentTextFor,
  handOffChoices,
  loadDeleteView,
} from './delete-account';
import type { PeopleClient, PersonRow } from './people';

const SAM = '0f8a2c4e-1111-4222-8333-444455556666';
const PAT = '0f8a2c4e-1111-4222-8333-444455556667';
const KIT = '0f8a2c4e-1111-4222-8333-444455556668';
const ADA = '0f8a2c4e-1111-4222-8333-444455556669';
const URL = 'https://example.invalid/api/account/delete';

const person = (id: string, displayName: string, role: PersonRow['role'], isOwner = false): PersonRow => ({
  id,
  displayName,
  role,
  isOwner,
  signInType: 'email',
  username: null,
});
const household = [person(PAT, 'Pat', 'parent', true), person(SAM, 'Sam', 'parent'), person(KIT, 'Kit', 'child'), person(ADA, 'Ada', 'other_adult')];

describe('what the page offers', () => {
  it('anyone but the owner deletes their own account', () => {
    expect(deleteViewFor({ role: 'child', isOwner: false }, [])).toEqual({ kind: 'self' });
    expect(deleteViewFor({ role: 'other_adult', isOwner: false }, [])).toEqual({ kind: 'self' });
    expect(deleteViewFor({ role: 'parent', isOwner: false }, household)).toEqual({ kind: 'self' });
  });

  it('the owner picks another active parent first (AC2)', () => {
    expect(deleteViewFor({ role: 'parent', isOwner: true }, household)).toEqual({ kind: 'hand-off', parents: [{ id: SAM, displayName: 'Sam' }] });
  });

  it('never offers a child, an other adult or the owner as the new owner', () => {
    expect(handOffChoices(household).map((p) => p.id)).toEqual([SAM]);
  });

  it('the last parent gets nothing that deletes (AC3, B-1 a)', () => {
    expect(deleteViewFor({ role: 'parent', isOwner: true }, [household[0]!, household[2]!])).toEqual({ kind: 'last-parent', plan: 'family' });
    expect(DELETE_ACCOUNT_TEXT.lastParent).toContain('only parent');
    expect(DELETE_ACCOUNT_TEXT.comingSoon).toBe('Coming soon');
  });
});

describe('the last parent on an Individual plan (DIP-STEW-143 D-6)', () => {
  it('says "account", never "household"', () => {
    expect(lastParentTextFor('individual')).toEqual(INDIVIDUAL_DELETE_TEXT);
    expect(INDIVIDUAL_DELETE_TEXT.lastParent).toBe('You’re the only person on this account, so deleting it deletes everything in it. That’s coming soon.');
    expect(INDIVIDUAL_DELETE_TEXT.household).toBe('Delete my account and everything in it');
    expect(Object.values(INDIVIDUAL_DELETE_TEXT).join(' ')).not.toMatch(/household/i);
  });

  it('keeps the Family words', () => {
    expect(lastParentTextFor('family')).toEqual({ household: DELETE_ACCOUNT_TEXT.household, lastParent: DELETE_ACCOUNT_TEXT.lastParent });
  });
});

describe('loadDeleteView', () => {
  function client(me: unknown, people: unknown = []) {
    const rpc = vi.fn(async (name: string) => ({ data: name === 'my_person' ? me : people, error: null }));
    const from = vi.fn(() => ({ select: async () => ({ data: [{ id: PAT, plan: 'family', login_code: 'ABC123', parent_visibility: true }], error: null }) }));
    return { rpc, from, value: { rpc, from } as unknown as PeopleClient };
  }
  const meRow = (role: string, isOwner: boolean) => [{ display_name: 'Me', role, is_owner: isOwner }];
  const peopleRows = household.map((p) => ({ id: p.id, display_name: p.displayName, role: p.role, is_owner: p.isOwner }));

  it('reads nothing more for anyone but the owner', async () => {
    const c = client(meRow('child', false));
    expect(await loadDeleteView(c.value)).toEqual({ kind: 'self' });
    expect(c.rpc.mock.calls.map((call) => call[0])).toEqual(['my_person']);
  });

  it('reads the household\'s people for the owner', async () => {
    const c = client(meRow('parent', true), peopleRows);
    expect(await loadDeleteView(c.value)).toEqual({ kind: 'hand-off', parents: [{ id: SAM, displayName: 'Sam' }] });
  });

  it('words the last parent\'s page by the plan (DIP-STEW-143 D-6)', async () => {
    const rpc = vi.fn(async (name: string) => ({
      data: name === 'my_person' ? meRow('parent', true) : [{ id: PAT, display_name: 'Me', role: 'parent', is_owner: true }],
      error: null,
    }));
    const from = vi.fn(() => ({ select: async () => ({ data: [{ id: PAT, plan: 'individual', login_code: null, parent_visibility: true }], error: null }) }));
    expect(await loadDeleteView({ rpc, from } as unknown as PeopleClient)).toEqual({ kind: 'last-parent', plan: 'individual' });
  });

  it('is null when the viewer can\'t be read', async () => {
    const c = client([]);
    expect(await loadDeleteView(c.value)).toBeNull();
  });
});

describe('what it sends', () => {
  it('sends {} or the new owner, and never whose account goes', () => {
    expect(deleteAccountBody(null)).toEqual({});
    expect(deleteAccountBody(SAM)).toEqual({ handOffTo: SAM });
  });

  it('posts with the caller\'s own token', async () => {
    const fetchFn = vi.fn(async () => new Response(null, { status: 204 }));
    expect(await deleteMyAccount(fetchFn, URL, 'my-token', SAM)).toEqual({ status: 'deleted' });
    expect(fetchFn).toHaveBeenCalledWith(URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer my-token' },
      body: JSON.stringify({ handOffTo: SAM }),
    });
  });
});

describe('how it reads the answers', () => {
  const json = (status: number, error: string) => new Response(JSON.stringify({ error }), { status });

  it('retries once when the sign-in was not deleted, and is done when the retry is (B-2 a)', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(json(500, 'sign_in_not_deleted')).mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect(await deleteMyAccount(fetchFn, URL, 'my-token', null)).toEqual({ status: 'deleted' });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('counts a 401 on the retry as done: the sign-in is already gone', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(json(500, 'sign_in_not_deleted')).mockResolvedValueOnce(json(401, 'not_signed_in'));
    expect(await deleteMyAccount(fetchFn, URL, 'my-token', null)).toEqual({ status: 'deleted' });
  });

  it('says the account is deleted but the sign-in is kept when the retry fails too', async () => {
    const fetchFn = vi.fn().mockResolvedValue(json(500, 'sign_in_not_deleted'));
    expect(await deleteMyAccount(fetchFn, URL, 'my-token', null)).toEqual({
      status: 'deleted-sign-in-kept',
      message: DELETE_ACCOUNT_MESSAGES.signInKept,
    });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('passes on refusals without deleting or retrying', async () => {
    for (const [status, error, message] of [
      [409, 'hand_off_required', DELETE_ACCOUNT_MESSAGES.handOffRequired],
      [403, 'not_allowed', DELETE_ACCOUNT_MESSAGES.notAllowed],
      [503, 'not_configured', DELETE_ACCOUNT_MESSAGES.notConfigured],
      [503, 'unavailable', DELETE_ACCOUNT_MESSAGES.failed],
      [400, 'invalid_input', DELETE_ACCOUNT_MESSAGES.failed],
    ] as const) {
      const fetchFn = vi.fn(async () => json(status, error));
      expect(await deleteMyAccount(fetchFn, URL, 'my-token', null)).toEqual({ status: 'failed', message });
      expect(fetchFn).toHaveBeenCalledTimes(1);
    }
  });

  it('says it could not reach Steward when the call throws', async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error('offline');
    });
    expect(await deleteMyAccount(fetchFn, URL, 'my-token', null)).toEqual({ status: 'failed', message: DELETE_ACCOUNT_MESSAGES.failed });
  });
});

describe('the Delete account page and Settings (coordinator notes 4 and 5)', () => {
  const page = readFileSync(join(__dirname, '..', 'app', '(app)', 'delete-account.tsx'), 'utf8');
  const settings = readFileSync(join(__dirname, '..', 'app', '(app)', 'settings.tsx'), 'utf8');
  const cards = readFileSync(join(__dirname, '..', 'components', 'NoticeCards.tsx'), 'utf8');

  it('renders every state inside ShellPage, with Back to Settings', () => {
    const shells = page.match(/<ShellPage /g) ?? [];
    const returns = page.match(/return \(\s*<ShellPage|return <ShellPage/g) ?? [];
    expect(shells.length).toBeGreaterThanOrEqual(6);
    expect(returns.length).toBe(shells.length);
    expect(page.match(/back="\/settings"/g)?.length).toBe(shells.length);
  });

  it('asks before deleting: the delete call sits only behind the confirm card', () => {
    const calls = page.match(/run\((null|choice\.id)\)/g) ?? [];
    expect(calls).toEqual(['run(null)', 'run(choice.id)']);
    expect(page.indexOf('run(null)')).toBeGreaterThan(page.indexOf('{confirming ? ('));
  });

  it('gives the last parent only the coming-soon household row and the reason', () => {
    const last = page.slice(page.indexOf("view.kind === 'last-parent'"), page.indexOf("view.kind === 'self'"));
    expect(last).toContain('lastParentTextFor(view.plan)');
    expect(last).toContain('<HouseholdRow label={words.household} />');
    expect(last).not.toContain('<Button');
    expect(page.slice(page.indexOf('function HouseholdRow'), page.indexOf('export default'))).not.toMatch(/onPress|Pressable|Button/);
  });

  it('signs out after a delete, clearing the badge first (the shell clears the banner on sign-out)', () => {
    const finish = page.slice(page.indexOf('async function finish'), page.indexOf('if (signInKept'));
    expect(finish).toContain('setBadge(0)');
    expect(finish).toContain("signOut({ scope: 'local' })");
  });

  it('is opened from a Delete account button on Settings', () => {
    expect(DELETE_ACCOUNT_PATH).toBe('/delete-account');
    expect(settings).toContain('router.push(DELETE_ACCOUNT_PATH)');
    expect(settings).toContain('DELETE_ACCOUNT_TEXT.settingsButton');
  });

  it('Home\'s notice cards word every kind through noticeWords, the new one included', () => {
    expect(cards).toContain('noticeWords(notice, loaded.names, loaded.timeZone, loaded.viewable)');
    expect(cards).not.toMatch(/kind ===/);
  });
});
