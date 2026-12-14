-- S3.6 Optional two-step sign-in with an authenticator app (documentation/dips/DIP-S3.6.md,
-- B-1 (a), B-2 (a), B-3 (a), B-4 (a)). One-time DDL; no user input.
--   * D-1: a person with a verified authenticator (auth.mfa_factors) gets no person from
--     private.current_person() / current_person_id() until their session has passed the code
--     (JWT aal = aal2). Everyone else, and half-set-up (unverified) authenticators, change nothing.
--   * D-2: a parent removes another person's authenticators through the server route; the
--     database decides who may (prepare) and then ends that person's sessions, writes history
--     naming the parent, and leaves the person a notice naming the parent (record).
--   * Nothing here stores, returns or logs an authenticator's secret or link (build note 3).

-- 1. The rule (D-1) -------------------------------------------------------------------------------
create function private.two_step_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      or not exists (
        select 1 from auth.mfa_factors f
        where f.user_id = auth.uid()
          and f.status = 'verified'
      )
$$;
comment on function private.two_step_ok() is
  'True when the caller''s session has passed two-step sign-in (aal2), or the caller has no verified authenticator. Only ever looks at the caller''s own sign-in (auth.uid()) (DIP-S3.6 D-1).';
revoke all on function private.two_step_ok() from public, anon, authenticated;

create or replace function private.session_allowed(p_person_id uuid) returns boolean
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
     and private.two_step_ok()
$$;
comment on function private.session_allowed(uuid) is
  'False while the person has a temporary password; after their password was set or reset, or their two-step sign-in was removed, when the caller''s access token is not from a session that still exists; and when the caller has a verified authenticator but their session has not passed the code (DIP-S3.7 D-2; DIP-S3.6 D-1).';
revoke all on function private.session_allowed(uuid) from public, anon, authenticated;

-- The same check for the caller, for the web accept route and the phone (D-1, D-6).
create function public.my_two_step_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.two_step_ok()
$$;
comment on function public.my_two_step_ok() is
  'False when the signed-in caller has a verified authenticator and this session has not passed the code yet. Says nothing about anyone else (DIP-S3.6 D-1, D-6).';
revoke all on function public.my_two_step_ok() from public, anon, authenticated;
grant execute on function public.my_two_step_ok() to authenticated;

-- 2. Who has it on, for parents (D-2) --------------------------------------------------------------
create function public.people_with_two_step()
returns table (person_id uuid)
language sql stable security definer set search_path = '' as $$
  select p.id
  from private.current_person() me
  join public.people p on p.household_id = me.household_id
  where me.role = 'parent'
    and p.id <> me.person_id
    and p.status = 'active'
    and p.deleted_at is null
    and p.auth_user_id is not null
    and exists (
      select 1 from auth.mfa_factors f
      where f.user_id = p.auth_user_id
        and f.status = 'verified'
    )
$$;
comment on function public.people_with_two_step() is
  'For a signed-in parent: the ids of the other active people in their household who have two-step sign-in on (the caller is left out: they turn their own off in Settings). Empty for anyone else. Only ids, never authenticator details (DIP-S3.6 D-2, D-5).';
revoke all on function public.people_with_two_step() from public, anon, authenticated;
grant execute on function public.people_with_two_step() to authenticated;

-- 3. A parent removes another person's two-step sign-in (D-2, B-2 (a)) ----------------------------
create function public.prepare_two_step_removal(p_person_id uuid)
returns table (actor_person_id uuid, member_auth_user_id uuid)
language plpgsql stable security definer set search_path = '' as $$
begin
  return query
    select me.person_id, p.auth_user_id
    from private.current_person() me
    join public.people p on p.id = p_person_id and p.household_id = me.household_id
    where me.role = 'parent'
      and p.id <> me.person_id
      and p.status = 'active'
      and p.deleted_at is null
      and p.auth_user_id is not null;
  if not found then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
end $$;
comment on function public.prepare_two_step_removal(uuid) is
  'For a signed-in parent (who passed their own code if they have one): their person id and the other person''s Auth user id when the parent may remove that person''s two-step sign-in (same household, active, has a sign-in, not themselves; the owner included). Raises not_allowed (42501) otherwise (DIP-S3.6 B-2 (a), D-2).';

alter table public.notices add constraint notices_two_step_removed_payload check (
  kind <> 'two_step_removed'
  or (jsonb_typeof(payload) = 'object'
      and coalesce(jsonb_typeof(payload -> 'removed_by'), '') = 'string'
      and coalesce(jsonb_typeof(payload -> 'removed_by_name'), '') = 'string'
      and (payload - array['removed_by', 'removed_by_name']) = '{}'::jsonb));
comment on table public.notices is 'In-app notices for one person. visibility_changed: payload {changed_by, old, new}. child_deleted_account: payload {name}. over_daily_limit: payload {transaction_id, budget_id, child_person_id, amount, occurred_on}. two_step_removed: payload {removed_by, removed_by_name}. created_at is when.';

create function public.record_two_step_removal(p_actor uuid, p_person_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_household uuid;
  v_auth uuid;
  v_actor_name text;
begin
  select household_id, auth_user_id into v_household, v_auth from public.people where id = p_person_id;
  if v_household is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  select display_name into v_actor_name from public.people where id = p_actor and household_id = v_household;
  if v_actor_name is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  insert into private.session_cutoffs (person_id, not_before) values (p_person_id, now())
    on conflict (person_id) do update set not_before = excluded.not_before;
  perform private.end_sessions(v_auth);
  perform private.write_audit_event(v_household, null, p_actor, 'two_step_removed', 'people', p_person_id,
    jsonb_build_object('two_step', 'on'), jsonb_build_object('two_step', 'removed'));
  insert into public.notices (household_id, recipient_person_id, kind, payload)
  values (v_household, p_person_id, 'two_step_removed',
          jsonb_build_object('removed_by', p_actor, 'removed_by_name', v_actor_name));
end $$;
comment on function public.record_two_step_removal(uuid, uuid) is
  'Server only (service_role). After a parent removed a person''s authenticators: every session of that person ends so its access tokens are refused, the two_step_removed history row names the parent, and the person gets a notice naming the parent (DIP-S3.6 D-2; build note 2).';

revoke all on function public.prepare_two_step_removal(uuid) from public, anon, authenticated, service_role;
revoke all on function public.record_two_step_removal(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.prepare_two_step_removal(uuid) to authenticated;
grant execute on function public.record_two_step_removal(uuid, uuid) to service_role;
