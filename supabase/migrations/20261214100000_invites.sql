-- S5.1 Invite an adult (documentation/dips/DIP-S5.1.md). One-time DDL; no user input.
-- A parent invites a Parent, Other adult or (Email) Child. The invite holds a place until it is
-- accepted, cancelled or expired. Only the SHA-256 of the link's token is kept; the token is
-- shown to the parent once. Accepting (server only) makes the person under the household lock.

-- 1. Invites (B-1, R-2) ----------------------------------------------------------------------
create table private.invites (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  invited_by uuid not null references public.people (id) on delete cascade,
  display_name text not null
    constraint invites_display_name_length check (char_length(display_name) between 1 and 60 and display_name = btrim(display_name)),
  role public.person_role not null,
  birth_date date,
  email text not null
    constraint invites_email_format check (char_length(email) <= 254 and email = lower(email) and email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'),
  token_hash bytea not null
    constraint invites_token_hash_key unique
    constraint invites_token_hash_length check (octet_length(token_hash) = 32),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_person_id uuid references public.people (id) on delete set null,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  constraint invites_birth_date_only_for_children check ((role = 'child') = (birth_date is not null)),
  constraint invites_closed_once check (accepted_at is null or cancelled_at is null)
);
-- One open invite per email per household; a new invite closes the old one first (R-2).
create unique index invites_one_open_per_email on private.invites (household_id, email)
  where accepted_at is null and cancelled_at is null;
create index invites_household_id_idx on private.invites (household_id);
comment on table private.invites is
  'Invitations to join a household by email (S5.1). No client access; parents use the invite functions. An open invite (not accepted, not cancelled, not expired) holds a place.';
comment on column private.invites.token_hash is 'SHA-256 of the link token. The token itself is never stored.';

-- Kept in private (like sign_in_attempts), so no client can reach it through the API.
revoke all on table private.invites from public, anon, authenticated;

-- 2. Places: active people plus open invites (B-1, R-1) --------------------------------------
create function private.places_used(p_household_id uuid, p_except_person uuid default null)
returns integer
language sql stable security definer set search_path = '' as $$
  select (select count(*)::integer from public.people p
           where p.household_id = p_household_id and p.status = 'active' and p.deleted_at is null
             and p.id is distinct from p_except_person)
       + (select count(*)::integer from private.invites i
           where i.household_id = p_household_id and i.accepted_at is null
             and i.cancelled_at is null and i.expires_at > now())
$$;
comment on function private.places_used(uuid, uuid) is
  'Active, not deleted people (other than p_except_person) plus open invites that have not expired (DIP-S5.1 B-1, R-1).';

create function private.check_places(p_household_id uuid, p_except_person uuid default null)
returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_plan public.plan_kind;
  v_used integer;
begin
  select h.plan into v_plan from public.households h where h.id = p_household_id;
  v_used := private.places_used(p_household_id, p_except_person);
  if v_plan = 'individual' and v_used >= 1 then
    raise exception 'limit_reached'
      using errcode = 'P0001', detail = 'people', hint = 'This plan is for one person';
  end if;
  if v_used >= 5 then
    raise exception 'limit_reached'
      using errcode = 'P0001', detail = 'people', hint = 'All 5 places are used';
  end if;
end $$;
comment on function private.check_places(uuid, uuid) is
  'Raises limit_reached (detail people, the plan''s hint) when no place is free (DIP-S5.1 R-1).';

-- The people limit now counts open invites too, so an invite's place can't be taken by
-- anyone else. Same codes and messages as before.
create or replace function private.check_people_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.household_id is distinct from old.household_id then
    raise exception 'household_change_not_allowed' using errcode = 'P0001';
  end if;

  if new.status = 'active' and new.deleted_at is null
     and (tg_op = 'INSERT' or not (old.status = 'active' and old.deleted_at is null)) then
    perform 1 from public.households where id = new.household_id for update;
    perform private.check_places(new.household_id, new.id);
  end if;

  return new;
end $$;
comment on function private.check_people_limit() is
  'Raises limit_reached (detail people) past 5 places, or past 1 on the Individual plan, counting active people and open invites; household_change_not_allowed when a person would move (DIP-S5.1 B-1).';

-- S5.2's child checks count open invites as well (same codes).
create or replace function private.check_new_child(
  p_household_id uuid,
  p_display_name text,
  p_birth_date date,
  p_sign_in_type public.sign_in_type,
  p_username text
) returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_name text := btrim(coalesce(p_display_name, ''));
  v_zone text;
  v_today date;
begin
  if p_birth_date is null or p_sign_in_type is null then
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

  select h.time_zone into v_zone from public.households h where h.id = p_household_id;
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

  perform private.check_places(p_household_id);
end $$;

-- 3. The checks for a new invite (R-4) -------------------------------------------------------
create function private.check_new_invite(
  p_household_id uuid,
  p_display_name text,
  p_role public.person_role,
  p_birth_date date,
  p_email text
) returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_name text := btrim(coalesce(p_display_name, ''));
  v_zone text;
  v_today date;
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
    if p_birth_date is null then
      raise exception 'details_missing' using errcode = '22023';
    end if;
    select h.time_zone into v_zone from public.households h where h.id = p_household_id;
    v_today := (now() at time zone v_zone)::date;
    if p_birth_date > v_today or p_birth_date < (v_today - interval '25 years')::date then
      raise exception 'birth_date_out_of_range' using errcode = '22023';
    end if;
  elsif p_birth_date is not null then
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
comment on function private.check_new_invite(uuid, text, public.person_role, date, text) is
  'Raises details_missing, name_out_of_range, email_invalid, birth_date_out_of_range, birth_date_not_allowed, already_member or limit_reached for an invite that may not be made (DIP-S5.1 R-4).';

-- A fresh token: 32 random bytes, base64url without padding (43 characters), and its SHA-256.
create function private.new_invite_token(out token text, out token_hash bytea)
language plpgsql volatile security definer set search_path = '' as $$
begin
  token := rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
  token_hash := extensions.digest(token, 'sha256');
end $$;

-- The caller's household, when they are an active Parent; otherwise not_allowed (R-4).
create function private.parent_household() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_household uuid;
begin
  select me.household_id into v_household from private.current_person() me where me.role = 'parent';
  if v_household is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  return v_household;
end $$;

-- 4. Parent functions, with the parent's own token (R-4) -------------------------------------
create function public.create_invite(
  p_display_name text,
  p_role public.person_role,
  p_birth_date date,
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
  perform private.check_new_invite(v_household, p_display_name, p_role, p_birth_date, v_email);

  select t.token, t.token_hash into v_token, v_hash from private.new_invite_token() t;
  insert into private.invites (household_id, invited_by, display_name, role, birth_date, email,
                              token_hash, expires_at)
    values (v_household, v_actor, btrim(p_display_name), p_role, p_birth_date, v_email,
            v_hash, v_expires)
    returning id into v_id;
  return query select v_id, v_token, v_expires;
end $$;
comment on function public.create_invite(text, public.person_role, date, text) is
  'For an active Parent: makes an invite in their household and returns its link token once, with when it ends (7 days). Raises not_allowed (42501) for anyone else, or the check_new_invite codes. Replaces an open invite to the same email (DIP-S5.1 B-2, R-2, R-4).';

create function public.renew_invite_token(p_invite_id uuid)
returns table (token text, expires_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_household uuid := private.parent_household();
  v_token text;
  v_hash bytea;
  v_expires timestamptz := now() + interval '7 days';
begin
  perform 1 from public.households h where h.id = v_household for update;
  select t.token, t.token_hash into v_token, v_hash from private.new_invite_token() t;
  update private.invites i set token_hash = v_hash, expires_at = v_expires
    where i.id = p_invite_id and i.household_id = v_household
      and i.accepted_at is null and i.cancelled_at is null and i.expires_at > now();
  if not found then
    raise exception 'invite_closed' using errcode = 'P0001';
  end if;
  return query select v_token, v_expires;
end $$;
comment on function public.renew_invite_token(uuid) is
  'For a Parent of the invite''s household: a new link token for an open invite, 7 more days; the old link stops working. invite_closed otherwise (DIP-S5.1 B-8, R-4).';

create function public.cancel_invite(p_invite_id uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_household uuid := private.parent_household();
begin
  update private.invites i set cancelled_at = now()
    where i.id = p_invite_id and i.household_id = v_household
      and i.accepted_at is null and i.cancelled_at is null;
  if not found then
    raise exception 'invite_closed' using errcode = 'P0001';
  end if;
end $$;
comment on function public.cancel_invite(uuid) is
  'For a Parent of the invite''s household: closes an open invite and frees its place. invite_closed otherwise (DIP-S5.1 B-8, R-4).';

create function public.household_invites()
returns table (id uuid, display_name text, role public.person_role, email text, expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select i.id, i.display_name, i.role, i.email, i.expires_at
  from private.current_person() me
  join private.invites i on i.household_id = me.household_id
  where me.role = 'parent'
    and i.accepted_at is null and i.cancelled_at is null and i.expires_at > now()
  order by i.created_at, i.id
$$;
comment on function public.household_invites() is
  'Open invites of the caller''s household, for a Parent only; no rows for anyone else (DIP-S5.1 B-8).';

-- 5. Server-only functions for the accept page (R-1, R-3, R-6) -------------------------------
create function public.invite_lookup(p_token_hash text)
returns table (invite_id uuid, household_name text, inviter_name text, display_name text,
               role public.person_role, email text, expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select i.id, coalesce(h.nickname, h.name), inviter.display_name, i.display_name, i.role, i.email,
         i.expires_at
  from private.invites i
  join public.households h on h.id = i.household_id
  join public.people inviter on inviter.id = i.invited_by
  where p_token_hash ~ '^[0-9a-f]{64}$'
    and i.token_hash = decode(p_token_hash, 'hex')
    and i.accepted_at is null and i.cancelled_at is null and i.expires_at > now()
$$;
comment on function public.invite_lookup(text) is
  'Server only (service_role). The open invite for a token''s SHA-256 (hex): household, inviter, invitee, role, email, end. No row for anything closed or unknown (DIP-S5.1 D-2).';

create function public.accept_invite(p_token_hash text, p_auth_user_id uuid) returns uuid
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

  insert into public.people (household_id, auth_user_id, display_name, role, birth_date, sign_in_type)
    values (v_invite.household_id, p_auth_user_id, v_invite.display_name, v_invite.role,
            v_invite.birth_date, 'email')
    returning id into v_person;
  update private.invites i set accepted_person_id = v_person where i.id = v_invite.id;
  return v_person;
end $$;
comment on function public.accept_invite(text, uuid) is
  'Server only (service_role). Accepts the open invite for a token''s SHA-256 (hex) for an Auth user with the invited email and no person yet: closes the invite and adds the person under the household lock. Raises invite_closed, not_allowed, unknown_user, already_in_household or limit_reached. The personal budget comes from create_personal_budget (DIP-S5.1 B-2, R-1, R-3).';

-- 6. Grants -----------------------------------------------------------------------------------
revoke all on function private.places_used(uuid, uuid) from public, anon, authenticated;
revoke all on function private.check_places(uuid, uuid) from public, anon, authenticated;
revoke all on function private.check_new_invite(uuid, text, public.person_role, date, text)
  from public, anon, authenticated;
revoke all on function private.new_invite_token() from public, anon, authenticated;
revoke all on function private.parent_household() from public, anon, authenticated;
revoke all on function public.create_invite(text, public.person_role, date, text) from public, anon;
revoke all on function public.renew_invite_token(uuid) from public, anon;
revoke all on function public.cancel_invite(uuid) from public, anon;
revoke all on function public.household_invites() from public, anon;
revoke all on function public.invite_lookup(text) from public, anon, authenticated;
revoke all on function public.accept_invite(text, uuid) from public, anon, authenticated;
grant execute on function public.create_invite(text, public.person_role, date, text) to authenticated;
grant execute on function public.renew_invite_token(uuid) to authenticated;
grant execute on function public.cancel_invite(uuid) to authenticated;
grant execute on function public.household_invites() to authenticated;
grant execute on function public.invite_lookup(text) to service_role;
grant execute on function public.accept_invite(text, uuid) to service_role;
