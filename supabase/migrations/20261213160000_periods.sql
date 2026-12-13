-- S6.5 Periods and first setup (documentation/dips/DIP-S6.5.md B-2, B-3, D-1, D-2, D-7).
-- One-time DDL; no user input. No grant, policy or trigger on any table changes.
-- "This month" is the month of today's date in the household's time zone (ATD DD-06).

-- 1. Roll a budget forward to this month, copying the plan once (B-2, B-3, D-1). ----------
-- Security definer so someone with view rights only can roll forward too (B-2 (a)); the
-- first check is can_view_budget, and a caller who can't view gets no row and nothing is
-- written. It never makes a budget's first period: that is first setup (set_up_budget).
-- History rows written by the copy still name the caller: the audit trigger reads auth.uid(),
-- which a definer function doesn't change (reviewer note 1).
create function public.ensure_period(p_budget_id uuid)
returns table (id uuid, start_date date, end_date date)
language plpgsql volatile security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_household uuid;
  v_current date;
  v_floor date;
  v_prev uuid;
  v_month date;
  v_new uuid;
begin
  if p_budget_id is null or not private.can_view_budget(p_budget_id) then
    return;
  end if;

  select b.household_id,
         date_trunc('month', (now() at time zone h.time_zone))::date,
         date_trunc('month', (b.created_at at time zone h.time_zone))::date
    into v_household, v_current, v_floor
  from public.budgets b
  join public.households h on h.id = b.household_id
  where b.id = p_budget_id and b.archived_at is null and b.deleted_at is null;
  if not found then
    return;  -- archived or deleted budgets get nothing new
  end if;

  -- Two people opening the budget at once: the second waits, then finds the months made.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ensure_period:' || p_budget_id::text, 0));

  select p.id, p.start_date into v_prev, v_month
  from public.periods p
  where p.budget_id = p_budget_id
  order by p.start_date desc
  limit 1;
  if v_prev is null then
    return;  -- no period yet: first setup is needed
  end if;

  -- Every missing month in order, each copying the one before (B-3 (a)). The loop stops at
  -- this month and never starts before the budget's first month (reviewer note 2); when the
  -- latest period is already this month or later it does nothing.
  v_month := greatest((v_month + interval '1 month')::date, v_floor);
  while v_month <= v_current loop
    v_new := null;
    insert into public.periods (household_id, budget_id, start_date, end_date)
    values (v_household, p_budget_id, v_month, (v_month + interval '1 month' - interval '1 day')::date)
    on conflict on constraint periods_budget_start_key do nothing
    returning periods.id into v_new;

    if v_new is not null then
      -- Made by this call: copy the plan, once only. Deleted categories aren't carried forward.
      insert into public.budget_lines (household_id, period_id, category_id, planned_amount)
      select bl.household_id, v_new, bl.category_id, bl.planned_amount
      from public.budget_lines bl
      join public.categories c on c.id = bl.category_id
      where bl.period_id = v_prev and c.deleted_at is null;
      v_prev := v_new;
    else
      select p.id into v_prev from public.periods p
      where p.budget_id = p_budget_id and p.start_date = v_month;
    end if;
    v_month := (v_month + interval '1 month')::date;
  end loop;

  return query
    select p.id, p.start_date, p.end_date
    from public.periods p
    where p.budget_id = p_budget_id and p.start_date = v_current;
end $$;
comment on function public.ensure_period(uuid) is 'This month''s period for a budget the caller can view, making any missing months first, each with the month before''s planned amounts (live categories only), once only. No row when the budget has no period yet (first setup), is archived or deleted, or the caller cannot view it.';

-- 2. First setup: this month's period and its plan in one step (D-2). ----------------------
-- Security invoker: the periods and budget_lines insert rules (edit rights) decide (AC4).
create function public.set_up_budget(p_budget_id uuid, p_lines jsonb)
returns table (id uuid, start_date date, end_date date)
language plpgsql volatile security invoker set search_path = '' as $$
#variable_conflict use_column
declare
  v_household uuid;
  v_month date;
  v_period uuid;
  v_line jsonb;
  v_category uuid;
  v_amount numeric(12, 2);
begin
  select b.household_id, date_trunc('month', (now() at time zone h.time_zone))::date
    into v_household, v_month
  from public.budgets b
  join public.households h on h.id = b.household_id
  where b.id = p_budget_id and b.archived_at is null and b.deleted_at is null;
  if not found then
    raise exception 'budget_unavailable' using errcode = 'P0001';  -- not visible, archived or deleted
  end if;

  -- Same lock as ensure_period, so two parents can't both make the first month.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ensure_period:' || p_budget_id::text, 0));
  if exists (select 1 from public.periods p where p.budget_id = p_budget_id) then
    raise exception 'already_set_up' using errcode = 'P0001';
  end if;

  insert into public.periods (household_id, budget_id, start_date, end_date)
  values (v_household, p_budget_id, v_month, (v_month + interval '1 month' - interval '1 day')::date)
  returning periods.id into v_period;

  for v_line in select value from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    v_category := (v_line ->> 'category_id')::uuid;
    v_amount := (v_line ->> 'planned_amount')::numeric(12, 2);  -- not a number: 22P02
    if not exists (select 1 from public.categories c
                   where c.id = v_category and c.household_id = v_household and c.deleted_at is null) then
      raise exception 'category_unavailable' using errcode = 'P0001';
    end if;
    insert into public.budget_lines (household_id, period_id, category_id, planned_amount)
    values (v_household, v_period, v_category, v_amount)  -- negative: 23514
    on conflict on constraint budget_lines_period_category_key
      do update set planned_amount = excluded.planned_amount;
  end loop;

  return query
    select p.id, p.start_date, p.end_date from public.periods p where p.id = v_period;
end $$;
comment on function public.set_up_budget(uuid, jsonb) is 'First setup: makes this month''s period and its planned amounts ([{category_id, planned_amount}]) in one step. Raises budget_unavailable, already_set_up, category_unavailable; edit rights and amount checks come from the table rules (42501, 23514, 22P02).';

-- 3. A plan change for one period (D-2). ---------------------------------------------------
create function public.save_plan(p_period_id uuid, p_lines jsonb)
returns void
language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_household uuid;
  v_line jsonb;
  v_category uuid;
  v_amount numeric(12, 2);
begin
  select p.household_id into v_household from public.periods p where p.id = p_period_id;
  if not found then
    raise exception 'period_unavailable' using errcode = 'P0001';
  end if;

  for v_line in select value from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    v_category := (v_line ->> 'category_id')::uuid;
    v_amount := (v_line ->> 'planned_amount')::numeric(12, 2);  -- not a number: 22P02
    if not exists (select 1 from public.categories c
                   where c.id = v_category and c.household_id = v_household and c.deleted_at is null) then
      raise exception 'category_unavailable' using errcode = 'P0001';
    end if;
    insert into public.budget_lines (household_id, period_id, category_id, planned_amount)
    values (v_household, p_period_id, v_category, v_amount)  -- negative: 23514; no edit rights: 42501
    on conflict on constraint budget_lines_period_category_key
      do update set planned_amount = excluded.planned_amount;
  end loop;
end $$;
comment on function public.save_plan(uuid, jsonb) is 'Saves planned amounts ([{category_id, planned_amount}]) into one period. Raises period_unavailable, category_unavailable; edit rights and amount checks come from the table rules (42501, 23514, 22P02).';

revoke all on function public.ensure_period(uuid) from public, anon, authenticated;
revoke all on function public.set_up_budget(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.save_plan(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.ensure_period(uuid) to authenticated;
grant execute on function public.set_up_budget(uuid, jsonb) to authenticated;
grant execute on function public.save_plan(uuid, jsonb) to authenticated;
