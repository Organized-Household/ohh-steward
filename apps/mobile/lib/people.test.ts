import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  ADD_CHILD_TEXT,
  addChild,
  addChoices,
  canResetPin,
  checkChildForm,
  fullMessage,
  HOUSEHOLD_COLUMNS,
  loadPeople,
  maxPlacesFor,
  placesLine,
  resetChildPin,
  roleName,
  type ChildForm,
  type PeopleClient,
  type PersonRow,
} from './people';

const AVA = '11111111-1111-4111-8111-111111111111';
const LEO = '22222222-2222-4222-8222-222222222222';
const NEW = '33333333-3333-4333-8333-333333333333';
const HOME = '44444444-4444-4444-8444-444444444444';
const H = { id: HOME, parent_visibility: true };

function client(people: unknown, household: unknown, errors: { people?: unknown; household?: unknown } = {}): PeopleClient {
  return {
    rpc: vi.fn(async () => ({ data: people, error: (errors.people as null) ?? null })),
    from: vi.fn(() => ({ select: vi.fn(async () => ({ data: household, error: errors.household ?? null })) })),
  };
}

const ROWS = [
  { id: AVA, display_name: 'Ava', role: 'parent', is_owner: true, sign_in_type: 'email', username: null },
  { id: LEO, display_name: 'Leo', role: 'child', is_owner: false, sign_in_type: 'username_pin', username: 'leo' },
];

function person(overrides: Partial<PersonRow>): PersonRow {
  return { id: LEO, displayName: 'Leo', role: 'child', isOwner: false, signInType: 'username_pin', username: 'leo', ...overrides };
}

function response(status: number, body: unknown): Response {
  return new Response(body === null ? null : JSON.stringify(body), { status });
}

describe('places', () => {
  it('gives a family seven places and an individual one', () => {
    expect(maxPlacesFor('family')).toBe(7);
    expect(maxPlacesFor('individual')).toBe(1);
    expect(placesLine(3, 7)).toBe('3 of 7 places used');
  });

  it('shows Add a child to a parent only, while a place is free', () => {
    const roles = ['parent', 'parent', 'child', 'child', 'child', 'other_adult'] as const;
    expect(addChoices('parent', 'family', roles)).toEqual({ child: true, parent: false, otherAdult: true, message: null });
    expect(addChoices('other_adult', 'family', roles)).toEqual({ child: false, parent: false, otherAdult: false, message: null });
    expect(addChoices('child', 'family', ['parent'])).toEqual({ child: false, parent: false, otherAdult: false, message: null });
    expect(addChoices(null, 'family', ['parent'])).toEqual({ child: false, parent: false, otherAdult: false, message: null });
  });

  it('hides every add once a family has 7 people (STEW-161)', () => {
    const roles = ['parent', 'parent', 'child', 'child', 'child', 'child', 'other_adult'] as const;
    expect(addChoices('parent', 'family', roles)).toEqual({
      child: false,
      parent: false,
      otherAdult: false,
      message: 'All 7 places are used.',
    });
  });

  it('hides Add a child at 5 children or other adults but still offers a second parent', () => {
    const roles = ['parent', 'child', 'child', 'child', 'other_adult', 'other_adult'] as const;
    expect(addChoices('parent', 'family', roles)).toEqual({
      child: false,
      parent: true,
      otherAdult: false,
      message: 'A family can have 5 children.',
    });
  });

  it('offers only Other adult once 2 parents are in the family or invited', () => {
    expect(addChoices('parent', 'family', ['parent', 'parent', 'child'])).toEqual({
      child: true,
      parent: false,
      otherAdult: true,
      message: null,
    });
    expect(addChoices('parent', 'family', ['parent'])).toEqual({ child: true, parent: true, otherAdult: true, message: null });
  });

  it('an Individual plan has no room for anyone else', () => {
    expect(addChoices('parent', 'individual', ['parent'])).toEqual({
      child: false,
      parent: false,
      otherAdult: false,
      message: 'This plan is for one person.',
    });
  });

  it("uses the plan's own words when it is full", () => {
    expect(fullMessage(7)).toBe('All 7 places are used.');
    expect(fullMessage(1)).toBe('This plan is for one person.');
  });

  it('names the owner', () => {
    expect(roleName({ role: 'parent', isOwner: true })).toBe('Parent · account owner');
    expect(roleName({ role: 'child', isOwner: false })).toBe('Child');
  });
});

describe('canResetPin (R-3)', () => {
  it('shows Reset PIN to a parent on a username and PIN child', () => {
    expect(canResetPin('parent', person({}))).toBe(true);
  });

  it('never shows it to a child or an other adult, even on a username and PIN child', () => {
    expect(canResetPin('child', person({}))).toBe(false);
    expect(canResetPin('other_adult', person({}))).toBe(false);
    expect(canResetPin(null, person({}))).toBe(false);
  });

  it('never shows it for a child without a PIN, or for an adult', () => {
    expect(canResetPin('parent', person({ signInType: 'none' }))).toBe(false);
    expect(canResetPin('parent', person({ signInType: 'email' }))).toBe(false);
    expect(canResetPin('parent', person({ signInType: null }))).toBe(false);
    expect(canResetPin('parent', person({ role: 'parent', signInType: 'username_pin' }))).toBe(false);
  });
});

describe('loadPeople', () => {
  it('reads the list, the places and the household code', async () => {
    const result = await loadPeople(client(ROWS, [{ ...H, plan: 'family', login_code: 'ABC234' }]));
    expect(result).toEqual({
      status: 'ok',
      maxPlaces: 7,
      plan: 'family',
      householdCode: 'ABC234',
      household: { id: HOME, parentVisibility: true },
      people: [
        { id: AVA, displayName: 'Ava', role: 'parent', isOwner: true, signInType: 'email', username: null },
        { id: LEO, displayName: 'Leo', role: 'child', isOwner: false, signInType: 'username_pin', username: 'leo' },
      ],
    });
  });

  it('keeps sign-in details empty when the database leaves them out', async () => {
    const rows = ROWS.map((row) => ({ ...row, sign_in_type: null, username: null }));
    const result = await loadPeople(client(rows, [{ ...H, plan: 'individual', login_code: 'ABC234' }]));
    expect(result.status === 'ok' && result.people.every((p) => p.signInType === null && p.username === null)).toBe(true);
    expect(result.status === 'ok' && result.maxPlaces).toBe(1);
    expect(result.status === 'ok' && result.plan).toBe('individual');
  });

  it('treats any unexpected answer as an error', async () => {
    expect(await loadPeople(client(null, [{ ...H, plan: 'family', login_code: 'ABC234' }]))).toEqual({ status: 'error' });
    expect(await loadPeople(client(ROWS, [], {}))).toEqual({ status: 'error' });
    expect(await loadPeople(client(ROWS, [{ ...H, plan: 'gold', login_code: 'ABC234' }]))).toEqual({ status: 'error' });
    expect(await loadPeople(client([{ ...ROWS[0], role: 'admin' }], [{ ...H, plan: 'family', login_code: 'ABC234' }]))).toEqual({ status: 'error' });
    expect(await loadPeople(client(ROWS, [{ plan: 'family' }], { people: { message: 'x' } }))).toEqual({ status: 'error' });
  });

  it('reads the household id and parent visibility, and needs both (DIP-S5.3 D-5)', async () => {
    const select = vi.fn(async () => ({ data: [{ id: HOME, parent_visibility: false, plan: 'family', login_code: 'ABC234' }], error: null }));
    const reader: PeopleClient = { rpc: vi.fn(async () => ({ data: ROWS, error: null })), from: vi.fn(() => ({ select })) };
    const result = await loadPeople(reader);
    expect(select).toHaveBeenCalledWith(HOUSEHOLD_COLUMNS);
    expect(HOUSEHOLD_COLUMNS).toContain('parent_visibility');
    expect(result.status === 'ok' && result.household).toEqual({ id: HOME, parentVisibility: false });
    expect(await loadPeople(client(ROWS, [{ plan: 'family', login_code: 'ABC234', id: HOME }]))).toEqual({ status: 'error' });
    expect(await loadPeople(client(ROWS, [{ plan: 'family', login_code: 'ABC234', id: HOME, parent_visibility: 'yes' }]))).toEqual({ status: 'error' });
    expect(await loadPeople(client(ROWS, [{ plan: 'family', login_code: 'ABC234', id: 'x', parent_visibility: true }]))).toEqual({ status: 'error' });
  });

  it('shows no household code when it is not a real one', async () => {
    const result = await loadPeople(client(ROWS, [{ ...H, plan: 'family', login_code: 'abc' }]));
    expect(result.status === 'ok' && result.householdCode).toBeNull();
  });
});

const FORM: ChildForm = { displayName: ' Leo ', year: '2015', month: '6', signInType: 'username_pin', username: 'Leo', pin: '482913' };

describe('checkChildForm', () => {
  it('turns the fields into the route input', () => {
    expect(checkChildForm(FORM)).toEqual({
      ok: true,
      input: { displayName: 'Leo', birthYear: 2015, birthMonth: 6, signInType: 'username_pin', username: 'leo', pin: '482913' },
    });
  });

  it('drops username and PIN for No app access', () => {
    const result = checkChildForm({ ...FORM, signInType: 'none', username: 'x', pin: '1' });
    expect(result).toEqual({ ok: true, input: { displayName: 'Leo', birthYear: 2015, birthMonth: 6, signInType: 'none', username: null, pin: null } });
  });

  it('lists every field that needs fixing', () => {
    const result = checkChildForm({ ...FORM, displayName: ' ', month: '13', username: 'a', pin: '12' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(Object.keys(result.errors).sort()).toEqual(['birthMonth', 'displayName', 'pin', 'username']);
    const noYear = checkChildForm({ ...FORM, year: '15' });
    expect(noYear).toEqual({ ok: false, errors: { birthMonth: 'Enter their birth month and year.' } });
  });
});

describe('addChild', () => {
  const input = { displayName: 'Leo', birthYear: 2015, birthMonth: 6, signInType: 'username_pin' as const, username: 'leo', pin: '482913' };

  it("sends only the six fields with the parent's token, and no day", async () => {
    const fetchFn = vi.fn(async () => response(201, { personId: NEW }));
    expect(await addChild(fetchFn, 'https://x/api/people/add-child', 'tok', input)).toEqual({ ok: true, personId: NEW });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://x/api/people/add-child');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok');
    expect(Object.keys(JSON.parse(init.body as string) as object).sort()).toEqual(['birthMonth', 'birthYear', 'displayName', 'pin', 'signInType', 'username']);
  });

  it("maps the route's refusals to messages and fields", async () => {
    const answer = (status: number, body: unknown) => addChild(vi.fn(async () => response(status, body)), 'u', 't', input);
    expect(await answer(409, { error: 'limit_reached', hint: 'This plan is for one person' })).toEqual({ ok: false, message: 'This plan is for one person.', errors: {} });
    expect(await answer(409, { error: 'username_taken' })).toMatchObject({ errors: { username: 'That username is already used in your household. If it belongs to someone you removed, restore them from Removed on People.' } });
    expect(await answer(400, { error: 'birth_date_out_of_range', fields: ['birthMonth'] })).toMatchObject({ errors: { birthMonth: expect.stringContaining('25 years') } });
    expect(await answer(400, { error: 'weak_pin', fields: ['pin'] })).toMatchObject({ errors: { pin: 'Choose a different PIN.' } });
    expect(await answer(403, { error: 'not_allowed' })).toMatchObject({ message: 'Only a parent can add a child.' });
    expect(await answer(503, { error: 'not_configured' })).toMatchObject({ message: 'Adding a child is not set up yet.' });
    expect(await answer(500, { error: 'surprise' })).toMatchObject({ ok: false, message: expect.stringContaining("couldn't add") });
    expect(await answer(201, { personId: 'not-a-uuid' })).toMatchObject({ ok: false });
  });

  it('reports a dropped connection plainly', async () => {
    const result = await addChild(vi.fn(async () => Promise.reject(new Error('offline'))), 'u', 't', input);
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining('connection') });
  });
});

describe('resetChildPin', () => {
  it('checks the PIN before any call', async () => {
    const fetchFn = vi.fn();
    expect(await resetChildPin(fetchFn, 'u', 't', LEO, '12a')).toEqual({ ok: false, message: 'Choose a 6-digit PIN.' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('sends the person and PIN with the token, and reads the answers', async () => {
    const fetchFn = vi.fn(async () => response(204, null));
    expect(await resetChildPin(fetchFn, 'u', 'tok', LEO, '482913')).toEqual({ ok: true });
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ personId: LEO, pin: '482913' });
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok');

    const answer = (status: number, body: unknown) => resetChildPin(vi.fn(async () => response(status, body)), 'u', 't', LEO, '482913');
    expect(await answer(403, { error: 'not_allowed' })).toEqual({ ok: false, message: 'Only a parent can reset this PIN.' });
    expect(await answer(400, { error: 'weak_pin' })).toEqual({ ok: false, message: 'Choose a different PIN.' });
    expect(await answer(500, { error: 'history_not_saved' })).toMatchObject({ ok: true });
    expect(await answer(503, { error: 'unavailable' })).toMatchObject({ ok: false });
  });
});

describe('Add a child asks for the birth month and year only (static, DIP-S5.7 D-3)', () => {
  const screen = readFileSync(join(__dirname, '..', 'app', '(app)', 'add-child.tsx'), 'utf8');

  it('has a Month box and a Year box and no Day box', () => {
    expect(screen).toContain('id="add-child-month"');
    expect(screen).toContain('id="add-child-year"');
    expect(screen).not.toContain('add-child-day');
    expect(screen).not.toMatch(/ADD_CHILD_TEXT\.day\b/);
    expect(screen).toContain('ADD_CHILD_TEXT.birthMonthLabel');
    expect(ADD_CHILD_TEXT.birthMonthLabel).toBe('Birth month and year');
  });

  it('still draws the screen inside ShellPage', () => {
    expect(screen.indexOf('<ShellPage title')).toBeGreaterThan(-1);
    expect(screen.indexOf('id="add-child-month"')).toBeGreaterThan(screen.indexOf('<ShellPage title={ADD_CHILD_TEXT.title} back={PEOPLE_PATH}>'));
  });
});
