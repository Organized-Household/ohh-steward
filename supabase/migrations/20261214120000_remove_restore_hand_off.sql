-- S5.5 Remove, archive, restore and hand off (documentation/dips/DIP-S5.5.md).
-- One-time DDL; no user input. Parent-only administration that keeps the household rules true.
-- Every function runs with the caller's own token, so the existing triggers record the caller:
--   * people_audit writes person_status_changed; households_audit writes owner_changed;
--   * follow_person_status archives a personal budget when its person stops being active, and
--     unarchives it on return; can_edit_budget refuses an archived budget (read-only);
--   * people_limit (check_places) raises limit_reached when a restore has no free place, and
--     check_budget_rules when 6 budgets are already live;
--   * check_household_owner (deferred) keeps the owner an active parent, so nothing here can
--     leave a household without an owner.
-- The Auth step (block, unblock or delete the sign-in) is the route's: POST /api/people/manage.
-- A refusal, a missing id and another household's id all give the same not_allowed (42501).

-- 1. Who may act on whom (DIP-S5.5 B-2 a) --------------------------------------------------
-- The caller is an active parent; the target is another person in the same household who is
-- not the owner; only the owner may act on another parent. Locks the household row, then the
-- target row, so two parents can't act on the same person at once.
create function private.people_admin_target(p_person_id uuid)
returns public.people
language plpgsql security definer set search_path = '' as $$
declare
  v_me record;
  v_owner uuid;
  v_target public.people;
begin
  select me.person_id, me.household_id, me.is_owner into v_me
  from private.current_person() me
  where me.role = 'parent';
  if v_me.person_id is null or p_person_id is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  select h.owner_person_id into v_owner
  from public.households h where h.id = v_me.household_id
  for update;

  select p.* into v_target
  from public.people p
  where p.id = p_person_id and p.household_id = v_me.household_id and p.deleted_at is null
  for update;
  if v_target.id is null
     or v_target.id = v_me.person_id
     or v_target.id = v_owner
     or (v_target.role = 'parent' and not v_me.is_owner) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  return v_target;
end $$;
comment on function private.people_admin_target(uuid) is
  'The person the calling parent may remove, restore or delete, locked; not_allowed (42501) for anyone else: not the caller, not the owner, and another parent only for the owner (DIP-S5.5 B-2).';

-- 2. Remove (AC1) ---------------------------------------------------------------------------
create function public.remove_person(p_person_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_target public.people := private.people_admin_target(p_person_id);
begin
  if v_target.status = 'removed' then
    return v_target.auth_user_id;  -- already removed: the route only repeats the Auth block
  end if;
  if v_target.status <> 'active' then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  update public.people set status = 'removed' where id = v_target.id;
  return v_target.auth_user_id;
end $$;
comment on function public.remove_person(uuid) is
  'Sets an active person to removed (they see nothing at once; their personal budget is archived read-only; their place is freed) and returns their Auth user id, or null, for the route to block. Already removed: no change, same answer (safe to retry). Active parents only, as people_admin_target allows (DIP-S5.5 D-1).';

-- 3. Restore (AC4) --------------------------------------------------------------------------
create function public.restore_person(p_person_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_target public.people := private.people_admin_target(p_person_id);
begin
  if v_target.status = 'active' then
    return v_target.auth_user_id;  -- already back: the route only repeats the Auth unblock
  end if;
  if v_target.status <> 'removed' then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  update public.people set status = 'active' where id = v_target.id;  -- limit_reached when full
  return v_target.auth_user_id;
end $$;
comment on function public.restore_person(uuid) is
  'Sets a removed person back to active (their budget returns as it was) and returns their Auth user id, or null, for the route to unblock. limit_reached (P0001) when no place or budget is free. Already active: no change, same answer (safe to retry). Active parents only, as people_admin_target allows (DIP-S5.5 D-1).';

-- 4. Delete for good (AC3; DIP-S5.5 B-3 a) ---------------------------------------------------
create function public.delete_removed_person(p_person_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_target public.people := private.people_admin_target(p_person_id);
begin
  if v_target.status <> 'removed' or v_target.role <> 'child' or private.is_minor(v_target.id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  delete from public.people where id = v_target.id;  -- the budget and its rows go by cascade
  return v_target.auth_user_id;
end $$;
comment on function public.delete_removed_person(uuid) is
  'Deletes a removed child who is 18 or over, with their personal budget and everything in it (cascade); history stays. Returns their Auth user id, or null, for the route to delete. Can''t be undone. not_allowed (42501) for anyone else (DIP-S5.5 B-3).';

-- 5. Hand off the owner role (AC2) -----------------------------------------------------------
create function public.hand_off_owner(p_person_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_household uuid;
begin
  select me.household_id into v_household
  from private.current_person() me
  where me.role = 'parent' and me.is_owner;
  if v_household is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  perform 1 from public.households h where h.id = v_household for update;
  if not exists (
    select 1 from public.people p
    where p.id = p_person_id
      and p.household_id = v_household
      and p.role = 'parent'
      and p.status = 'active'
      and p.deleted_at is null
      and p.id <> (select h.owner_person_id from public.households h where h.id = v_household)
  ) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  update public.households set owner_person_id = p_person_id where id = v_household;
end $$;
comment on function public.hand_off_owner(uuid) is
  'The owner makes another active parent of the household the owner; the old owner stays an active parent. History records owner_changed. not_allowed (42501) for anyone else or any other target (ATD §3.5; DIP-S5.5 D-1).';

-- 6. The Removed list for the People screen --------------------------------------------------
create function public.removed_people()
returns table (id uuid, display_name text, role public.person_role, can_restore boolean, can_delete boolean)
language sql stable security definer set search_path = '' as $$
  select p.id, p.display_name, p.role,
         p.role <> 'parent' or me.is_owner,
         p.role = 'child' and not private.is_minor(p.id)
  from private.current_person() me
  join public.people p on p.household_id = me.household_id
  where me.role = 'parent'
    and p.status = 'removed'
    and p.deleted_at is null
  order by p.display_name, p.id
$$;
comment on function public.removed_people() is
  'The caller''s household''s removed people, for active parents only (empty for anyone else): name, role, whether the caller may restore them, and whether they may be deleted for good (a child of 18 or over, checked here; DIP-S5.5 D-3).';

revoke all on function private.people_admin_target(uuid) from public, anon, authenticated;
revoke all on function public.remove_person(uuid) from public, anon;
revoke all on function public.restore_person(uuid) from public, anon;
revoke all on function public.delete_removed_person(uuid) from public, anon;
revoke all on function public.hand_off_owner(uuid) from public, anon;
revoke all on function public.removed_people() from public, anon;
grant execute on function public.remove_person(uuid) to authenticated;
grant execute on function public.restore_person(uuid) to authenticated;
grant execute on function public.delete_removed_person(uuid) to authenticated;
grant execute on function public.hand_off_owner(uuid) to authenticated;
grant execute on function public.removed_people() to authenticated;
