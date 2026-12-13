-- S4.2 Registration creates an unpaid household (documentation/dips/DIP-S4.2.md).
-- One-time DDL; no user input. The plan and billing period are chosen at sign-up and kept on
-- the household; no client can write them (no column grant). The website's server makes the
-- household through one function that only the service role may run (B-3 (a), R-2).

-- 1. Plan and billing period (B-2 (a), OC-2, OC-3) -----------------------------------------
create type public.plan_kind as enum ('family', 'individual');
create type public.billing_period as enum ('monthly', 'yearly');

alter table public.households
  add column plan public.plan_kind not null default 'family',
  add column billing_period public.billing_period not null default 'monthly';
comment on column public.households.plan is
  'family: up to 5 people, 5 personal budgets and the household budget. individual: 1 person and 1 personal budget, no household budget. Set at sign-up; no client grant.';
comment on column public.households.billing_period is
  'monthly or yearly, chosen at sign-up. Nothing is charged until payments start; no client grant.';

-- Reading: the S2.4 table-level SELECT grant and the households_read policy already cover the
-- new columns for members of the household. Writing: the only client grant on households is
-- update (parent_visibility), so plan and billing_period stay out of reach (R-3).

-- 2. Plan limits in the database (R-3) ------------------------------------------------------

-- An individual household has no household budget.
create or replace function private.create_household_budget() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.plan = 'family' then
    insert into public.budgets (household_id, kind, name) values (new.id, 'household', 'Household');
  end if;
  return null;
end $$;
comment on function private.create_household_budget() is
  'Creates exactly one household budget for each new Family household (S2.2 AC1); an Individual household gets none (S4.2 B-2).';

-- 5 active people for Family, 1 for Individual. Locks the household row so parallel changes
-- are checked one after the other (ATD §3.4).
create or replace function private.check_people_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_active integer;
  v_plan public.plan_kind;
begin
  if tg_op = 'UPDATE' and new.household_id is distinct from old.household_id then
    raise exception 'household_change_not_allowed' using errcode = 'P0001';
  end if;

  if new.status = 'active' and new.deleted_at is null
     and (tg_op = 'INSERT' or not (old.status = 'active' and old.deleted_at is null)) then
    select plan into v_plan from public.households where id = new.household_id for update;
    select count(*) into v_active
      from public.people
      where household_id = new.household_id
        and status = 'active'
        and deleted_at is null
        and id <> new.id;
    if v_plan = 'individual' and v_active >= 1 then
      raise exception 'limit_reached'
        using errcode = 'P0001', detail = 'people', hint = 'This plan is for one person';
    end if;
    if v_active >= 5 then
      raise exception 'limit_reached'
        using errcode = 'P0001', detail = 'people', hint = 'All 5 places are used';
    end if;
  end if;

  return new;
end $$;
comment on function private.check_people_limit() is
  'Raises limit_reached (detail people) past 5 active people, or past 1 on the Individual plan; household_change_not_allowed when a person would move.';

-- 6 live budgets for Family; 1 live budget, a personal one, for Individual.
create or replace function private.check_budget_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_live integer;
  v_plan public.plan_kind;
begin
  if tg_op = 'UPDATE' and (
       new.household_id is distinct from old.household_id
       or new.kind is distinct from old.kind
       or new.owner_person_id is distinct from old.owner_person_id
     ) then
    raise exception 'budget_change_not_allowed' using errcode = 'P0001';
  end if;

  if new.archived_at is null and new.deleted_at is null
     and (tg_op = 'INSERT' or not (old.archived_at is null and old.deleted_at is null)) then
    select plan into v_plan from public.households where id = new.household_id for update;
    select count(*) into v_live
      from public.budgets
      where household_id = new.household_id
        and archived_at is null
        and deleted_at is null
        and id <> new.id;
    if v_plan = 'individual' and (new.kind <> 'personal' or v_live >= 1) then
      raise exception 'limit_reached'
        using errcode = 'P0001', detail = 'budgets', hint = 'This plan has one budget';
    end if;
    if v_live >= 6 then
      raise exception 'limit_reached'
        using errcode = 'P0001', detail = 'budgets', hint = 'All 6 budgets are used';
    end if;
  end if;

  return new;
end $$;
comment on function private.check_budget_rules() is
  'Raises limit_reached (detail budgets) past 6 live budgets, or on the Individual plan for anything but one live personal budget; budget_change_not_allowed when household, kind or owner would change.';

-- 3. Making the household (B-1 (a), B-3 (a), B-4 (a), R-2, R-4) --------------------------------
create function public.register_household(
  p_auth_user_id uuid,
  p_first_name text,
  p_last_name text,
  p_plan public.plan_kind,
  p_billing_period public.billing_period,
  p_time_zone text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_first text := btrim(coalesce(p_first_name, ''));
  v_last text := btrim(coalesce(p_last_name, ''));
  v_zone text := btrim(coalesce(p_time_zone, ''));
  v_household uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
begin
  if p_auth_user_id is null or p_plan is null or p_billing_period is null then
    raise exception 'details_missing' using errcode = '22023';
  end if;
  if char_length(v_first) not between 1 and 60 or char_length(v_last) not between 1 and 60 then
    raise exception 'name_out_of_range' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users where id = p_auth_user_id) then
    raise exception 'unknown_user' using errcode = '22023';
  end if;
  -- One household per sign-in (R-2).
  if exists (select 1 from public.people where auth_user_id = p_auth_user_id) then
    raise exception 'already_registered' using errcode = 'P0001';
  end if;
  -- A zone the database doesn't know falls back to Toronto rather than blocking sign-up (R-4).
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = v_zone) then
    v_zone := 'America/Toronto';
  end if;

  insert into public.households (id, name, owner_person_id, time_zone, plan, billing_period)
    values (v_household, v_last, v_owner, v_zone, p_plan, p_billing_period);
  insert into public.people (id, household_id, auth_user_id, display_name, role, sign_in_type)
    values (v_owner, v_household, p_auth_user_id, v_first, 'parent', 'email');
  return v_household;
end $$;
comment on function public.register_household(uuid, text, text, public.plan_kind, public.billing_period, text) is
  'Server only (service_role). Makes an unpaid household named for the last name, with the signed-up user as its owner Parent named by the first name, on the chosen plan and billing period. Refuses already_registered when the user already belongs to a household; an unknown time zone becomes America/Toronto (DIP-S4.2).';

revoke all on function public.register_household(uuid, text, text, public.plan_kind, public.billing_period, text)
  from public, anon, authenticated;
grant execute on function public.register_household(uuid, text, text, public.plan_kind, public.billing_period, text)
  to service_role;
