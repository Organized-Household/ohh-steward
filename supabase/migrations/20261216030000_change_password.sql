-- STEW-164 Change password (documentation/dips/DIP-STEW-164.md, approved Dec 16: B-1 (a), B-2 keep).
-- One-time DDL; no user input. Two server-only functions for POST /api/auth/change-password:
--   * password_change_begin counts the try before Auth is asked, with the same 5-in-15-minutes rule
--     and row lock as username sign-in (private.sign_in_attempts), and refuses while a temporary
--     password stands (B-2).
--   * password_change_finish clears the tries, ends every other session of the person (this phone
--     keeps its own), and writes one password_set history row that never holds the password or PIN.

-- 1. Begin (D-2) --------------------------------------------------------------------------------
create function public.password_change_begin(p_auth_user_id uuid)
returns table (person_id uuid, email text, sign_in_type public.sign_in_type,
               allowed boolean, paused_until timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_person uuid;
  v_email text;
  v_type public.sign_in_type;
  v_row private.sign_in_attempts;
begin
  if p_auth_user_id is null then
    return;
  end if;

  select p.id, u.email, p.sign_in_type into v_person, v_email, v_type
    from public.people p
    join auth.users u on u.id = p.auth_user_id
    where p.auth_user_id = p_auth_user_id
      and p.sign_in_type in ('email', 'username_pin', 'username_password')
      and p.status = 'active'
      and p.deleted_at is null
      and not exists (select 1 from private.temporary_passwords t where t.person_id = p.id);
  if v_person is null or v_email is null then
    return;
  end if;

  insert into private.sign_in_attempts (person_id) values (v_person) on conflict do nothing;
  select * into v_row from private.sign_in_attempts a where a.person_id = v_person for update;

  if v_row.paused_until > now() then
    return query select v_person, null::text, v_type, false, v_row.paused_until;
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

  return query select v_person, v_email, v_type, true, v_row.paused_until;
end $$;
comment on function public.password_change_begin(uuid) is
  'Server only (service_role). For Change password: finds the signed-in Auth user''s active, not deleted person (email, username and password, or PIN), counts the try under a row lock before Auth checks the current password or PIN, and pauses after the fifth try in 15 minutes. No row while a temporary password stands or for anyone else; no address while paused (DIP-STEW-164 D-2, B-2).';

-- 2. Finish (D-2, D-5) ----------------------------------------------------------------------------
create function public.password_change_finish(p_person_id uuid, p_keep_session uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_household uuid;
  v_auth uuid;
  v_type public.sign_in_type;
begin
  select p.household_id, p.auth_user_id, p.sign_in_type into v_household, v_auth, v_type
    from public.people p
    where p.id = p_person_id
      and p.status = 'active'
      and p.deleted_at is null
      and p.auth_user_id is not null;
  if v_household is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  delete from private.sign_in_attempts where person_id = p_person_id;
  insert into private.session_cutoffs (person_id, not_before) values (p_person_id, now())
    on conflict (person_id) do update set not_before = excluded.not_before;
  -- Every other session and refresh token ends; only the session that changed it stays.
  delete from auth.refresh_tokens r
    where r.user_id = v_auth::text
      and r.session_id is distinct from p_keep_session;
  delete from auth.sessions s
    where s.user_id = v_auth
      and s.id is distinct from p_keep_session;
  perform private.write_audit_event(v_household, null, p_person_id, 'password_set', 'people', p_person_id,
    null, jsonb_build_object(case when v_type = 'username_pin' then 'pin' else 'password' end, 'changed'));
end $$;
comment on function public.password_change_finish(uuid, uuid) is
  'Server only (service_role). After the person changed their own password or PIN: clears their tries, ends every session and refresh token except p_keep_session (the phone that changed it), so other access tokens are refused at once, and writes one password_set history row with {"password":"changed"} or {"pin":"changed"}, never the secret (DIP-STEW-164 D-2, D-5, D-8).';

-- 3. Grants ---------------------------------------------------------------------------------------
revoke all on function public.password_change_begin(uuid) from public, anon, authenticated;
revoke all on function public.password_change_finish(uuid, uuid) from public, anon, authenticated;
grant execute on function public.password_change_begin(uuid) to service_role;
grant execute on function public.password_change_finish(uuid, uuid) to service_role;
