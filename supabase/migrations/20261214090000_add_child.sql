-- S5.2 Create a child (documentation/dips/DIP-S5.2.md). One-time DDL; no user input.
-- A parent adds a child through /api/people/add-child: prepare_add_child (parent's own token)
-- checks everything first, the route makes the hidden Auth user for username and PIN
-- children, then create_child (server only) adds the person under the household lock.

-- 1. Birth date rule (B-4): not after today, not more than 25 years ago, in the household's
--    time zone. Children only (adults have no birth date by the people CHECK).
create function private.check_child_birth_date() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_today date;
begin
  if new.role = 'child' and new.birth_date is not null then
    select (now() at time zone h.time_zone)::date into v_today
      from public.households h where h.id = new.household_id;
    if v_today is not null
       and (new.birth_date > v_today or new.birth_date < (v_today - interval '25 years')::date) then
      raise exception 'birth_date_out_of_range' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;
comment on function private.check_child_birth_date() is
  'Raises birth_date_out_of_range when a child''s birth date is after today or more than 25 years before today, in the household time zone (DIP-S5.2 B-4).';

create trigger people_child_birth_date
  before insert or update of birth_date, role on public.people
  for each row execute function private.check_child_birth_date();

-- 2. The checks shared by prepare and create (B-2, R-2) -----------------------------------
-- Raises the same codes as the triggers, so nothing is made when one of them would refuse.
create function private.check_new_child(
  p_household_id uuid,
  p_display_name text,
  p_birth_date date,
  p_sign_in_type public.sign_in_type,
  p_username text
) returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_name text := btrim(coalesce(p_display_name, ''));
  v_plan public.plan_kind;
  v_zone text;
  v_today date;
  v_active integer;
begin
  if p_birth_date is null or p_sign_in_type is null then
    raise exception 'details_missing' using errcode = '22023';
  end if;
  if char_length(v_name) not between 1 and 60 then
    raise exception 'name_out_of_range' using errcode = '22023';
  end if;
  -- Email children come with S5.1's invite (B-1).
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

  select h.plan, h.time_zone into v_plan, v_zone from public.households h where h.id = p_household_id;
  v_today := (now() at time zone v_zone)::date;
  if p_birth_date > v_today or p_birth_date < (v_today - interval '25 years')::date then
    raise exception 'birth_date_out_of_range' using errcode = '22023';
  end if;

  if p_username is not null and exists (
    select 1 from public.people p
    where p.household_id = p_household_id and lower(p.username) = p_username
  ) then
    raise exception 'username_taken' using errcode = 'P0001';
  end if;

  select count(*) into v_active
    from public.people p
    where p.household_id = p_household_id and p.status = 'active' and p.deleted_at is null;
  if v_plan = 'individual' and v_active >= 1 then
    raise exception 'limit_reached'
      using errcode = 'P0001', detail = 'people', hint = 'This plan is for one person';
  end if;
  if v_active >= 5 then
    raise exception 'limit_reached'
      using errcode = 'P0001', detail = 'people', hint = 'All 5 places are used';
  end if;
end $$;
comment on function private.check_new_child(uuid, text, date, public.sign_in_type, text) is
  'Raises details_missing, name_out_of_range, sign_in_type_not_allowed, username_invalid, birth_date_out_of_range, username_taken or limit_reached for a child that may not be added to this household (DIP-S5.2 B-2).';

-- 3. Prepare, with the parent's own token (B-2 step 3, R-1) --------------------------------
create function public.prepare_add_child(
  p_display_name text,
  p_birth_date date,
  p_sign_in_type public.sign_in_type,
  p_username text
) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_actor uuid;
  v_household uuid;
begin
  select me.person_id, me.household_id into v_actor, v_household
    from private.current_person() me
    where me.role = 'parent';
  if v_actor is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  perform private.check_new_child(v_household, p_display_name, p_birth_date, p_sign_in_type, p_username);
  return v_actor;
end $$;
comment on function public.prepare_add_child(text, date, public.sign_in_type, text) is
  'For a signed-in, active Parent: their person id when this child may be added to their household; raises not_allowed (42501) for anyone else, or the check_new_child codes (DIP-S5.2 B-2, R-1).';

-- 4. Create, server only (B-2 step 5, R-1, R-2) --------------------------------------------
create function public.create_child(
  p_actor uuid,
  p_display_name text,
  p_birth_date date,
  p_sign_in_type public.sign_in_type,
  p_username text,
  p_auth_user_id uuid
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_household uuid;
  v_person uuid;
begin
  -- The household comes only from the actor's own row (R-1).
  select p.household_id into v_household
    from public.people p
    where p.id = p_actor and p.role = 'parent' and p.status = 'active' and p.deleted_at is null;
  if v_household is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  -- Two parents adding at once are checked one after the other (R-2).
  perform 1 from public.households h where h.id = v_household for update;
  perform private.check_new_child(v_household, p_display_name, p_birth_date, p_sign_in_type, p_username);

  -- A username and PIN child needs a hidden Auth user that nobody uses yet; any other child none.
  if p_sign_in_type = 'username_pin' then
    if p_auth_user_id is null
       or not exists (select 1 from auth.users u
                      where u.id = p_auth_user_id
                        and lower(u.email) like '%@kids.ohh-steward.invalid')
       or exists (select 1 from public.people p where p.auth_user_id = p_auth_user_id) then
      raise exception 'unknown_user' using errcode = '22023';
    end if;
  elsif p_auth_user_id is not null then
    raise exception 'unknown_user' using errcode = '22023';
  end if;

  insert into public.people (household_id, auth_user_id, display_name, role, birth_date,
                             sign_in_type, username)
    values (v_household, p_auth_user_id, btrim(p_display_name), 'child', p_birth_date,
            p_sign_in_type, p_username)
    returning id into v_person;
  return v_person;
end $$;
comment on function public.create_child(uuid, text, date, public.sign_in_type, text, uuid) is
  'Server only (service_role). Adds an active child to the household of the active Parent p_actor (from prepare_add_child), re-running every check under the household row lock; a username and PIN child is linked to a fresh hidden Auth user. The personal budget comes from create_personal_budget (DIP-S5.2 B-2, R-1, R-2).';

-- 5. People list for the People screen (B-3, B-6) ------------------------------------------
-- Members see each active person's name and role; only parents also see how a child signs in
-- and their username (for Reset PIN and to tell a child their username again).
create function public.household_people()
returns table (id uuid, display_name text, role public.person_role, is_owner boolean,
               sign_in_type public.sign_in_type, username text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.display_name, p.role, h.owner_person_id = p.id,
         case when me.role = 'parent' then p.sign_in_type end,
         case when me.role = 'parent' then p.username end
  from private.current_person() me
  join public.households h on h.id = me.household_id
  join public.people p on p.household_id = me.household_id
  where p.status = 'active' and p.deleted_at is null
  order by p.created_at, p.id
$$;
comment on function public.household_people() is
  'The caller''s household''s active people: name, role and owner flag; sign-in type and username for parents only (DIP-S5.2 B-3, B-6).';

revoke all on function private.check_child_birth_date() from public, anon, authenticated;
revoke all on function private.check_new_child(uuid, text, date, public.sign_in_type, text)
  from public, anon, authenticated;
revoke all on function public.prepare_add_child(text, date, public.sign_in_type, text) from public, anon;
revoke all on function public.create_child(uuid, text, date, public.sign_in_type, text, uuid)
  from public, anon, authenticated;
revoke all on function public.household_people() from public, anon;
grant execute on function public.prepare_add_child(text, date, public.sign_in_type, text) to authenticated;
grant execute on function public.create_child(uuid, text, date, public.sign_in_type, text, uuid) to service_role;
grant execute on function public.household_people() to authenticated;
