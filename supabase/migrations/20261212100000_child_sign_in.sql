-- S3.2 Username and PIN sign-in for children (documentation/dips/DIP-S3.2.md). One-time DDL;
-- no user input. pin_reset is used only inside PL/pgSQL bodies, which Postgres checks when they
-- run, so adding the enum value in this migration is safe.

alter type public.audit_kind add value 'pin_reset';

create table private.sign_in_attempts (
  person_id uuid primary key references public.people (id) on delete cascade,
  failed_count integer not null default 0 constraint sign_in_attempts_count check (failed_count between 0 and 5),
  window_started_at timestamptz not null default now(),
  paused_until timestamptz
);
comment on table private.sign_in_attempts is 'Child PIN tries in the current 15-minute window (ATD §3.5). Written only by kid_sign_in_begin, kid_sign_in_succeeded and record_pin_reset.';
alter table private.sign_in_attempts enable row level security;
revoke all on table private.sign_in_attempts from public, anon, authenticated;

create function public.kid_sign_in_begin(p_login_code text, p_username text)
returns table (person_id uuid, email text, allowed boolean, paused_until timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_person uuid;
  v_email text;
  v_row private.sign_in_attempts;
begin
  if p_login_code is null or p_login_code !~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$'
     or p_username is null or p_username !~ '^[a-z0-9_]{3,20}$' then
    return;
  end if;

  select p.id, u.email into v_person, v_email
    from public.households h
    join public.people p on p.household_id = h.id
    join auth.users u on u.id = p.auth_user_id
    where h.login_code = p_login_code
      and lower(p.username) = p_username
      and p.role = 'child'
      and p.sign_in_type = 'username_pin'
      and p.status = 'active'
      and p.deleted_at is null;
  if v_person is null then
    return;
  end if;

  insert into private.sign_in_attempts (person_id) values (v_person) on conflict do nothing;
  select * into v_row from private.sign_in_attempts a where a.person_id = v_person for update;

  if v_row.paused_until > now() then
    return query select v_person, v_email, true, v_row.paused_until; -- NEGATIVE RUN (d)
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

  return query select v_person, v_email, true, v_row.paused_until;
end $$;

create function public.kid_sign_in_succeeded(p_person_id uuid) returns void
language sql security definer set search_path = '' as $$
  delete from private.sign_in_attempts where person_id = p_person_id;
$$;

create function public.prepare_pin_reset(p_person_id uuid)
returns table (actor_person_id uuid, child_auth_user_id uuid)
language plpgsql stable security definer set search_path = '' as $$
begin
  return query
    select me.person_id, p.auth_user_id
    from private.current_person() me
    join public.people p on p.id = p_person_id and p.household_id = me.household_id
    where me.role = 'parent'
      and p.role = 'child'
      and p.sign_in_type = 'username_pin'
      and p.status = 'active'
      and p.deleted_at is null
      and p.auth_user_id is not null; -- NEGATIVE RUN (e)
  if not found then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
end $$;

create function public.record_pin_reset(p_actor uuid, p_person_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_household uuid;
begin
  select household_id into v_household from public.people where id = p_person_id;
  if v_household is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  perform private.write_audit_event(v_household, null, p_actor, 'pin_reset', 'people', p_person_id,
    null, jsonb_build_object('pin', 'reset'));
  delete from private.sign_in_attempts where person_id = p_person_id;
end $$;

revoke all on function public.kid_sign_in_begin(text, text) from public, anon, authenticated;
revoke all on function public.kid_sign_in_succeeded(uuid) from public, anon, authenticated;
revoke all on function public.record_pin_reset(uuid, uuid) from public, anon, authenticated;
revoke all on function public.prepare_pin_reset(uuid) from public, anon;
grant execute on function public.kid_sign_in_begin(text, text) to service_role;
grant execute on function public.kid_sign_in_begin(text, text) to authenticated; -- NEGATIVE RUN (a)
grant execute on function public.kid_sign_in_succeeded(uuid) to service_role;
grant execute on function public.record_pin_reset(uuid, uuid) to service_role;
grant execute on function public.prepare_pin_reset(uuid) to authenticated;

comment on function public.kid_sign_in_begin(text, text) is 'Server only (service_role). Finds the active child with this username and username/PIN sign-in in the household with this login code, counts the try under a row lock before Auth is asked, and pauses after the fifth try in 15 minutes. No row for anyone else; no address while paused (DIP-S3.2 D-4).';
comment on function public.kid_sign_in_succeeded(uuid) is 'Server only (service_role). Clears the child''s tries after a good sign-in.';
comment on function public.prepare_pin_reset(uuid) is 'For a signed-in parent: the caller''s person id and the child''s Auth user id when the parent may reset that child''s PIN (same household, child with username/PIN sign-in, S2.4 rule). Raises not_allowed (42501) otherwise (DIP-S3.2 D-5).';
comment on function public.record_pin_reset(uuid, uuid) is 'Server only (service_role). Writes the pin_reset history row (after {"pin":"reset"}, never the PIN) and ends any pause (DIP-S3.2 D-5, D-7).';
