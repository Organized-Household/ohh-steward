-- S3.7 owner-made logins for every member (OWNER_CHANGES OC-6; DIP-S3.7, approved Dec 14).
-- A parent makes an adult's login (username and a temporary password, held by Supabase Auth on a
-- hidden address). The adult must set their own password before any session can read or write:
-- while a temporary password stands, current_person() and current_person_id() find no one (D-2).
-- Setting or resetting a password ends every session the adult had, and access tokens issued
-- of those sessions are refused too (reviewer's build note 1).

-- 1. Who may sign in with what (D-1) -----------------------------------------------------------
alter table public.people
  add constraint people_username_sign_in check (
    (sign_in_type in ('username_pin', 'username_password')) = (username is not null)
    and (sign_in_type <> 'username_pin' or role = 'child')
    and (sign_in_type <> 'username_password' or role <> 'child')
  );
comment on constraint people_username_sign_in on public.people is
  'A username exactly for username sign-ins; username and PIN for children only, username and password for adults only (DIP-S3.7 D-1).';

-- 2. Temporary passwords and session cut-offs (D-1, D-2) ---------------------------------------
create table private.temporary_passwords (
  person_id uuid primary key references public.people (id) on delete cascade,
  set_by uuid references public.people (id) on delete set null,
  set_at timestamptz not null default now()
);
comment on table private.temporary_passwords is
  'An adult whose password was made by someone else and who must set their own before any session works (DIP-S3.7 D-2). Never holds a password.';
alter table private.temporary_passwords enable row level security;
revoke all on table private.temporary_passwords from public, anon, authenticated;

create table private.session_cutoffs (
  person_id uuid primary key references public.people (id) on delete cascade,
  not_before timestamptz not null
);
comment on table private.session_cutoffs is
  'Set when the person sets their own password or the owner resets it (not_before = that moment). From then on only access tokens of sessions that still exist count, so tokens of the sessions ended then are refused (DIP-S3.7, build note 1).';
alter table private.session_cutoffs enable row level security;
revoke all on table private.session_cutoffs from public, anon, authenticated;

-- True when the caller's session may act as this person: no temporary password stands, and,
-- once a password was set or reset, the access token belongs to a session that still exists.
-- Setting or resetting deletes every earlier session (end_sessions), so an access token issued
-- before that moment is refused at once, with no clock comparison.
create function private.session_allowed(p_person_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from private.temporary_passwords t where t.person_id = p_person_id)
     and (
       not exists (select 1 from private.session_cutoffs c where c.person_id = p_person_id)
       or exists (
         select 1 from auth.sessions s
         where s.user_id = auth.uid()
           and s.id::text = (
             select j.sid from (select auth.jwt() ->> 'session_id' as sid) j
             where j.sid ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           )
       )
     )
$$;
comment on function private.session_allowed(uuid) is
  'False while the person has a temporary password, or, after their password was set or reset, when the caller''s access token is not from a session that still exists (DIP-S3.7 D-2; build note 1).';
revoke all on function private.session_allowed(uuid) from public, anon, authenticated;

-- Every access rule goes through these two (build note 2), so both respect the rows above.
create or replace function private.current_person()
returns table (person_id uuid, household_id uuid, role public.person_role, is_owner boolean)
language sql stable security definer set search_path = '' as $$
  select p.id, p.household_id, p.role, h.owner_person_id = p.id
  from public.people p
  join public.households h on h.id = p.household_id
  where p.auth_user_id = auth.uid()
    and p.status = 'active'
    and p.deleted_at is null
    and private.session_allowed(p.id)
$$;
comment on function private.current_person() is 'The signed-in caller''s active, not deleted person: id, household, role and whether they are the account owner. No row when there is none, while a temporary password stands, or for an access token of a session ended by a password change (DIP-S3.7 D-2).';

create or replace function private.current_person_id(p_household_id uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select p.id
  from public.people p
  where p.auth_user_id = auth.uid()
    and p.household_id = p_household_id
    and p.status = 'active'
    and p.deleted_at is null
    and private.session_allowed(p.id)
$$;
comment on function private.current_person_id(uuid) is 'The signed-in caller''s active person in the household, or null; null too while a temporary password stands or for an access token of a session ended by a password change (DIP-S3.7 D-2).';

-- Ends every session and refresh token of one Auth user (build note 1).
create function private.end_sessions(p_auth_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_auth_user_id is null then
    return;
  end if;
  delete from auth.refresh_tokens r where r.user_id = p_auth_user_id::text;
  delete from auth.sessions s where s.user_id = p_auth_user_id;
end $$;
comment on function private.end_sessions(uuid) is 'Deletes the Auth user''s sessions and refresh tokens, so no old session can be refreshed (DIP-S3.7, build note 1).';
revoke all on function private.end_sessions(uuid) from public, anon, authenticated;

-- 3. Add an adult (D-3) -------------------------------------------------------------------------
create function private.check_new_adult(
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
  perform private.check_places(p_household_id);
end $$;
comment on function private.check_new_adult(uuid, text, public.person_role, text) is
  'Raises details_missing, name_out_of_range, role_not_allowed, username_invalid, username_taken or limit_reached for an adult login that may not be made in this household (DIP-S3.7 D-3).';
revoke all on function private.check_new_adult(uuid, text, public.person_role, text) from public, anon, authenticated;

create function public.prepare_add_adult(p_display_name text, p_role public.person_role, p_username text)
returns uuid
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
  perform private.check_new_adult(v_household, p_display_name, p_role, p_username);
  return v_actor;
end $$;
comment on function public.prepare_add_adult(text, public.person_role, text) is
  'For a signed-in, active Parent: their person id when this adult login may be made in their household; raises not_allowed (42501) for anyone else, or the check_new_adult codes (DIP-S3.7 B-2, D-3).';

create function public.create_adult(
  p_actor uuid,
  p_display_name text,
  p_role public.person_role,
  p_username text,
  p_auth_user_id uuid
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_household uuid;
  v_person uuid;
begin
  select p.household_id into v_household
    from public.people p
    where p.id = p_actor and p.role = 'parent' and p.status = 'active' and p.deleted_at is null;
  if v_household is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  perform 1 from public.households h where h.id = v_household for update;
  perform private.check_new_adult(v_household, p_display_name, p_role, p_username);

  if p_auth_user_id is null
     or not exists (select 1 from auth.users u
                    where u.id = p_auth_user_id
                      and lower(u.email) like '%@members.ohh-steward.invalid')
     or exists (select 1 from public.people p where p.auth_user_id = p_auth_user_id) then
    raise exception 'unknown_user' using errcode = '22023';
  end if;

  insert into public.people (household_id, auth_user_id, display_name, role, sign_in_type, username)
    values (v_household, p_auth_user_id, btrim(p_display_name), p_role, 'username_password', p_username)
    returning id into v_person;
  insert into private.temporary_passwords (person_id, set_by) values (v_person, p_actor);
  return v_person;
end $$;
comment on function public.create_adult(uuid, text, public.person_role, text, uuid) is
  'Server only (service_role). Adds an active Parent or Other adult with a username login to the household of the active Parent p_actor, re-running every check under the household row lock, linked to a fresh hidden Auth user, with a temporary password standing. The personal budget comes from create_personal_budget (DIP-S3.7 D-3).';

-- 4. Username sign-in for children and adults (D-3, D-4; build note 3) ------------------------
-- One counter per person (private.sign_in_attempts, S3.2) for both sign-in and first password:
-- every try is counted under the row lock before Supabase Auth is asked.
create function public.username_sign_in_begin(p_login_code text, p_username text)
returns table (person_id uuid, email text, sign_in_type public.sign_in_type,
               must_set_password boolean, allowed boolean, paused_until timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_person uuid;
  v_email text;
  v_type public.sign_in_type;
  v_row private.sign_in_attempts;
begin
  if p_login_code is null or p_login_code !~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$'
     or p_username is null or p_username !~ '^[a-z0-9_]{3,20}$' then
    return;
  end if;

  select p.id, u.email, p.sign_in_type into v_person, v_email, v_type
    from public.households h
    join public.people p on p.household_id = h.id
    join auth.users u on u.id = p.auth_user_id
    where h.login_code = p_login_code
      and lower(p.username) = p_username
      and p.sign_in_type in ('username_pin', 'username_password')
      and p.status = 'active'
      and p.deleted_at is null;
  if v_person is null then
    return;
  end if;

  insert into private.sign_in_attempts (person_id) values (v_person) on conflict do nothing;
  select * into v_row from private.sign_in_attempts a where a.person_id = v_person for update;

  if v_row.paused_until > now() then
    return query select v_person, null::text, v_type, null::boolean, false, v_row.paused_until;
    return;
  end if;

  if v_row.paused_until is not null or v_row.window_started_at <= now() - interval '15 minutes' then
    v_row.failed_count := 0;
    v_row.window_started_at := now();
  end if;
  v_row.failed_count := v_row.failed_count + 1;
  v_row.paused_until := case when v_row.failed_count >= 5 then now() + interval '15 minutes' end;

  update private.sign_in_attempts a
    set failed_count = v_row.failed_count,
        window_started_at = v_row.window_started_at,
        paused_until = v_row.paused_until
    where a.person_id = v_person;

  return query select v_person, v_email, v_type,
    exists (select 1 from private.temporary_passwords t where t.person_id = v_person),
    true, v_row.paused_until;
end $$;
comment on function public.username_sign_in_begin(text, text) is
  'Server only (service_role). Finds the active child (username and PIN) or adult (username and password) with this username in the household with this login code, counts the try under a row lock before Auth is asked, and pauses after the fifth try in 15 minutes. Says whether a temporary password stands. No row for anyone else; no address while paused (DIP-S3.7 D-3, D-4).';

create function public.username_sign_in_succeeded(p_person_id uuid) returns void
language sql security definer set search_path = '' as $$
  delete from private.sign_in_attempts where person_id = p_person_id;
$$;
comment on function public.username_sign_in_succeeded(uuid) is 'Server only (service_role). Clears the person''s tries after a right password or PIN.';

create function public.finish_temporary_password(p_person_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_household uuid;
  v_auth uuid;
begin
  select p.household_id, p.auth_user_id into v_household, v_auth
    from public.people p
    join private.temporary_passwords t on t.person_id = p.id
    where p.id = p_person_id
    for update of t;
  if v_household is null then
    raise exception 'not_needed' using errcode = 'P0001';
  end if;
  delete from private.temporary_passwords where person_id = p_person_id;
  delete from private.sign_in_attempts where person_id = p_person_id;
  insert into private.session_cutoffs (person_id, not_before) values (p_person_id, now())
    on conflict (person_id) do update set not_before = excluded.not_before;
  perform private.end_sessions(v_auth);
  perform private.write_audit_event(v_household, null, p_person_id, 'password_set', 'people', p_person_id,
    null, jsonb_build_object('password', 'set'));
end $$;
comment on function public.finish_temporary_password(uuid) is
  'Server only (service_role). After the adult set their own password: removes the temporary password and tries, ends every earlier session so their access tokens are refused, and writes the password_set history row (never the password). Raises not_needed when no temporary password stands (DIP-S3.7 D-3).';

-- 5. The owner resets an adult's password (B-2, D-3) --------------------------------------------
create function public.prepare_password_reset(p_person_id uuid)
returns table (actor_person_id uuid, member_auth_user_id uuid)
language plpgsql stable security definer set search_path = '' as $$
begin
  return query
    select me.person_id, p.auth_user_id
    from private.current_person() me
    join public.people p on p.id = p_person_id and p.household_id = me.household_id
    where me.is_owner
      and p.id <> me.person_id
      and p.role in ('parent', 'other_adult')
      and p.sign_in_type = 'username_password'
      and p.status = 'active'
      and p.deleted_at is null
      and p.auth_user_id is not null;
  if not found then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
end $$;
comment on function public.prepare_password_reset(uuid) is
  'For the signed-in account owner: their person id and the adult''s Auth user id when the owner may reset that adult''s password (same household, another adult with a username login). Raises not_allowed (42501) otherwise (DIP-S3.7 B-2, D-3).';

create function public.record_password_reset(p_actor uuid, p_person_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_household uuid;
  v_auth uuid;
begin
  select household_id, auth_user_id into v_household, v_auth from public.people where id = p_person_id;
  if v_household is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  insert into private.temporary_passwords (person_id, set_by, set_at) values (p_person_id, p_actor, now())
    on conflict (person_id) do update set set_by = excluded.set_by, set_at = excluded.set_at;
  delete from private.sign_in_attempts where person_id = p_person_id;
  insert into private.session_cutoffs (person_id, not_before) values (p_person_id, now())
    on conflict (person_id) do update set not_before = excluded.not_before;
  perform private.end_sessions(v_auth);
  perform private.write_audit_event(v_household, null, p_actor, 'password_reset', 'people', p_person_id,
    null, jsonb_build_object('password', 'reset'));
end $$;
comment on function public.record_password_reset(uuid, uuid) is
  'Server only (service_role). After the owner reset an adult''s password: a temporary password stands again, tries are cleared, every session ends so its access tokens are refused, and the password_reset history row is written (never the password) (DIP-S3.7 D-3; build note 1).';

-- 6. Grants -------------------------------------------------------------------------------------
-- The login to show once after add or reset (B-3): the household code and the username. Read with
-- the server key only, after create_adult or record_password_reset; nothing secret is returned.
create function public.member_login(p_person_id uuid)
returns table (household_code text, username text)
language sql stable security definer set search_path = '' as $$
  select h.login_code, p.username
  from public.people p
  join public.households h on h.id = p.household_id
  where p.id = p_person_id and p.username is not null
$$;
comment on function public.member_login(uuid) is
  'S3.7 (DIP-S3.7 B-3): a person''s household code and username, for the login shown once after Add an adult or Reset password. Server key only.';

revoke all on function public.prepare_add_adult(text, public.person_role, text) from public, anon, authenticated, service_role;
revoke all on function public.create_adult(uuid, text, public.person_role, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.username_sign_in_begin(text, text) from public, anon, authenticated, service_role;
revoke all on function public.username_sign_in_succeeded(uuid) from public, anon, authenticated, service_role;
revoke all on function public.finish_temporary_password(uuid) from public, anon, authenticated, service_role;
revoke all on function public.prepare_password_reset(uuid) from public, anon, authenticated, service_role;
revoke all on function public.record_password_reset(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.member_login(uuid) from public, anon, authenticated, service_role;

grant execute on function public.prepare_add_adult(text, public.person_role, text) to authenticated;
grant execute on function public.prepare_password_reset(uuid) to authenticated;
grant execute on function public.create_adult(uuid, text, public.person_role, text, uuid) to service_role;
grant execute on function public.username_sign_in_begin(text, text) to service_role;
grant execute on function public.username_sign_in_succeeded(uuid) to service_role;
grant execute on function public.finish_temporary_password(uuid) to service_role;
grant execute on function public.record_password_reset(uuid, uuid) to service_role;
grant execute on function public.member_login(uuid) to service_role;
