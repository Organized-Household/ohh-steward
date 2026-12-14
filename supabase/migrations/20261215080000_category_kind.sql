-- STEW-149 Income lines (documentation/dips/DIP-STEW-149.md, B-1 (a), B-2 (a)).
-- One-time DDL; no user input. A category now has a type: Money out (expense, the default, so
-- every existing category keeps working as it does) or Money in (income). A parent sets it on
-- the Categories page. My budget shows a Money in line as "received of planned" from the new
-- period_received view, and Left to spend counts Money out categories only. period_spending and
-- household_totals are unchanged.

-- 1. The type (D-1, D-2) -------------------------------------------------------------------
create type public.category_kind as enum ('expense', 'income');
comment on type public.category_kind is 'Money out (expense) or Money in (income), set per category by a parent (STEW-149).';

alter table public.categories
  add column kind public.category_kind not null default 'expense';
comment on column public.categories.kind is
  'Money out (expense, default) or Money in (income). A budget line in a Money in category is planned income: My budget shows it as received of planned and Left to spend leaves it out (STEW-149).';

-- 2. Parents set it when adding or editing (D-5) --------------------------------------------
-- The table-level select grant already covers the new column. The insert and update column
-- grants gain kind; the existing parent-only insert and update policies still decide who may
-- write, so a child still cannot add a category or change its type.
grant insert (kind), update (kind) on table public.categories to authenticated;

-- 3. Money received per period and category (D-2, D-3) -------------------------------------
-- The mirror of period_spending for money in: income entries in the period, a split entry
-- counted per part, deleted entries, moves between accounts and archived budgets left out.
-- Runs with the caller's rights, so a caller sees only budgets they may see.
create view public.period_received with (security_invoker = true) as
select
  p.id as period_id,
  p.budget_id,
  coalesce(s.category_id, t.category_id) as category_id,
  sum(coalesce(s.amount, t.amount)) as received
from public.periods p
join public.budgets b
  on b.id = p.budget_id
 and b.archived_at is null
 and b.deleted_at is null
join public.transactions t
  on t.budget_id = p.budget_id
 and t.occurred_on between p.start_date and p.end_date
 and t.direction = 'income'
 and t.deleted_at is null
 and t.transfer_id is null
left join public.transaction_splits s
  on s.transaction_id = t.id
group by p.id, p.budget_id, coalesce(s.category_id, t.category_id);
comment on view public.period_received is 'Money in per period and category (null category = none); a split entry counts each part in its own category. Deleted transactions, goal moves and archived budgets left out. Runs with the caller''s rights (STEW-149).';

revoke all on table public.period_received from anon, authenticated;
grant select on table public.period_received to authenticated;
