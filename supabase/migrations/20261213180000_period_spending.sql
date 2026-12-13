-- S6.2 Budget home (DIP-S6.2 B-2 (a), D-1): what was spent in each period, per category.
-- Runs with the caller's rights (security_invoker), like balance_record_totals, so the read rules
-- on periods, transactions and budgets all apply: a budget the caller can't view gives no row by
-- any route (AC3). Spent counts expenses only (B-1): income doesn't change left to spend, and
-- transfers between accounts never count (there is no transfers table; extra S11.4 adds its own).
-- Deleted transactions and archived or deleted budgets are left out (reviewer notes).
create view public.period_spending with (security_invoker = true) as
select
  p.id as period_id,
  p.budget_id,
  t.category_id,
  sum(t.amount) as spent
from public.periods p
join public.budgets b
  on b.id = p.budget_id
 and b.archived_at is null
 and b.deleted_at is null
join public.transactions t
  on t.budget_id = p.budget_id
 and t.occurred_on between p.start_date and p.end_date
 and t.direction = 'expense'
 and t.deleted_at is null
group by p.id, p.budget_id, t.category_id;
comment on view public.period_spending is 'Expenses per period and category (null category = none), deleted transactions and archived budgets left out. Runs with the caller''s rights.';

-- Same grant pattern as balance_record_totals (20261212070500): select only; anon gets no row
-- because every read policy is for authenticated.
revoke all on table public.period_spending from anon, authenticated;
grant select on table public.period_spending to anon, authenticated;
