-- S5.7 Children's birth month and year only (documentation/dips/DIP-S5.7.md, OC-10).
-- One-time DDL; no user input. No full birth date is kept anywhere after this runs:
--   people.birth_date and private.invites.birth_date become birth_month, always the 1st of the
--   month (B-1 (a)); existing rows keep their year and month and lose the day (B-3 (a)).
-- Every 18+ rule reads private.adult_from(birth_month): the 1st of the month after the 18th
-- birthday month, in the household's time zone (B-2 (a)), so no child is treated as an adult.
-- Add a child and child invites take the year and month as two numbers (B-4 (a)).
-- Column grants on people are unchanged: birth_month, like birth_date before it, is granted to
-- no client (20261212070500_access_rules.sql lists the readable columns).

-- 1. Columns (B-1, B-3) ---------------------------------------------------------------------
drop trigger people_child_birth_date on public.people;
drop function private.check_child_birth_date();

-- A type change with USING rewrites the values in place without firing row triggers.
alter table public.people
  alter column birth_date type date using date_trunc('month', birth_date)::date;
alter table public.people rename column birth_date to birth_month;
alter table public.people
  rename constraint people_birth_date_only_for_children to people_birth_month_only_for_children;
alter table public.people
  add constraint people_birth_month_first_day check (extract(day from birth_month) = 1);
comment on column public.people.birth_month is
  'Children only: the 1st of their birth month (year and month only; no day is kept, OC-10). Not readable by any client.';

alter table private.invites
  alter column birth_date type date using date_trunc('month', birth_date)::date;
alter table private.invites rename column birth_date to birth_month;
alter table private.invites
  rename constraint invites_birth_date_only_for_children to invites_birth_month_only_for_children;
alter table private.invites
  add constraint invites_birth_month_first_day check (extract(day from birth_month) = 1);
comment on column private.invites.birth_month is
  'Child invites only: the 1st of the child''s birth month (year and month only, OC-10).';

-- 2. The 18+ switch (B-2) -------------------------------------------------------------------
create function private.adult_from(p_birth_month date) returns date
language sql immutable set search_path = '' as $$
  select (p_birth_month + interval '18 years 1 month')::date
$$;
comment on function private.adult_from(date) is
  'The first day a child counts as 18: the 1st of the month after their 18th birthday month (DIP-S5.7 B-2 (a)). Null for a null month.';

create function private.minor_on(p_birth_month date, p_day date) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_day < private.adult_from(p_birth_month), false)
$$;
comment on function private.minor_on(date, date) is
  'True when a child with this birth month is under 18 on this day: the day is before private.adult_from(birth_month). False for a null month or day.';

create or replace function private.is_minor(p_person_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select p.role = 'child'
       and private.minor_on(p.birth_month, (now() at time zone h.time_zone)::date)
    from public.people p
    join public.households h on h.id = p.household_id
    where p.id = p_person_id
  ), false)
$$;
comment on function private.is_minor(uuid) is 'True when the person is a child and today, in the household time zone, is before private.adult_from(birth_month): the 1st of the month after their 18th birthday month (DIP-S5.7 B-2). False for anyone else or an unknown id.';

create or replace function private.create_due_allowance_entries(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_created integer;
begin
  with due as (
    select s.id as schedule_id, s.household_id, s.budget_id, s.amount, d.due_date
    from public.allowance_schedules s
    join public.households h on h.id = s.household_id
    join public.budgets b on b.id = s.budget_id
    join public.people c on c.id = s.child_person_id
    cross join lateral (
      select (p_now at time zone h.time_zone)::date as today,
             greatest(s.start_date, s.entries_from) as first_day
    ) w
    cross join lateral (
      select g::date as due_date
      from generate_series(w.first_day, w.today, interval '1 day') g
      where w.first_day <= w.today
    ) d
    where s.active
      and b.archived_at is null and b.deleted_at is null
      and c.status = 'active' and c.deleted_at is null
      and (c.first_signed_in_at is null
           or c.birth_month is null
           or d.due_date < private.adult_from(c.birth_month))
      and case s.frequency
            when 'weekly' then extract(isodow from d.due_date) = s.day
            when 'every_two_weeks' then extract(isodow from d.due_date) = s.day
              and d.due_date >= s.start_date
              and (d.due_date - s.start_date - ((s.day - extract(isodow from s.start_date)::int + 7) % 7)) % 14 = 0
            else extract(day from d.due_date) = least(s.day,
                   extract(day from (date_trunc('month', d.due_date::timestamp) + interval '1 month - 1 day'))::int)
          end
  )
  insert into public.allowance_entries (household_id, budget_id, schedule_id, due_date, amount)
  select household_id, budget_id, schedule_id, due_date, amount from due
  on conflict (schedule_id, due_date) do nothing;

  get diagnostics v_created = row_count;
  return v_created;
end $$;
comment on function private.create_due_allowance_entries(timestamptz) is 'Creates the missing expected allowance entries, every due date up to today in each household''s time zone, from the later of the start date and entries_from (DIP-S7.2 B-2), each with the schedule''s amount that day (B-1); skips inactive schedules, archived or deleted budgets and children who are not active; for a child who has signed in, stops at private.adult_from(birth_month) (DIP-S5.7 B-2). Idempotent by (schedule, due date). Returns how many it created. Run hourly by pg_cron (DIP-S7.6).';

-- 3. The month rule: not after this month, not more than 25 years before it ------------------
-- Months are compared in the household's time zone, as the date was before (DIP-S5.2 B-4).
create function private.birth_month_out_of_range(p_household_id uuid, p_birth_month date)
returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select p_birth_month > w.this_month
        or p_birth_month < (w.this_month - interval '25 years')::date
    from public.households h
    cross join lateral (
      select date_trunc('month', (now() at time zone h.time_zone)::date)::date as this_month
    ) w
    where h.id = p_household_id
  ), false)
$$;
comment on function private.birth_month_out_of_range(uuid, date) is
  'True when a birth month is after the household''s current month or more than 25 years before it (DIP-S5.7 D-1). False for an unknown household.';

-- The year and month a parent sent, as the 1st of that month; null when either is missing.
-- Raises birth_date_out_of_range for a month outside 1 to 12, a year that isn't four digits, or
-- a month outside the rule above (the code the phone already maps).
create function private.child_birth_month(p_household_id uuid, p_year integer, p_month integer)
returns date
language plpgsql stable security definer set search_path = '' as $$
declare
  v_month date;
begin
  if p_year is null or p_month is null then
    return null;
  end if;
  if p_month not between 1 and 12 or p_year not between 1000 and 9999 then
    raise exception 'birth_date_out_of_range' using errcode = '22023';
  end if;
  v_month := make_date(p_year, p_month, 1);
  if private.birth_month_out_of_range(p_household_id, v_month) then
    raise exception 'birth_date_out_of_range' using errcode = '22023';
  end if;
  return v_month;
end $$;
comment on function private.child_birth_month(uuid, integer, integer) is
  'The 1st of the given birth month for a child in this household, or null when year or month is missing; raises birth_date_out_of_range when it is not a real month or breaks the month rule (DIP-S5.7 D-1).';

create function private.check_child_birth_month() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.role = 'child' and new.birth_month is not null
     and private.birth_month_out_of_range(new.household_id, new.birth_month) then
    raise exception 'birth_date_out_of_range' using errcode = '22023';
  end if;
  return new;
end $$;
comment on function private.check_child_birth_month() is
  'Raises birth_date_out_of_range when a child''s birth month is after the current month or more than 25 years before it, in the household time zone (DIP-S5.2 B-4, DIP-S5.7 D-1).';

create trigger people_child_birth_month
  before insert or update of birth_month, role on public.people
  for each row execute function private.check_child_birth_month();

-- 4. Add a child: the year and month replace the date (B-4) ----------------------------------
drop function public.create_child(uuid, text, date, public.sign_in_type, text, uuid);
drop function public.prepare_add_child(text, date, public.sign_in_type, text);
drop function private.check_new_child(uuid, text, date, public.sign_in_type, text);

create function private.check_new_child(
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

  perform private.check_places(p_household_id);
end $$;
comment on function private.check_new_child(uuid, text, integer, integer, public.sign_in_type, text) is
  'Raises details_missing, name_out_of_range, sign_in_type_not_allowed, username_invalid, birth_date_out_of_range, username_taken or limit_reached for a child that may not be added to this household (DIP-S5.2 B-2, DIP-S5.1, DIP-S5.7: birth year and month only).';

create function public.prepare_add_child(
  p_display_name text,
  p_birth_year integer,
  p_birth_month integer,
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
  perform private.check_new_child(v_household, p_display_name, p_birth_year, p_birth_month,
                                  p_sign_in_type, p_username);
  return v_actor;
end $$;
comment on function public.prepare_add_child(text, integer, integer, public.sign_in_type, text) is
  'For a signed-in, active Parent: their person id when this child may be added to their household; raises not_allowed (42501) for anyone else, or the check_new_child codes (DIP-S5.2 B-2, R-1; DIP-S5.7 birth year and month).';

create function public.create_child(
  p_actor uuid,
  p_display_name text,
  p_birth_year integer,
  p_birth_month integer,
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
  perform private.check_new_child(v_household, p_display_name, p_birth_year, p_birth_month,
                                  p_sign_in_type, p_username);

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

  insert into public.people (household_id, auth_user_id, display_name, role, birth_month,
                             sign_in_type, username)
    values (v_household, p_auth_user_id, btrim(p_display_name), 'child',
            private.child_birth_month(v_household, p_birth_year, p_birth_month),
            p_sign_in_type, p_username)
    returning id into v_person;
  return v_person;
end $$;
comment on function public.create_child(uuid, text, integer, integer, public.sign_in_type, text, uuid) is
  'Server only (service_role). Adds an active child to the household of the active Parent p_actor (from prepare_add_child), re-running every check under the household row lock; a username and PIN child is linked to a fresh hidden Auth user. Stores the birth year and month only. The personal budget comes from create_personal_budget (DIP-S5.2 B-2, R-1, R-2; DIP-S5.7).';

-- 5. Child invites: the year and month replace the date (B-4) --------------------------------
drop function public.create_invite(text, public.person_role, date, text);
drop function private.check_new_invite(uuid, text, public.person_role, date, text);

create function private.check_new_invite(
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

  perform private.check_places(p_household_id);
end $$;
comment on function private.check_new_invite(uuid, text, public.person_role, integer, integer, text) is
  'Raises details_missing, name_out_of_range, email_invalid, birth_date_out_of_range, birth_date_not_allowed, already_member or limit_reached for an invite that may not be made (DIP-S5.1 R-4; DIP-S5.7 birth year and month).';

create function public.create_invite(
  p_display_name text,
  p_role public.person_role,
  p_birth_year integer,
  p_birth_month integer,
  p_email text
) returns table (invite_id uuid, token text, expires_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid;
  v_household uuid;
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_token text;
  v_hash bytea;
  v_id uuid;
  v_expires timestamptz := now() + interval '7 days';
begin
  select me.person_id, me.household_id into v_actor, v_household
    from private.current_person() me where me.role = 'parent';
  if v_actor is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  perform 1 from public.households h where h.id = v_household for update;
  -- A new invite to the same address replaces the old one, whose link stops working (R-2).
  update private.invites i set cancelled_at = now()
    where i.household_id = v_household and i.email = v_email
      and i.accepted_at is null and i.cancelled_at is null;
  perform private.check_new_invite(v_household, p_display_name, p_role, p_birth_year,
                                   p_birth_month, v_email);

  select t.token, t.token_hash into v_token, v_hash from private.new_invite_token() t;
  insert into private.invites (household_id, invited_by, display_name, role, birth_month, email,
                              token_hash, expires_at)
    values (v_household, v_actor, btrim(p_display_name), p_role,
            private.child_birth_month(v_household, p_birth_year, p_birth_month), v_email,
            v_hash, v_expires)
    returning id into v_id;
  return query select v_id, v_token, v_expires;
end $$;
comment on function public.create_invite(text, public.person_role, integer, integer, text) is
  'For an active Parent: makes an invite in their household and returns its link token once, with when it ends (7 days). A child invite carries the birth year and month only. Raises not_allowed (42501) for anyone else, or the check_new_invite codes. Replaces an open invite to the same email (DIP-S5.1 B-2, R-2, R-4; DIP-S5.7).';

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
  perform private.check_places(v_invite.household_id);

  insert into public.people (household_id, auth_user_id, display_name, role, birth_month, sign_in_type)
    values (v_invite.household_id, p_auth_user_id, v_invite.display_name, v_invite.role,
            v_invite.birth_month, 'email')
    returning id into v_person;
  update private.invites i set accepted_person_id = v_person where i.id = v_invite.id;
  return v_person;
end $$;

-- 6. Grants: the same as before, on the new forms (approval note 2) ---------------------------
revoke all on function private.adult_from(date) from public, anon, authenticated;
revoke all on function private.minor_on(date, date) from public, anon, authenticated;
revoke all on function private.birth_month_out_of_range(uuid, date) from public, anon, authenticated;
revoke all on function private.child_birth_month(uuid, integer, integer) from public, anon, authenticated;
revoke all on function private.check_child_birth_month() from public, anon, authenticated;
revoke all on function private.check_new_child(uuid, text, integer, integer, public.sign_in_type, text)
  from public, anon, authenticated;
revoke all on function public.prepare_add_child(text, integer, integer, public.sign_in_type, text) from public, anon;
revoke all on function public.create_child(uuid, text, integer, integer, public.sign_in_type, text, uuid)
  from public, anon, authenticated;
revoke all on function private.check_new_invite(uuid, text, public.person_role, integer, integer, text)
  from public, anon, authenticated;
revoke all on function public.create_invite(text, public.person_role, integer, integer, text) from public, anon;
grant execute on function public.prepare_add_child(text, integer, integer, public.sign_in_type, text) to authenticated;
grant execute on function public.create_child(uuid, text, integer, integer, public.sign_in_type, text, uuid) to service_role;
grant execute on function public.create_invite(text, public.person_role, integer, integer, text) to authenticated;
