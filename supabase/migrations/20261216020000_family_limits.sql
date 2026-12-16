-- STEW-161 Family plan: up to 7 people, at most 2 parents and 5 others, and 8 budgets
-- (documentation/dips/DIP-STEW-161.md, approved Dec 16: B-1 (a), B-2 (a)). One-time DDL; no user input.
-- Same error code everywhere (limit_reached, P0001, detail people or budgets); only the hints change:
--   "A family can have 2 parents", "A family can have 5 children", "All 7 places are used",
--   "All 8 budgets are used". Individual is unchanged ("This plan is for one person").
-- Every path that adds a person or an invite already holds the household row lock
-- (people_limit trigger, create_child, create_invite, accept_invite, create_adult), so the role
-- count and the total count below are read under that one lock: two quick invites can't both pass.
-- A household that already has 3 parents keeps working; it just can't add or restore another
-- parent (B-2 (a)). Nobody is over 7 people today (the old limit was 5), so no data changes.

-- 1. The places check now knows the role being added (D-1, D-2) ------------------------------
drop function private.check_places(uuid, uuid);

create function private.check_places(
  p_household_id uuid,
  p_role public.person_role,
  p_except_person uuid default null
) returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_plan public.plan_kind;
  v_total integer;
  v_parents integer;
begin
  select h.plan into v_plan from public.households h where h.id = p_household_id;

  -- Active, not deleted people (other than p_except_person) plus open invites that have not expired.
  select count(*)::integer, count(*) filter (where s.role = 'parent')::integer
    into v_total, v_parents
  from (
    select p.role from public.people p
    where p.household_id = p_household_id and p.status = 'active' and p.deleted_at is null
      and p.id is distinct from p_except_person
    union all
    select i.role from private.invites i
    where i.household_id = p_household_id and i.accepted_at is null
      and i.cancelled_at is null and i.expires_at > now()
  ) s;

  if v_plan = 'individual' then
    if v_total >= 1 then
      raise exception 'limit_reached'
        using errcode = 'P0001', detail = 'people', hint = 'This plan is for one person';
    end if;
    return;
  end if;

  if p_role = 'parent' and v_parents >= 2 then
    raise exception 'limit_reached'
      using errcode = 'P0001', detail = 'people', hint = 'A family can have 2 parents';
  end if;
  -- Children and other adults share the 5 places that aren't for parents (B-1 (a)).
  if p_role is distinct from 'parent' and v_total - v_parents >= 5 then
    if p_role = 'child' then
      raise exception 'limit_reached'
        using errcode = 'P0001', detail = 'people', hint = 'A family can have 5 children';
    end if;
    raise exception 'limit_reached'
      using errcode = 'P0001', detail = 'people', hint = 'All 7 places are used';
  end if;
  if v_total >= 7 then
    raise exception 'limit_reached'
      using errcode = 'P0001', detail = 'people', hint = 'All 7 places are used';
  end if;
end $$;
comment on function private.check_places(uuid, public.person_role, uuid) is
  'Raises limit_reached (detail people) when the person or invite of role p_role has no free place: Family 7 places, at most 2 parents and 5 others; Individual 1. Counts active people (other than p_except_person) and open invites. Callers hold the household row lock (DIP-STEW-161).';
revoke all on function private.check_places(uuid, public.person_role, uuid) from public, anon, authenticated;

comment on function private.places_used(uuid, uuid) is
  'Active, not deleted people (other than p_except_person) plus open invites that have not expired (DIP-S5.1 B-1, R-1). The limits themselves are in check_places (DIP-STEW-161).';

-- 2. The people trigger passes the role (restore included) -----------------------------------
create or replace function private.check_people_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.household_id is distinct from old.household_id then
    raise exception 'household_change_not_allowed' using errcode = 'P0001';
  end if;

  -- Checked when a person becomes active (added or restored) and when an active person's role
  -- changes, so a role change can't make a 3rd parent or a 6th non-parent.
  if new.status = 'active' and new.deleted_at is null
     and (tg_op = 'INSERT'
          or not (old.status = 'active' and old.deleted_at is null)
          or new.role is distinct from old.role) then
    perform 1 from public.households where id = new.household_id for update;
    perform private.check_places(new.household_id, new.role, new.id);
  end if;

  return new;
end $$;
drop trigger people_limit on public.people;
create trigger people_limit
  before insert or update of status, deleted_at, household_id, role on public.people
  for each row execute function private.check_people_limit();

comment on function private.check_people_limit() is
  'Raises limit_reached (detail people) when an added or restored person, or an active person whose role changes, has no free place (Family 7, at most 2 parents and 5 others; Individual 1), counting active people and open invites; household_change_not_allowed when a person would move (DIP-STEW-161).';

-- 3. The add checks pass the role ------------------------------------------------------------
create or replace function private.check_new_child(
  p_household_id uuid,
  p_display_name text,
  p_birth_year integer,
  p_birth_month integer,
  p_sign_in_type public.sign_in_type,
  p_username text
) returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_name text := btrim(coalesce(p_display_name, ''));
begin
  if p_birth_year is null or p_birth_month is null or p_sign_in_type is null then
    raise exception 'details_missing' using errcode = '22023';
  end if;
  if char_length(v_name) not between 1 and 60 then
    raise exception 'name_out_of_range' using errcode = '22023';
  end if;
  -- Email children come through an invite (DIP-S5.1 B-6).
  if p_sign_in_type not in ('username_pin', 'none') then
    raise exception 'sign_in_type_not_allowed' using errcode = '22023';
  end if;
  if p_sign_in_type = 'username_pin' then
    if p_username is null or p_username !~ '^[a-z0-9_]{3,20}$' then
      raise exception 'username_invalid' using errcode = '22023';
    end if;
  elsif p_username is not null then
    raise exception 'username_invalid' using errcode = '22023';
  end if;

  perform private.child_birth_month(p_household_id, p_birth_year, p_birth_month);

  if p_username is not null and exists (
    select 1 from public.people p
    where p.household_id = p_household_id and lower(p.username) = p_username
  ) then
    raise exception 'username_taken' using errcode = 'P0001';
  end if;

  perform private.check_places(p_household_id, 'child');
end $$;

create or replace function private.check_new_invite(
  p_household_id uuid,
  p_display_name text,
  p_role public.person_role,
  p_birth_year integer,
  p_birth_month integer,
  p_email text
) returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_name text := btrim(coalesce(p_display_name, ''));
begin
  if p_role is null or p_email is null then
    raise exception 'details_missing' using errcode = '22023';
  end if;
  if char_length(v_name) not between 1 and 60 then
    raise exception 'name_out_of_range' using errcode = '22023';
  end if;
  if char_length(p_email) > 254 or p_email <> lower(btrim(p_email))
     or p_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    raise exception 'email_invalid' using errcode = '22023';
  end if;
  if p_role = 'child' then
    if p_birth_year is null or p_birth_month is null then
      raise exception 'details_missing' using errcode = '22023';
    end if;
    perform private.child_birth_month(p_household_id, p_birth_year, p_birth_month);
  elsif p_birth_year is not null or p_birth_month is not null then
    raise exception 'birth_date_not_allowed' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.people p join auth.users u on u.id = p.auth_user_id
    where p.household_id = p_household_id and p.status = 'active' and p.deleted_at is null
      and lower(u.email) = p_email
  ) then
    raise exception 'already_member' using errcode = 'P0001';
  end if;

  perform private.check_places(p_household_id, p_role);
end $$;

create or replace function private.check_new_adult(
  p_household_id uuid,
  p_display_name text,
  p_role public.person_role,
  p_username text
) returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_name text := btrim(coalesce(p_display_name, ''));
begin
  if p_role is null or p_username is null then
    raise exception 'details_missing' using errcode = '22023';
  end if;
  if char_length(v_name) not between 1 and 60 then
    raise exception 'name_out_of_range' using errcode = '22023';
  end if;
  if p_role not in ('parent', 'other_adult') then
    raise exception 'role_not_allowed' using errcode = '22023';
  end if;
  if p_username !~ '^[a-z0-9_]{3,20}$' then
    raise exception 'username_invalid' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.people p
    where p.household_id = p_household_id and lower(p.username) = p_username
  ) then
    raise exception 'username_taken' using errcode = 'P0001';
  end if;
  perform private.check_places(p_household_id, p_role);
end $$;

create or replace function public.accept_invite(p_token_hash text, p_auth_user_id uuid) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_invite private.invites;
  v_person uuid;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invite_closed' using errcode = 'P0001';
  end if;
  select * into v_invite from private.invites i where i.token_hash = decode(p_token_hash, 'hex');
  if v_invite.id is null then
    raise exception 'invite_closed' using errcode = 'P0001';
  end if;

  -- Checked again under the household lock (R-1): another accept, invite or child may have
  -- taken the last place, or the invite may have been used, cancelled or renewed.
  perform 1 from public.households h where h.id = v_invite.household_id for update;
  select * into v_invite from private.invites i where i.id = v_invite.id for update;
  if v_invite.accepted_at is not null or v_invite.cancelled_at is not null
     or v_invite.expires_at <= now() or v_invite.token_hash <> decode(p_token_hash, 'hex') then
    raise exception 'invite_closed' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.people p
                 where p.id = v_invite.invited_by and p.household_id = v_invite.household_id
                   and p.role = 'parent' and p.status = 'active' and p.deleted_at is null) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  -- Bound to the invited email (B-2); one household per sign-in (R-3).
  if p_auth_user_id is null or not exists (
    select 1 from auth.users u where u.id = p_auth_user_id and lower(u.email) = v_invite.email
  ) then
    raise exception 'unknown_user' using errcode = '22023';
  end if;
  if exists (select 1 from public.people p where p.auth_user_id = p_auth_user_id) then
    raise exception 'already_in_household' using errcode = 'P0001';
  end if;

  update private.invites i set accepted_at = now() where i.id = v_invite.id;
  perform private.check_places(v_invite.household_id, v_invite.role);

  insert into public.people (household_id, auth_user_id, display_name, role, birth_month, sign_in_type)
    values (v_invite.household_id, p_auth_user_id, v_invite.display_name, v_invite.role,
            v_invite.birth_month, 'email')
    returning id into v_person;
  update private.invites i set accepted_person_id = v_person where i.id = v_invite.id;
  return v_person;
end $$;

-- 4. Budgets: 8 live budgets for Family (D-3) ------------------------------------------------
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
    if v_live >= 8 then
      raise exception 'limit_reached'
        using errcode = 'P0001', detail = 'budgets', hint = 'All 8 budgets are used';
    end if;
  end if;

  return new;
end $$;
comment on function private.check_budget_rules() is
  'Raises limit_reached (detail budgets) past 8 live budgets, or on the Individual plan for anything but one live personal budget; budget_change_not_allowed when household, kind or owner would change (DIP-STEW-161).';

-- 5. Descriptions --------------------------------------------------------------------------
comment on table public.people is
  'Members of a household. Family: at most 7 active (status active, not deleted), of whom at most 2 parents; Individual: 1 (limit_reached, DIP-STEW-161).';
comment on column public.households.plan is
  'family: up to 7 people (at most 2 parents and 5 others), 7 personal budgets and the household budget. individual: 1 person and 1 personal budget, no household budget. Set at sign-up; no client grant.';
