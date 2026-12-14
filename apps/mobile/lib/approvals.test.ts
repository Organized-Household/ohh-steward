import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  answerable,
  answerMessage,
  APPROVALS_MESSAGES,
  APPROVALS_PATH,
  APPROVALS_TEXT,
  approveRequest,
  askedWhen,
  declineRequest,
  doneLine,
  homeCardWords,
  itemLine,
  loadApprovals,
  loadRequestSummary,
  startingPicks,
  toRequest,
  type ApprovalsClient,
  type ApprovalsState,
  type PendingCard,
  type RequestRow,
} from './approvals';
import { badgeCount } from './notices';
import type { Budget } from './accounts';
import { formatMoney } from './money';

const cad = (n: number) => formatMoney(n, 'CAD');

// Invented household only (DVP §4.2): Mom and Dad, Leo (11), Ava (9) and Sam (19, signed in, so
// his parents may only view his budget).
const budgetRow = (id: string, name: string, canEdit: boolean) => ({
  id,
  kind: 'personal',
  name,
  owner_display_name: name,
  owner_role: 'child',
  is_mine: false,
  currency: 'CAD',
  archived_at: null,
  can_edit: canEdit,
});
const BUDGETS = [budgetRow('b-leo', 'Leo', true), budgetRow('b-ava', 'Ava', true), budgetRow('b-sam', 'Sam', false)];

const requestRow = (over: Record<string, unknown> = {}) => ({
  id: 'req-lego',
  budget_id: 'b-leo',
  child_person_id: 'p-leo',
  amount: '24.00',
  description: 'Lego set',
  category_id: 'cat-toys',
  balance_record_id: 'rec-leo-main',
  reason: 'I saved half already',
  status: 'pending',
  created_at: '2026-12-14T14:56:00Z',
  decided_at: null,
  decided_by: null,
  ...over,
});

const record = (id: string, kind: string, name: string, over: Record<string, unknown> = {}) => ({
  id,
  kind,
  name,
  currency: 'CAD',
  opening_balance: 10,
  target_amount: kind === 'goal' ? 50 : null,
  is_main_spending: false,
  archived_at: null,
  ...over,
});

type Answer = { data: unknown; error: { code?: string; message?: string } | null };

interface Call {
  table: string;
  columns: string;
  filters: string[];
}

/** A fake client; an answer may depend on the filters the call used (pending vs Earlier). */
function fake(answers: {
  rpc?: Record<string, Answer>;
  from?: Record<string, Answer | ((filters: string[]) => Answer)>;
}) {
  const calls: Call[] = [];
  const rpcs: { fn: string; args?: unknown }[] = [];
  const client = {
    rpc(fn: string, args?: unknown) {
      rpcs.push({ fn, args });
      return Promise.resolve(answers.rpc?.[fn] ?? { data: [], error: null });
    },
    from(table: string) {
      return {
        select(columns: string) {
          const call: Call = { table, columns, filters: [] };
          calls.push(call);
          const pick = (): Answer => {
            const a = answers.from?.[`${table}:${columns}`] ?? answers.from?.[table] ?? { data: [], error: null };
            return typeof a === 'function' ? a(call.filters) : a;
          };
          const query = {
            eq: (c: string, v: string) => (call.filters.push(`eq ${c} ${v}`), query),
            in: (c: string, v: readonly string[]) => (call.filters.push(`in ${c} ${v.join(',')}`), query),
            is: (c: string) => (call.filters.push(`is ${c} null`), query),
            not: () => query,
            gte: (c: string, v: string) => (call.filters.push(`gte ${c} ${v}`), query),
            order: (c: string, o: { ascending: boolean }) => (call.filters.push(`order ${c} ${o.ascending ? 'asc' : 'desc'}`), query),
            limit: (n: number) => (call.filters.push(`limit ${n}`), query),
            then: (resolve: (a: Answer) => unknown, reject?: (e: unknown) => unknown) => Promise.resolve(pick()).then(resolve, reject),
          };
          return query;
        },
      };
    },
  };
  return { client: client as unknown as ApprovalsClient, calls, rpcs };
}

const mom: Answer = { data: [{ person_id: 'p-mom', display_name: 'Mom', role: 'parent', is_owner: false, is_minor: false }], error: null };
const leo: Answer = { data: [{ person_id: 'p-leo', display_name: 'Leo', role: 'child', is_owner: false, is_minor: true }], error: null };

const PEOPLE = {
  data: [
    { id: 'p-mom', display_name: 'Mom' },
    { id: 'p-dad', display_name: 'Dad' },
    { id: 'p-leo', display_name: 'Leo' },
    { id: 'p-ava', display_name: 'Ava' },
    { id: 'p-sam', display_name: 'Sam' },
  ],
  error: null,
};

function okAnswers(over: Record<string, Answer | ((filters: string[]) => Answer)> = {}) {
  return {
    rpc: { my_person: mom, my_budgets: { data: BUDGETS, error: null } },
    from: {
      households: { data: [{ id: 'hh-1', time_zone: 'America/Toronto' }], error: null },
      people: PEOPLE,
      categories: { data: [{ id: 'cat-toys', name: 'Toys' }, { id: 'cat-food', name: 'Food' }], error: null },
      daily_limits: { data: [{ child_person_id: 'p-leo', amount: '10.00' }], error: null },
      purchase_requests: (filters: string[]) =>
        filters.includes('eq status pending')
          ? {
              data: [
                requestRow(),
                requestRow({ id: 'req-sam', budget_id: 'b-sam', child_person_id: 'p-sam', description: 'Headphones' }),
              ],
              error: null,
            }
          : {
              data: [
                requestRow({ id: 'req-comic', description: 'Comic book', amount: '6.50', status: 'approved', decided_at: '2026-12-13T20:00:00Z', decided_by: 'p-dad' }),
                requestRow({ id: 'req-gum', budget_id: 'b-ava', child_person_id: 'p-ava', description: 'Gum', amount: '2', status: 'cancelled', decided_at: '2026-12-12T20:00:00Z' }),
              ],
              error: null,
            },
      balance_records: {
        data: [
          record('rec-leo-main', 'account', 'Spending money', { is_main_spending: true }),
          record('rec-leo-save', 'savings', 'Savings'),
          record('rec-leo-goal', 'goal', 'Bike'),
          record('rec-leo-old', 'account', 'Old wallet', { archived_at: '2026-12-01T00:00:00Z' }),
        ],
        error: null,
      },
      balance_record_totals: { data: [{ balance_record_id: 'rec-leo-main', current_balance: '18.50' }], error: null },
      ...over,
    },
  };
}

async function loaded(over: Record<string, Answer | ((filters: string[]) => Answer)> = {}) {
  const { client, calls } = fake(okAnswers(over));
  const state = await loadApprovals(client);
  if (state.status !== 'ok') throw new Error(`expected ok, got ${state.status}`);
  return { state, calls };
}

describe('loadApprovals', () => {
  it('lists the pending requests a parent can answer, with the card facts', async () => {
    const { state } = await loaded();
    expect(state.myName).toBe('Mom');
    expect(state.pending.map((c) => c.request.id)).toEqual(['req-lego']);
    const card = state.pending[0] as PendingCard;
    expect(card.childName).toBe('Leo');
    expect(card.dailyLimit).toBe(10);
    expect(card.moneyLeft).toBe(18.5);
    expect(card.accounts.map((a) => a.id)).toEqual(['rec-leo-main', 'rec-leo-save']);
  });

  it('reads pending oldest first, and Earlier as the last 20 answered or cancelled, newest first', async () => {
    const { calls } = await loaded();
    const reqs = calls.filter((c) => c.table === 'purchase_requests');
    expect(reqs[0]?.filters).toEqual(['eq status pending', 'order created_at asc']);
    expect(reqs[1]?.filters).toEqual(['in status approved,declined,cancelled', 'order decided_at desc', 'limit 20']);
  });

  it('words Earlier rows with the child, the date and how it ended', async () => {
    const { state } = await loaded();
    expect(state.earlier).toEqual([
      { id: 'req-comic', what: `Comic book, ${cad(6.5)}`, who: 'Leo · Dec 13', status: 'approved' },
      { id: 'req-gum', what: `Gum, ${cad(2)}`, who: 'Ava · Dec 12', status: 'cancelled' },
    ]);
  });

  it('tells a child the page is for parents', async () => {
    const { client } = fake({ ...okAnswers(), rpc: { my_person: leo, my_budgets: { data: BUDGETS, error: null } } });
    expect(await loadApprovals(client)).toEqual({ status: 'not-parent' });
  });

  it('fails as a whole when a read fails', async () => {
    const { client } = fake(okAnswers({ people: { data: null, error: { message: 'offline' } } }));
    expect((await loadApprovals(client)).status).toBe('error');
    const { client: c2 } = fake(okAnswers({ balance_records: { data: null, error: { message: 'offline' } } }));
    expect((await loadApprovals(c2)).status).toBe('error');
  });

  it('shows no request card when nothing is pending', async () => {
    const { state } = await loaded({ purchase_requests: { data: [], error: null } });
    expect(state.pending).toEqual([]);
    expect(state.earlier).toEqual([]);
  });
});

describe('answerable', () => {
  const budgets = (rows: ReturnType<typeof budgetRow>[]): Budget[] =>
    rows.map((b) => ({ id: b.id, kind: 'personal', name: b.name, ownerName: b.name, ownerRole: 'child', isMine: false, currency: 'CAD', archivedAt: null, canEdit: b.can_edit }));
  it('keeps pending requests in budgets the parent can edit', () => {
    const rows = [requestRow(), requestRow({ id: 'r2', budget_id: 'b-sam' }), requestRow({ id: 'r3', status: 'approved' })].map((r) => toRequest(r) as RequestRow);
    expect(answerable(rows, budgets(BUDGETS)).map((r) => r.id)).toEqual(['req-lego']);
  });
});

describe('words', () => {
  const now = new Date('2026-12-14T15:00:00Z');
  it('says when the child asked', () => {
    expect(askedWhen('2026-12-14T14:59:30Z', 'America/Toronto', now)).toBe('just now');
    expect(askedWhen('2026-12-14T14:59:00Z', 'America/Toronto', now)).toBe('1 minute ago');
    expect(askedWhen('2026-12-14T14:56:00Z', 'America/Toronto', now)).toBe('4 minutes ago');
    expect(askedWhen('2026-12-14T13:30:00Z', 'America/Toronto', now)).toBe('1 hour ago');
    expect(askedWhen('2026-12-14T05:00:00Z', 'America/Toronto', now)).toBe('10 hours ago');
    expect(askedWhen('2026-12-13T12:00:00Z', 'America/Toronto', now)).toBe('Dec 13');
  });

  it('shows the item with its category, or alone', () => {
    const r = toRequest(requestRow()) as RequestRow;
    expect(itemLine(r, [{ id: 'cat-toys', name: 'Toys' }])).toBe('Lego set · Toys');
    expect(itemLine({ ...r, categoryId: null }, [])).toBe('Lego set');
    expect(itemLine(r, [])).toBe('Lego set');
  });

  it('starts the chips at the request’s category and account', async () => {
    const { state } = await loaded();
    const card = state.pending[0] as PendingCard;
    expect(startingPicks(card, state.categories)).toEqual({ categoryId: 'cat-toys', accountId: 'rec-leo-main' });
    // A deleted category starts at No category; an account no longer payable starts at the main one.
    const moved = { ...card, request: { ...card.request, categoryId: 'cat-gone', accountId: 'rec-leo-old' } };
    expect(startingPicks(moved, state.categories)).toEqual({ categoryId: null, accountId: 'rec-leo-main' });
    expect(startingPicks({ ...card, accounts: [] }, state.categories).accountId).toBeNull();
  });

  it('says what happened after an answer', async () => {
    const { state } = await loaded();
    const card = state.pending[0] as PendingCard;
    expect(doneLine(card, 'approved', 'Dad')).toBe(`Approved. The ${cad(24)} is now in Leo's spending, marked "approved by Dad".`);
    expect(doneLine(card, 'declined', 'Dad')).toBe('Declined. Leo will see your answer.');
  });

  it('turns refusals into plain words', () => {
    expect(answerMessage({ code: 'P0001', message: 'request_not_pending' })).toEqual({ message: APPROVALS_MESSAGES.alreadyAnswered, reload: true });
    expect(answerMessage({ code: 'P0001', message: 'request_not_found' })).toEqual({ message: APPROVALS_MESSAGES.alreadyAnswered, reload: true });
    expect(answerMessage({ code: '42501', message: 'not_allowed' }).message).toBe(APPROVALS_MESSAGES.notAllowed);
    expect(answerMessage({ code: 'P0001', message: 'account_unavailable' }).message).toBe(APPROVALS_MESSAGES.pickAccount);
    expect(answerMessage({ code: 'P0001', message: 'category_unavailable' }).message).toBe(APPROVALS_MESSAGES.pickCategory);
    expect(answerMessage({ message: 'Failed to fetch' }).message).toBe(APPROVALS_MESSAGES.saveFailed);
  });
});

describe('answering', () => {
  it('approves with the category and account picked', async () => {
    const { client, rpcs } = fake({ rpc: { approve_purchase_request: { data: { id: 'req-lego', status: 'approved', transaction_id: 't1' }, error: null } } });
    expect(await approveRequest(client, 'req-lego', 'cat-toys', 'rec-leo-save')).toEqual({ ok: true });
    expect(rpcs).toEqual([
      { fn: 'approve_purchase_request', args: { p_request_id: 'req-lego', p_category_id: 'cat-toys', p_balance_record_id: 'rec-leo-save' } },
    ]);
  });

  it('declines', async () => {
    const { client, rpcs } = fake({ rpc: { decline_purchase_request: { data: { id: 'req-lego', status: 'declined' }, error: null } } });
    expect(await declineRequest(client, 'req-lego')).toEqual({ ok: true });
    expect(rpcs).toEqual([{ fn: 'decline_purchase_request', args: { p_request_id: 'req-lego' } }]);
  });

  it('reloads when the other parent answered first', async () => {
    const { client } = fake({ rpc: { approve_purchase_request: { data: null, error: { code: 'P0001', message: 'request_not_pending' } } } });
    expect(await approveRequest(client, 'req-lego', null, 'rec-leo-main')).toEqual({ ok: false, message: APPROVALS_MESSAGES.alreadyAnswered, reload: true });
  });

  it('does not claim success on an odd answer', async () => {
    const { client } = fake({ rpc: { decline_purchase_request: { data: null, error: null } } });
    expect(await declineRequest(client, 'req-lego')).toEqual({ ok: false, message: APPROVALS_MESSAGES.saveFailed, reload: false });
  });
});

describe('Home card and badge (D-4)', () => {
  it('summarizes one pending request', async () => {
    const { client } = fake(okAnswers());
    const summary = await loadRequestSummary(client);
    expect(summary).toEqual({
      count: 1,
      one: { name: 'Leo', item: 'Lego set', amount: cad(24) },
      names: ['Leo'],
      items: [{ id: 'req-lego', createdAt: '2026-12-14T14:56:00Z' }],
    });
    expect(homeCardWords(summary)).toEqual({ title: 'Leo is asking to buy', body: `Lego set, ${cad(24)}` });
  });

  it('summarizes several, naming each child once', async () => {
    const { client } = fake(
      okAnswers({
        purchase_requests: {
          data: [
            requestRow(),
            requestRow({ id: 'r2', description: 'Book' }),
            requestRow({ id: 'r3', budget_id: 'b-ava', child_person_id: 'p-ava' }),
          ],
          error: null,
        },
      }),
    );
    const summary = await loadRequestSummary(client);
    expect(summary?.count).toBe(3);
    // DIP-S11.1 D-1: each open request's id and time, for the phone's notifications.
    expect(summary?.items.map((i) => i.id)).toEqual(['req-lego', 'r2', 'r3']);
    expect(homeCardWords(summary)).toEqual({ title: '3 requests to answer', body: 'From Leo and Ava' });
  });

  it('shows no card with nothing to answer, or when the read fails', async () => {
    const { client } = fake(okAnswers({ purchase_requests: { data: [], error: null } }));
    expect(homeCardWords(await loadRequestSummary(client))).toBeNull();
    const { client: c2 } = fake(okAnswers({ purchase_requests: { data: null, error: { message: 'offline' } } }));
    expect(await loadRequestSummary(c2)).toBeNull();
  });

  it('counts requests in the badge with notices', () => {
    expect(badgeCount({ notices: 2, requests: 1 })).toBe(3);
  });
});

describe('the Approvals screen', () => {
  const screen = readFileSync(join(__dirname, '..', 'app', '(app)', 'approvals.tsx'), 'utf8');
  it('draws every state inside the shell, with Back to Home', () => {
    const pages = screen.match(/<ShellPage\b[^>]*>/g) ?? [];
    expect(pages.length).toBeGreaterThanOrEqual(3);
    for (const tag of pages) expect(tag).toContain('back="/home"');
    expect(screen).toContain('title={APPROVALS_TEXT.title}');
  });

  it('is the menu row’s address', () => {
    expect(APPROVALS_PATH).toBe('/approvals');
    expect(APPROVALS_TEXT.title).toBe('Requests to approve');
  });

  it('keeps the state type in step', () => {
    const s: ApprovalsState = { status: 'not-parent' };
    expect(s.status).toBe('not-parent');
  });
});
