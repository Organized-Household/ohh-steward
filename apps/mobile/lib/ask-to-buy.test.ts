import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  afterYes,
  ASK_MESSAGES,
  ASK_TEXT,
  ASK_TO_BUY_PATH,
  askMessage,
  cancelRequest,
  checkAsk,
  EMPTY_ASK,
  headline,
  joinNames,
  loadAskToBuy,
  sendLabel,
  sendRequest,
  typedAmount,
  waitingText,
  type AskClient,
  type AskState,
} from './ask-to-buy';

// Invented household only (DVP §4.2): Leo (11) and his parents Mom and Dad.
const LEO = 'person-leo';
const BUDGET = {
  id: 'budget-leo',
  kind: 'personal',
  name: 'Leo',
  owner_display_name: 'Leo',
  owner_role: 'child',
  is_mine: true,
  currency: 'CAD',
  archived_at: null,
  can_edit: true,
};
const MAIN = {
  id: 'rec-main',
  kind: 'account',
  name: 'Spending money',
  currency: 'CAD',
  opening_balance: 20,
  target_amount: null,
  is_main_spending: true,
  archived_at: null,
};

type Answer = { data: unknown; error: { code?: string; message?: string } | null };

interface Call {
  table: string;
  columns: string;
  filters: string[];
  inserted?: unknown;
}

function fake(answers: { rpc?: Record<string, Answer>; from?: Record<string, Answer>; insert?: Answer; throwOn?: string }) {
  const calls: Call[] = [];
  const rpcs: { fn: string; args?: unknown }[] = [];
  const client = {
    rpc(fn: string, args?: unknown) {
      rpcs.push({ fn, args });
      if (answers.throwOn === fn) return Promise.reject(new Error('offline'));
      return Promise.resolve(answers.rpc?.[fn] ?? { data: [], error: null });
    },
    from(table: string) {
      return {
        select(columns: string) {
          const call: Call = { table, columns, filters: [] };
          calls.push(call);
          const answer = answers.from?.[`${table}:${columns}`] ?? answers.from?.[table] ?? { data: [], error: null };
          const query = {
            eq: (c: string, v: string) => (call.filters.push(`eq ${c} ${v}`), query),
            in: (c: string) => (call.filters.push(`in ${c}`), query),
            is: (c: string) => (call.filters.push(`is ${c} null`), query),
            gte: (c: string, v: string) => (call.filters.push(`gte ${c} ${v}`), query),
            order: (c: string, o: { ascending: boolean }) => (call.filters.push(`order ${c} ${o.ascending ? 'asc' : 'desc'}`), query),
            limit: () => query,
            then: (resolve: (a: Answer) => unknown, reject?: (e: unknown) => unknown) => Promise.resolve(answer).then(resolve, reject),
          };
          return query;
        },
        insert(values: unknown) {
          return {
            select(columns: string) {
              calls.push({ table, columns, filters: [], inserted: values });
              return Promise.resolve(answers.insert ?? { data: [], error: null });
            },
          };
        },
      };
    },
  };
  return { client: client as unknown as AskClient, calls, rpcs };
}

const minorLeo: Answer = { data: [{ person_id: LEO, display_name: 'Leo', role: 'child', is_owner: false, is_minor: true }], error: null };

function okAnswers(over: Record<string, Answer> = {}) {
  return {
    rpc: {
      my_person: minorLeo,
      my_budgets: { data: [BUDGET], error: null },
      household_people: {
        data: [
          { id: 'p-mom', display_name: 'Mom', role: 'parent' },
          { id: 'p-dad', display_name: 'Dad', role: 'parent' },
          { id: LEO, display_name: 'Leo', role: 'child' },
        ],
        error: null,
      },
    },
    from: {
      households: { data: [{ id: 'hh-1', time_zone: 'America/Toronto' }], error: null },
      balance_records: { data: [MAIN], error: null },
      balance_record_totals: { data: [{ balance_record_id: 'rec-main', current_balance: '18.50' }], error: null },
      categories: { data: [{ id: 'cat-fun', name: 'Fun' }], error: null },
      daily_limits: { data: [{ amount: 10 }], error: null },
      'transactions:amount': { data: [{ amount: 4 }], error: null },
      purchase_requests: { data: [{ id: 'req-1', description: 'Comic book', amount: '6.00', created_at: '2026-12-13T20:00:00Z' }], error: null },
      ...over,
    },
  };
}

async function loaded(over: Record<string, Answer> = {}): Promise<Extract<AskState, { status: 'ok' }>> {
  const { client } = fake(okAnswers(over));
  const state = await loadAskToBuy(client, new Date('2026-12-14T15:00:00Z'));
  if (state.status !== 'ok') throw new Error(`expected ok, got ${state.status}`);
  return state;
}

describe('loadAskToBuy', () => {
  it('reads the child’s money, today’s limit, categories, parents and waiting requests', async () => {
    const state = await loaded();
    expect(state.money).toBe(18.5);
    expect(state.limit).toEqual({ limit: 10, left: 6 });
    expect(state.parents).toEqual(['Mom', 'Dad']);
    expect(state.categories).toEqual([{ id: 'cat-fun', name: 'Fun' }]);
    expect(state.pending).toEqual([{ id: 'req-1', description: 'Comic book', amount: 6, sentOn: '2026-12-13' }]);
    expect(state.householdId).toBe('hh-1');
    expect(state.personId).toBe(LEO);
  });

  it('asks only for the child’s own pending requests, newest first', async () => {
    const { client, calls } = fake(okAnswers());
    await loadAskToBuy(client, new Date('2026-12-14T15:00:00Z'));
    const pending = calls.find((c) => c.table === 'purchase_requests');
    expect(pending?.columns).toBe('id, description, amount, created_at');
    expect(pending?.filters).toEqual([
      'eq budget_id budget-leo',
      `eq child_person_id ${LEO}`,
      'eq status pending',
      'order created_at desc',
    ]);
    const today = calls.find((c) => c.table === 'transactions');
    expect(today?.filters).toContain('gte occurred_on 2026-12-14');
    expect(today?.filters).toContain('eq direction expense');
  });

  it('shows no form to anyone the database does not count as under 18 (my_person is_minor)', async () => {
    const adult = { data: [{ person_id: 'p-lee', display_name: 'Lee', role: 'child', is_owner: false, is_minor: false }], error: null };
    const { client } = fake({ ...okAnswers(), rpc: { ...okAnswers().rpc, my_person: adult } });
    expect((await loadAskToBuy(client)).status).toBe('adult');
  });

  it('says there is no budget when the child has no personal budget', async () => {
    const { client } = fake({ ...okAnswers(), rpc: { ...okAnswers().rpc, my_budgets: { data: [], error: null } } });
    expect((await loadAskToBuy(client)).status).toBe('no-budget');
  });

  it('has no money line (and so no form) without a main spending account', async () => {
    const state = await loaded({ balance_records: { data: [{ ...MAIN, is_main_spending: false }], error: null } });
    expect(state.money).toBeNull();
  });

  it('has no limit line without a daily limit', async () => {
    expect((await loaded({ daily_limits: { data: [], error: null } })).limit).toBeNull();
  });

  it('fails the page when any read fails or throws', async () => {
    const { client } = fake({ ...okAnswers(), from: { ...okAnswers().from, purchase_requests: { data: null, error: { message: 'x' } } } });
    expect((await loadAskToBuy(client)).status).toBe('error');
    const thrown = fake({ ...okAnswers(), throwOn: 'my_person' });
    expect((await loadAskToBuy(thrown.client)).status).toBe('error');
    const noMe = fake({ ...okAnswers(), rpc: { ...okAnswers().rpc, my_person: { data: [], error: null } } });
    expect((await loadAskToBuy(noMe.client)).status).toBe('error');
  });
});

describe('the form', () => {
  const filled = { ...EMPTY_ASK, item: '  Comic book ', amountText: '6.50', reason: ' ' };

  it('accepts an item, an amount over $0, an optional category and reason', () => {
    expect(checkAsk({ ...filled, categoryId: 'cat-fun' })).toEqual({
      ok: true,
      draft: { description: 'Comic book', amount: 6.5, categoryId: 'cat-fun', reason: null },
    });
    expect(checkAsk({ ...filled, reason: ' For the trip ' })).toMatchObject({ ok: true, draft: { reason: 'For the trip' } });
  });

  it('refuses a missing or long item, a bad or zero amount, and a long reason', () => {
    expect(checkAsk({ ...filled, item: ' ' })).toEqual({ ok: false, field: 'item', message: ASK_MESSAGES.item });
    expect(checkAsk({ ...filled, item: 'x'.repeat(201) })).toMatchObject({ ok: false, field: 'item' });
    expect(checkAsk({ ...filled, amountText: 'abc' })).toEqual({ ok: false, field: 'amount', message: ASK_MESSAGES.amountFormat });
    expect(checkAsk({ ...filled, amountText: '0' })).toEqual({ ok: false, field: 'amount', message: ASK_MESSAGES.amountZero });
    expect(checkAsk({ ...filled, amountText: '2000000' })).toEqual({ ok: false, field: 'amount', message: ASK_MESSAGES.amountTooBig });
    expect(checkAsk({ ...filled, reason: 'y'.repeat(201) })).toEqual({ ok: false, field: 'reason', message: ASK_MESSAGES.reason });
  });

  it('reads the typed amount for the summary only when it is valid', () => {
    expect(typedAmount('6.5')).toBe(6.5);
    expect(typedAmount('')).toBeNull();
    expect(typedAmount('0')).toBeNull();
  });

  it('names the parents on the button and the waiting screen', () => {
    expect(joinNames([])).toBeNull();
    expect(joinNames(['Mom'])).toBe('Mom');
    expect(joinNames(['Mom', 'Dad'])).toBe('Mom and Dad');
    expect(joinNames(['Mom', 'Dad', 'Gran'])).toBe('Mom, Dad and Gran');
    expect(sendLabel(['Mom', 'Dad'])).toBe('Send to Mom and Dad');
    expect(sendLabel([])).toBe('Send to a parent');
    expect(waitingText([], 'Comic book', '$6.50')).toBe(
      "A parent can see your request for Comic book, $6.50. You'll see their answer on your home screen.",
    );
  });

  it('says a parent decides, and names the limit when the amount is over what is left today', () => {
    expect(headline({ limit: 10, left: 6 }, 7, 'CAD', 'en-CA')).toBe(
      "It's more than what's left of your $10.00 daily limit, so a parent decides.",
    );
    expect(headline({ limit: 10, left: 6 }, 6, 'CAD', 'en-CA')).toBe(ASK_TEXT.parentDecides);
    expect(headline(null, 50, 'CAD', 'en-CA')).toBe(ASK_TEXT.parentDecides);
  });

  it('shows what would be left, or how much short, if they say yes', () => {
    expect(afterYes(18.5, 6.5, 'CAD', 'en-CA')).toEqual({ text: '$12.00 left', short: false });
    expect(afterYes(5, 6.25, 'CAD', 'en-CA')).toEqual({ text: '$1.25 short', short: true });
  });
});

describe('sending and cancelling', () => {
  it('sends one row in the child’s own budget and leaves the account to the database', async () => {
    const page = await loaded();
    const { client, calls } = fake({
      insert: { data: [{ id: 'req-2', description: 'Comic book', amount: 6.5, created_at: '2026-12-14T15:00:00Z' }], error: null },
    });
    const result = await sendRequest(client, page, { description: 'Comic book', amount: 6.5, categoryId: null, reason: null });
    expect(result).toEqual({ ok: true, request: { id: 'req-2', description: 'Comic book', amount: 6.5, sentOn: '2026-12-14' } });
    const insert = calls.find((c) => c.inserted !== undefined);
    expect(insert?.table).toBe('purchase_requests');
    expect(insert?.inserted).toEqual({
      household_id: 'hh-1',
      budget_id: 'budget-leo',
      child_person_id: LEO,
      amount: 6.5,
      description: 'Comic book',
      category_id: null,
      reason: null,
    });
  });

  it('says the database’s refusals in plain words', () => {
    expect(askMessage({ code: 'P0001', message: 'minor_required' })).toEqual({ message: ASK_TEXT.adultsOnly });
    expect(askMessage({ code: 'P0001', message: 'account_required' })).toEqual({ message: ASK_TEXT.noAccount });
    expect(askMessage({ code: 'P0001', message: 'child_budget_required' })).toEqual({ message: ASK_MESSAGES.ownBudget });
    expect(askMessage({ code: '42501', message: 'new row violates row-level security policy' })).toEqual({ message: ASK_MESSAGES.ownBudget });
    expect(askMessage({ code: '23514', message: 'purchase_requests_reason_check' })).toEqual({ field: 'reason', message: ASK_MESSAGES.reason });
    expect(askMessage({ code: '23514', message: 'purchase_requests_amount_check' })).toEqual({ field: 'amount', message: ASK_MESSAGES.amountZero });
    expect(askMessage({ message: 'offline' })).toEqual({ message: ASK_MESSAGES.sendFailed });
  });

  it('passes a refusal back, and a lost connection as a plain failure', async () => {
    const page = await loaded();
    const refused = fake({ insert: { data: null, error: { code: 'P0001', message: 'account_required' } } });
    expect(await sendRequest(refused.client, page, { description: 'x', amount: 1, categoryId: null, reason: null })).toEqual({
      ok: false,
      message: ASK_TEXT.noAccount,
    });
  });

  it('cancels with cancel_purchase_request, and reloads when it was already answered', async () => {
    const done = fake({ rpc: { cancel_purchase_request: { data: { id: 'req-1', status: 'cancelled' }, error: null } } });
    expect(await cancelRequest(done.client, 'req-1')).toEqual({ ok: true });
    expect(done.rpcs).toEqual([{ fn: 'cancel_purchase_request', args: { p_request_id: 'req-1' } }]);
    const answered = fake({ rpc: { cancel_purchase_request: { data: null, error: { code: 'P0001', message: 'request_not_pending' } } } });
    expect(await cancelRequest(answered.client, 'req-1')).toEqual({ ok: false, message: ASK_MESSAGES.alreadyAnswered, reload: true });
    const offline = fake({ throwOn: 'cancel_purchase_request' });
    expect(await cancelRequest(offline.client, 'req-1')).toEqual({ ok: false, message: ASK_MESSAGES.cancelFailed, reload: false });
  });
});

describe('the page', () => {
  const page = readFileSync(join(__dirname, '..', 'app', '(app)', 'ask-to-buy.tsx'), 'utf8');

  it('lives at the path Child home and the menu open', () => {
    expect(ASK_TO_BUY_PATH).toBe('/ask-to-buy');
  });

  it('draws every state inside the shell, with the way back home', () => {
    expect(page).not.toMatch(/<FamilyBanner\b|<SafeTop\b|<TopRow\b/);
    const opened = page.match(/<ShellPage\b/g) ?? [];
    expect(opened.length).toBeGreaterThanOrEqual(4);
    expect(page.match(/<ShellPage title=\{ASK_TEXT\.title\} back="\/home"/g)?.length).toBe(opened.length);
  });

  it('shows the form only with a main spending account, and never sends an account id', () => {
    expect(page).toMatch(/ok\.money === null \? \(\s*<Text>\{ASK_TEXT\.noAccount\}<\/Text>/);
    expect(page).not.toContain('balance_record_id');
  });
});
