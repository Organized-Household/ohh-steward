-- STEW-189 Family currency, picked automatically from the region (documentation/dips/DIP-STEW-189.md).
-- One-time DDL; no user input. The household has a currency; new budgets copy it; sign-up passes the
-- browser's pick; the owner can change it only while the household has no money yet.

-- 1. The household's currency (D-1, B-4 (a)) ------------------------------------------------
-- Existing households take the default, CAD, which is what all their budgets already hold.
alter table public.households
  add column currency char(3) not null default 'CAD'
    constraint households_currency_fkey references public.currency (code);
comment on column public.households.currency is
  'The family''s currency (ISO 4217). Every budget in the household holds it. Set at sign-up from the browser''s region; the owner changes it with set_household_currency before any money is entered (DIP-STEW-189). No client grant.';
-- Members read it through the existing table-level select on households; no update grant is added.

-- 2. New budgets copy it (D-2) ---------------------------------------------------------------
create or replace function private.create_household_budget() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.plan = 'family' then
    insert into public.budgets (household_id, kind, name, currency)
      values (new.id, 'household', 'Household', new.currency);
  end if;
  return null;
end $$;
comment on function private.create_household_budget() is
  'Creates exactly one household budget, in the household''s currency, for each new Family household (S2.2 AC1, DIP-STEW-189 D-2); an Individual household gets none (S4.2 B-2).';

create or replace function private.create_personal_budget() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.budgets (household_id, kind, owner_person_id, name, archived_at, currency)
  values (
    new.household_id, 'personal', new.id, new.display_name,
    case when new.status = 'active' and new.deleted_at is null then null else now() end,
    coalesce((select h.currency from public.households h where h.id = new.household_id), 'CAD')
  );
  return null;
end $$;
comment on function private.create_personal_budget() is
  'Creates exactly one personal budget, in the household''s currency, for each new person (S2.2 AC1, DIP-STEW-189 D-2).';

-- 3. Has the household any money yet? (D-4, reviewer's condition) ------------------------------
-- Every public table with an amount column is listed here; a pgTAP check fails when a new one
-- appears. A period alone is not money: only a budget line with a planned amount above 0 is.
create function private.household_has_money(p_household_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.balance_records where household_id = p_household_id)
      or exists (select 1 from public.transactions where household_id = p_household_id)
      or exists (select 1 from public.transaction_splits where household_id = p_household_id)
      or exists (select 1 from public.budget_lines where household_id = p_household_id and planned_amount > 0)
      or exists (select 1 from public.allowance_schedules where household_id = p_household_id)
      or exists (select 1 from public.allowance_entries where household_id = p_household_id)
      or exists (select 1 from public.daily_limits where household_id = p_household_id)
      or exists (select 1 from public.purchase_requests where household_id = p_household_id)
      or exists (select 1 from public.favourites where household_id = p_household_id)
      or exists (select 1 from public.import_rows where household_id = p_household_id)
      or exists (select 1 from public.leftover_moves where household_id = p_household_id)
$$;
comment on function private.household_has_money(uuid) is
  'True once the household has any amount stored: an account or goal, a transaction or split, a budget line above 0, an allowance, a daily limit, a purchase request, a favourite, an import row or a leftover move (DIP-STEW-189 D-4). A period with no planned amounts is not money.';
revoke all on function private.household_has_money(uuid) from public, anon, authenticated;

-- 4. Reading it with the change flag (D-6) ----------------------------------------------------
create function public.my_household_currency()
returns table (currency text, can_change boolean)
language sql stable security definer set search_path = '' as $$
  select h.currency::text,
         me.is_owner and not private.household_has_money(h.id)
  from private.current_person() me
  join public.households h on h.id = me.household_id
$$;
comment on function public.my_household_currency() is
  'The caller''s household currency, and whether the caller may change it now: only the owner, and only while the household has no money (DIP-STEW-189 D-4, D-6, B-3 (a)). No row without a household.';
revoke all on function public.my_household_currency() from public, anon, authenticated;
grant execute on function public.my_household_currency() to authenticated;

-- 5. Changing it (D-4, B-3 (a)) -------------------------------------------------------------
create function public.set_household_currency(p_currency text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_code text := upper(btrim(coalesce(p_currency, '')));
  v_household uuid;
  v_is_owner boolean;
begin
  select me.household_id, me.is_owner into v_household, v_is_owner from private.current_person() me;
  if v_household is null or not coalesce(v_is_owner, false) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from public.currency where code = v_code) then
    raise exception 'unknown_currency' using errcode = '22023';
  end if;

  -- One change at a time per household, checked against money after the lock.
  perform 1 from public.households where id = v_household for update;
  if private.household_has_money(v_household) then
    raise exception 'money_entered' using errcode = 'P0001';
  end if;

  update public.households set currency = v_code where id = v_household and currency <> v_code;
  -- Every budget, archived and deleted too, so the family is never split. The money FKs
  -- (on update restrict) stay as the second guard.
  update public.budgets set currency = v_code where household_id = v_household and currency <> v_code;
  return v_code;
end $$;
comment on function public.set_household_currency(text) is
  'The owner sets the family''s currency and every budget''s, before any money is entered. Refuses not_allowed (42501) for anyone else, unknown_currency (22023), money_entered (P0001) once the household has money (DIP-STEW-189 D-4).';
revoke all on function public.set_household_currency(text) from public, anon, authenticated;
grant execute on function public.set_household_currency(text) to authenticated;

-- 6. The side door closes (D-8) --------------------------------------------------------------
revoke update (currency) on public.budgets from authenticated;

-- 7. Sign-up passes the browser's pick (D-3) --------------------------------------------------
drop function public.register_household(uuid, text, text, public.plan_kind, public.billing_period, text, text);

create function public.register_household(
  p_auth_user_id uuid,
  p_first_name text,
  p_last_name text,
  p_plan public.plan_kind,
  p_billing_period public.billing_period,
  p_time_zone text,
  p_age_wording_version text,
  p_currency text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_first text := btrim(coalesce(p_first_name, ''));
  v_last text := btrim(coalesce(p_last_name, ''));
  v_zone text := btrim(coalesce(p_time_zone, ''));
  v_currency text := upper(btrim(coalesce(p_currency, '')));
  v_household uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
begin
  -- No 18+ statement, no household (S4.6 AC2). Checked before anything is written.
  if p_age_wording_version is null
     or not exists (select 1 from private.age_attestation_wordings where version = p_age_wording_version) then
    raise exception 'age_not_confirmed' using errcode = '22023';
  end if;
  if p_auth_user_id is null or p_plan is null or p_billing_period is null then
    raise exception 'details_missing' using errcode = '22023';
  end if;
  if char_length(v_first) not between 1 and 60 or char_length(v_last) not between 1 and 60 then
    raise exception 'name_out_of_range' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users where id = p_auth_user_id) then
    raise exception 'unknown_user' using errcode = '22023';
  end if;
  -- One household per sign-in (DIP-S4.2 R-2).
  if exists (select 1 from public.people where auth_user_id = p_auth_user_id) then
    raise exception 'already_registered' using errcode = 'P0001';
  end if;
  -- A zone the database doesn't know falls back to Toronto rather than blocking sign-up (DIP-S4.2 R-4).
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = v_zone) then
    v_zone := 'America/Toronto';
  end if;
  -- A missing or unknown currency falls back to CAD the same way (DIP-STEW-189 D-3).
  if not exists (select 1 from public.currency where code = v_currency) then
    v_currency := 'CAD';
  end if;

  insert into public.households (id, name, owner_person_id, time_zone, plan, billing_period, currency)
    values (v_household, v_last, v_owner, v_zone, p_plan, p_billing_period, v_currency);
  insert into public.people (id, household_id, auth_user_id, display_name, role, sign_in_type)
    values (v_owner, v_household, p_auth_user_id, v_first, 'parent', 'email');
  insert into private.age_attestations (household_id, person_id, wording_version)
    values (v_household, v_owner, p_age_wording_version);
  return v_household;
end $$;
comment on function public.register_household(uuid, text, text, public.plan_kind, public.billing_period, text, text, text) is
  'Server only (service_role). Makes an unpaid household named for the last name, with the signed-up user as its owner Parent named by the first name, on the chosen plan and billing period, in the chosen currency, and records the owner''s 18+ statement. Refuses age_not_confirmed without a known wording version, and already_registered when the user already belongs to a household; an unknown time zone becomes America/Toronto and an unknown currency CAD (DIP-S4.2, DIP-S4.6, DIP-STEW-189).';

revoke all on function public.register_household(uuid, text, text, public.plan_kind, public.billing_period, text, text, text)
  from public, anon, authenticated;
grant execute on function public.register_household(uuid, text, text, public.plan_kind, public.billing_period, text, text, text)
  to service_role;
