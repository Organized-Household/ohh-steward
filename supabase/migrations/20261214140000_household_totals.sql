-- S6.6 Household totals (documentation/dips/DIP-S6.6.md). Two read functions; no table, policy,
-- grant or trigger changes.

-- 1. The month's totals across the budgets the caller can see (D-1; AC1, AC3). ------------------
-- Security invoker: the read rules on periods, budget_lines and period_spending decide which
-- budgets give rows, so a budget the caller can't view never reaches the sum by any route.
-- Only an active parent may ask (AC3); anyone else gets not_allowed (42501).
create function public.household_totals(p_month date)
returns table (budget_id uuid, category_id uuid, planned numeric, spent numeric)
language plpgsql stable security invoker set search_path = '' as $$
#variable_conflict use_column
begin
  if not exists (select 1 from private.current_person() me where me.role = 'parent') then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_month is null or extract(day from p_month) <> 1 then
    raise exception 'invalid_month' using errcode = '22023';
  end if;

  return query
  with months as (
    select p.id as period_id, p.budget_id as period_budget
    from public.periods p
    join public.budgets b
      on b.id = p.budget_id
     and b.archived_at is null
     and b.deleted_at is null
    where p.start_date = p_month
  ),
  plan as (
    select l.period_id, l.category_id, l.planned_amount
    from public.budget_lines l
    join months m on m.period_id = l.period_id
  ),
  spend as (
    select s.period_id, s.category_id, s.spent
    from public.period_spending s
    join months m on m.period_id = s.period_id
  )
  select m.period_budget,
         coalesce(pl.category_id, sp.category_id),
         coalesce(pl.planned_amount, 0)::numeric,
         coalesce(sp.spent, 0)::numeric
  from plan pl
  full join spend sp
    on sp.period_id = pl.period_id
   and sp.category_id = pl.category_id
  join months m on m.period_id = coalesce(pl.period_id, sp.period_id);
end $$;
comment on function public.household_totals(date) is 'S6.6: planned and spent per budget and category for one month, across the budgets the caller can view (runs with the caller''s rights). Active parents only (42501).';

revoke all on function public.household_totals(date) from public, anon;
grant execute on function public.household_totals(date) to authenticated;

-- 2. Whose budgets the totals leave out (D-2; B-1 a; AC2). --------------------------------------
-- Security definer, because it must see budgets the caller can't. It gives the owner's display
-- name (already shown to every member on People) and why, never an id, amount, category or
-- typed budget name. Active parents only; anyone else gets no rows (reviewer note 1).
create function public.household_budgets_left_out()
returns table (owner_display_name text, reason text)
language sql stable security definer set search_path = '' as $$
  select o.display_name,
         case when o.role = 'parent' then 'privacy_between_parents' else 'other_adult' end
  from private.current_person() me
  join public.budgets b
    on b.household_id = me.household_id
   and b.kind = 'personal'
   and b.archived_at is null
   and b.deleted_at is null
  join public.people o
    on o.id = b.owner_person_id
   and o.status = 'active'
   and o.deleted_at is null
   and o.id <> me.person_id
  where me.role = 'parent'
    and not private.can_view_budget(b.id)
  order by o.display_name
$$;
comment on function public.household_budgets_left_out() is 'S6.6: the owner''s name and the reason for each budget in the caller''s household that Household totals leaves out. Names only, no amounts. Nothing for anyone but an active parent.';

revoke all on function public.household_budgets_left_out() from public, anon;
grant execute on function public.household_budgets_left_out() to authenticated;
