import { describe, expect, it, vi } from 'vitest';
import {
  changeButtonLabel,
  confirmButtonLabel,
  confirmText,
  otherParentsName,
  savedMessage,
  setParentVisibility,
  stateLine,
  visibilityCardMode,
  VISIBILITY_TEXT,
  type VisibilityClient,
} from './visibility';

const HOME = '44444444-4444-4444-8444-444444444444';

function client(answer: { data: unknown; error: unknown } | Error) {
  const select = vi.fn(async () => {
    if (answer instanceof Error) throw answer;
    return answer;
  });
  const eq = vi.fn(() => ({ select }));
  const update = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ update }));
  return { client: { from } as unknown as VisibilityClient, from, update, eq, select };
}

describe('who sees the Privacy between parents card (AC1, AC3; D-1)', () => {
  it('gives the owner the button, another parent a read-only card, and nobody else a card', () => {
    expect(visibilityCardMode({ role: 'parent', isOwner: true })).toBe('owner');
    expect(visibilityCardMode({ role: 'parent', isOwner: false })).toBe('read-only');
    expect(visibilityCardMode({ role: 'child', isOwner: false })).toBe('hidden');
    expect(visibilityCardMode({ role: 'other_adult', isOwner: false })).toBe('hidden');
    expect(visibilityCardMode(null)).toBe('hidden');
  });
});

describe('the card wording (B-1 a)', () => {
  it('states what is true now and names what the button does', () => {
    expect(VISIBILITY_TEXT.heading).toBe('Privacy between parents');
    expect(stateLine(true)).toBe('Parents see each other’s personal budgets.');
    expect(stateLine(false)).toBe('Parents don’t see each other’s personal budgets.');
    expect(changeButtonLabel(true)).toBe('Stop sharing between parents');
    expect(changeButtonLabel(false)).toBe('Share between parents again');
    expect(confirmButtonLabel(true)).toBe('Stop sharing');
    expect(confirmButtonLabel(false)).toBe('Share again');
    expect(savedMessage(false)).toBe('Parents no longer see each other’s personal budgets.');
    expect(savedMessage(true)).toBe('Parents see each other’s personal budgets again.');
  });
});

describe('otherParentsName (D-2)', () => {
  const owner = { role: 'parent' as const, isOwner: true, displayName: 'Ava' };
  const sam = { role: 'parent' as const, isOwner: false, displayName: 'Sam' };
  const kid = { role: 'child' as const, isOwner: false, displayName: 'Leo' };
  const aunt = { role: 'other_adult' as const, isOwner: false, displayName: 'Ada' };

  it('names the one other parent by display name', () => {
    expect(otherParentsName([owner, sam, kid, aunt])).toBe('Sam');
  });

  it('says "the other parents" for two or more, and null for none', () => {
    expect(otherParentsName([owner, sam, { ...sam, displayName: 'Lee' }])).toBe('the other parents');
    expect(otherParentsName([owner, kid, aunt])).toBeNull();
  });
});

describe('confirmText (D-2)', () => {
  it('asks before turning sharing off, with who gets the notice', () => {
    expect(confirmText(true, 'Sam')).toBe(
      'Stop sharing personal budgets between parents? You and Sam won’t see each other’s personal budgets. The household budget stays shared. Sam will get a notice.',
    );
    expect(confirmText(true, 'the other parents')).toBe(
      'Stop sharing personal budgets between parents? You and the other parents won’t see each other’s personal budgets. The household budget stays shared. The other parents will get a notice.',
    );
  });

  it('asks before turning sharing back on', () => {
    expect(confirmText(false, 'Sam')).toBe('Share personal budgets between parents again? You and Sam will see each other’s personal budgets. Sam will get a notice.');
  });

  it('leaves the notice sentence out when there is no other parent', () => {
    expect(confirmText(true, null)).toBe(
      'Stop sharing personal budgets between parents? Parents won’t see each other’s personal budgets. The household budget stays shared. No other parent is in the household yet.',
    );
    expect(confirmText(false, null)).toBe('Share personal budgets between parents again? Parents will see each other’s personal budgets. No other parent is in the household yet.');
  });
});

describe('setParentVisibility (AC1, AC3; D-2, D-3)', () => {
  it('sends the new value for this household and reads back the saved row', async () => {
    const c = client({ data: [{ parent_visibility: false }], error: null });
    expect(await setParentVisibility(c.client, HOME, false)).toEqual({ ok: true, parentVisibility: false });
    expect(c.from).toHaveBeenCalledWith('households');
    expect(c.update).toHaveBeenCalledWith({ parent_visibility: false });
    expect(c.eq).toHaveBeenCalledWith('id', HOME);
    expect(c.select).toHaveBeenCalledWith('parent_visibility');
  });

  it('turns it back on', async () => {
    const c = client({ data: [{ parent_visibility: true }], error: null });
    expect(await setParentVisibility(c.client, HOME, true)).toEqual({ ok: true, parentVisibility: true });
    expect(c.update).toHaveBeenCalledWith({ parent_visibility: true });
  });

  it('treats a refusal and an answer with no row as only the owner may change it', async () => {
    expect(await setParentVisibility(client({ data: null, error: { code: '42501', message: 'denied' } }).client, HOME, false)).toEqual({
      ok: false,
      message: VISIBILITY_TEXT.ownerOnly,
    });
    expect(await setParentVisibility(client({ data: [], error: null }).client, HOME, false)).toEqual({ ok: false, message: VISIBILITY_TEXT.ownerOnly });
  });

  it('reports a failure for any other error or unexpected answer', async () => {
    const failed = { ok: false, message: VISIBILITY_TEXT.failed };
    expect(await setParentVisibility(client({ data: null, error: { code: '08006', message: 'x' } }).client, HOME, false)).toEqual(failed);
    expect(await setParentVisibility(client(new Error('network')).client, HOME, false)).toEqual(failed);
    expect(await setParentVisibility(client({ data: null, error: null }).client, HOME, false)).toEqual(failed);
    expect(await setParentVisibility(client({ data: [{ parent_visibility: true }], error: null }).client, HOME, false)).toEqual(failed);
    expect(
      await setParentVisibility(client({ data: [{ parent_visibility: false }, { parent_visibility: false }], error: null }).client, HOME, false),
    ).toEqual(failed);
  });
});

describe('the card sits in the app shell (coordinator note, Dec 13)', () => {
  it('renders inside People, which renders through ShellPage', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const people = readFileSync(join(__dirname, '..', 'app', '(app)', 'people.tsx'), 'utf8');
    const main = people.slice(people.lastIndexOf('<ShellPage'));
    expect(main.indexOf('<VisibilityCard')).toBeGreaterThan(0);
    expect(main.indexOf('<VisibilityCard')).toBeLessThan(main.indexOf('</ShellPage>'));
    const card = readFileSync(join(__dirname, '..', 'components', 'VisibilityCard.tsx'), 'utf8');
    expect(card).not.toContain('FamilyBanner');
    expect(card).not.toContain('<Screen');
  });

  it('saves the opposite of what the card shows, for the household People read', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const card = readFileSync(join(__dirname, '..', 'components', 'VisibilityCard.tsx'), 'utf8');
    expect(card).toContain('setParentVisibility(client, householdId, !parentVisibility)');
    const people = readFileSync(join(__dirname, '..', 'app', '(app)', 'people.tsx'), 'utf8');
    expect(people).toContain('householdId={ok.household.id}');
    expect(people).toContain('parentVisibility={ok.household.parentVisibility}');
    expect(people).toContain('otherParent={otherParentsName(ok.people)}');
  });
});
