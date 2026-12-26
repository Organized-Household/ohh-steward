import { describe, expect, it } from 'vitest';
import { DO_OVER_TEXT, loadDoOver, openStep, statusFrom, stepHeading, stepState, type DoOverClient } from './do-over';

const raw = {
  members_clear: false,
  steps: [
    { kind: 'child', budget_id: 'b-kit', name: 'Kit', currency: 'CAD', clear: true },
    { kind: 'adult', budget_id: 'b-sam', name: 'Sam', currency: 'CAD', clear: false },
    { kind: 'household', budget_id: 'b-home', name: null, currency: 'CAD', clear: false },
    { kind: 'owner', budget_id: 'b-pat', name: 'Pat', currency: 'CAD', clear: false },
  ],
};
const status = statusFrom(raw)!;

describe('statusFrom', () => {
  it('reads the steps in order, naming the Household budget', () => {
    expect(status.steps.map((s) => [s.kind, s.name, s.clear])).toEqual([
      ['child', 'Kit', true],
      ['adult', 'Sam', false],
      ['household', 'Household budget', false],
      ['owner', 'Pat', false],
    ]);
  });
  it('refuses anything it cannot read', () => {
    expect(statusFrom({ steps: [{ kind: 'pet', budget_id: 'x', clear: true }], members_clear: true })).toBeNull();
    expect(statusFrom({ steps: 'no' })).toBeNull();
  });
});

describe('one step at a time (D-5)', () => {
  it('opens only the first step that is not done', () => {
    expect(openStep(status)).toBe(1);
    expect([0, 1, 2, 3].map((i) => stepState(status, i))).toEqual([DO_OVER_TEXT.done, DO_OVER_TEXT.toDo, DO_OVER_TEXT.waiting, DO_OVER_TEXT.waiting]);
    expect(openStep({ ...status, steps: status.steps.map((s) => ({ ...s, clear: true })) })).toBeNull();
  });
  it('heads each step "Step N of M"', () => {
    expect(status.steps.map((s, i) => stepHeading(s, i, 4))).toEqual([
      'Step 1 of 4: Kit’s budget',
      'Step 2 of 4: Sam resets their own budget',
      'Step 3 of 4: the Household budget',
      'Step 4 of 4: your budget',
    ]);
    expect(DO_OVER_TEXT.adultBody('Sam')).toBe(
      'Ask Sam to open Transactions on their phone and tap Reset budget at the end. This step is done once Sam’s budget has no entries and every balance is 0.',
    );
  });
});

describe('loadDoOver', () => {
  const client = (answer: { data: unknown; error: { message?: string; code?: string } | null }) =>
    ({ rpc: () => Promise.resolve(answer) }) as unknown as DoOverClient;
  it('loads, and tells a member who is not the owner', async () => {
    expect((await loadDoOver(client({ data: raw, error: null }))).status).toBe('ok');
    expect(await loadDoOver(client({ data: null, error: { code: '42501', message: 'not_allowed' } }))).toEqual({ status: 'not-owner' });
    expect(await loadDoOver(client({ data: null, error: { message: 'boom' } }))).toEqual({ status: 'error' });
  });
});
