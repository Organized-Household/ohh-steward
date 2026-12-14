-- S3.4 Delete my account and owner hand-off (documentation/dips/DIP-S3.4.md D-1, D-2, B-2).
-- One-time DDL; no user input. A person deletes their own account, never anyone else's:
--   * delete_my_account() acts only on the signed-in person; nothing names whose account goes.
--   * The owner first hands the owner role to another active parent, in the same call
--     (hand_off_owner writes owner_changed); the last parent can't, so they can't leave yet.
--   * A child's delete leaves a notice for each other active parent (PIB advisory note 1).
--   * Deleting the person row removes their personal budget and everything in it by cascade;
--     their entries in other budgets stay with no "added by"; history (audit_events) stays.
-- The Auth step (delete the sign-in) is the route's: POST /api/account/delete.
-- Everything here is one transaction: a failure leaves nothing changed, the hand-off included.

-- 1. The notice's payload: only the child's name ---------------------------------------------
alter table public.notices add constraint notices_child_deleted_payload check (
  kind <> 'child_deleted_account'
  or (jsonb_typeof(payload) = 'object'
      and coalesce(jsonb_typeof(payload -> 'name'), '') = 'string'
      and length(btrim(payload ->> 'name')) > 0
      and (payload - 'name') = '{}'::jsonb));
comment on table public.notices is 'In-app notices for one person. visibility_changed: payload {changed_by, old, new}. child_deleted_account: payload {name}. created_at is when.';

-- 2. Entries keep working when the person who added them is deleted -------------------------
-- transactions.created_by and updated_by are "on delete set null". That update fires
-- transactions_people, which used to put created_by back and stamp the signed-in person as
-- updated_by, so deleting anyone who had added an entry to another budget (a parent in the
-- household budget) failed. When the person a column names no longer exists, the change is
-- that cascade: keep the nulls and change nothing else. A client can't reach this branch,
-- because nobody it could name has been deleted while its own update runs.
-- Replaces DIP-S2.3's version; everything else is unchanged.
create or replace function private.set_transaction_people() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_person uuid;
begin
  if tg_op = 'UPDATE'
     and ((new.created_by is null and old.created_by is not null
           and not exists (select 1 from public.people p where p.id = old.created_by))
       or (new.updated_by is null and old.updated_by is not null
           and not exists (select 1 from public.people p where p.id = old.updated_by))) then
    return new;
  end if;

  v_person := private.current_person_id(new.household_id);
  if v_person is null then
    if not (new.source = 'system' and coalesce(current_setting('role', true), '') = 'service_role') then
      raise exception 'person_required' using errcode = 'P0001';
    end if;
  end if;

  if tg_op = 'INSERT' then
    new.created_by := v_person;
    new.created_at := now();
  else
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  new.updated_by := v_person;
  new.updated_at := now();
  return new;
end $$;
comment on function private.set_transaction_people() is 'Sets created_by, updated_by and their times from the signed-in person; raises person_required when there is none, except a system row written by the service role (DIP-S2.2 D-8, DIP-S2.3 D-9). Lets the "on delete set null" of a deleted person through unchanged (DIP-S3.4 D-2).';
revoke all on function private.set_transaction_people() from public, anon, authenticated;

-- 3. Delete my account (AC1 to AC5) -----------------------------------------------------------
create function public.delete_my_account(p_hand_off_to uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_me record;
  v_auth uuid;
  v_name text;
begin
  select me.person_id, me.household_id, me.role, me.is_owner into v_me
  from private.current_person() me;
  if v_me.person_id is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  -- One delete at a time per household, and in the same order as hand_off_owner's lock.
  perform 1 from public.households h where h.id = v_me.household_id for update;
  select p.auth_user_id, p.display_name into v_auth, v_name
  from public.people p where p.id = v_me.person_id
  for update;

  if v_me.is_owner then
    if p_hand_off_to is null then
      raise exception 'hand_off_required' using errcode = 'P0001';
    end if;
    perform public.hand_off_owner(p_hand_off_to);  -- not_allowed for any target but another active parent
  elsif p_hand_off_to is not null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  if v_me.role = 'child' then
    insert into public.notices (household_id, recipient_person_id, kind, payload)
    select p.household_id, p.id, 'child_deleted_account', jsonb_build_object('name', v_name)
    from public.people p
    where p.household_id = v_me.household_id
      and p.role = 'parent'
      and p.status = 'active'
      and p.deleted_at is null;
  end if;

  delete from public.people where id = v_me.person_id;  -- the personal budget and its rows go by cascade
  return v_auth;
end $$;
comment on function public.delete_my_account(uuid) is
  'Deletes the signed-in active person''s own account: their person row, personal budget and everything in it (cascade); history stays. The owner must name another active parent as p_hand_off_to, who becomes the owner first (owner_changed in history); without one: hand_off_required (P0001). Anyone else passing p_hand_off_to, any bad target, or a caller who is not an active person: not_allowed (42501). A child''s delete leaves a child_deleted_account notice for each active parent. Returns the Auth user id, or null, for the route to delete. Can''t be undone (DIP-S3.4 D-2).';

-- 4. Whether any person row still uses a sign-in (B-2 a) -------------------------------------
-- For the route's retry only: it deletes a leftover sign-in only when no person, active,
-- removed or archived, still points at it.
create function public.sign_in_has_person(p_auth_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.people p where p.auth_user_id = p_auth_user_id)
$$;
comment on function public.sign_in_has_person(uuid) is
  'Server only (service_role). True when any person row, in any status, uses this Auth user id (DIP-S3.4 B-2).';

revoke all on function public.delete_my_account(uuid) from public, anon;
grant execute on function public.delete_my_account(uuid) to authenticated;
revoke all on function public.sign_in_has_person(uuid) from public, anon, authenticated;
grant execute on function public.sign_in_has_person(uuid) to service_role;
