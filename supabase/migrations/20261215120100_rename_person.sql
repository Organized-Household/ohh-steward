-- STEW-155 Edit a person's name (documentation/dips/DIP-STEW-155.md D-1 to D-3, B-1 (a), B-2 (b)).
-- One-time DDL; no user input. A parent renames the people they may manage, anyone renames
-- themselves (children included, by the owner's word of Dec 15), and history records that a name changed without keeping any name text. There is
-- still no client UPDATE grant on people: names change only through rename_person(). Usernames,
-- PINs, passwords, roles and sign-in are untouched.

-- 1. Rename (D-1, D-2) ----------------------------------------------------------------------
-- current_person() is the caller's active, not deleted person and obeys S3.7's session rules.
-- Allowed: the caller themselves, children included; or, for a parent, an active person in their own household who is not the owner (unless the
-- caller is the owner) and not another parent (unless the caller is the owner). Every refusal
-- is the same not_allowed (42501), so another household's ids reveal nothing. Locks the
-- household, then the target, in the same order as private.people_admin_target().
create function public.rename_person(p_person uuid, p_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_me record;
  v_owner uuid;
  v_target public.people;
  v_name text := btrim(p_name);
begin
  select me.person_id, me.household_id, me.role, me.is_owner into v_me
  from private.current_person() me;
  if v_me.person_id is null or p_person is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  select h.owner_person_id into v_owner
  from public.households h where h.id = v_me.household_id
  for update;

  select p.* into v_target
  from public.people p
  where p.id = p_person
    and p.household_id = v_me.household_id
    and p.status = 'active'
    and p.deleted_at is null
  for update;

  if v_target.id is null
     or (v_target.id <> v_me.person_id
         and (v_me.role <> 'parent'
              or (v_target.id = v_owner and not v_me.is_owner)
              or (v_target.role = 'parent' and not v_me.is_owner))) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  if v_name is null or char_length(v_name) < 1 or char_length(v_name) > 60 then
    raise exception 'name_invalid' using errcode = '22023';
  end if;

  if v_target.display_name is distinct from v_name then
    update public.people set display_name = v_name where id = v_target.id;
  end if;
  return v_name;
end $$;
comment on function public.rename_person(uuid, text) is
  'Changes a person''s display name and returns the saved name (trimmed, 1 to 60 characters). The caller themselves (children included), or a parent for an active person in their household: not the owner and not another parent unless the caller is the owner. not_allowed (42501) otherwise; name_invalid (22023) for an empty, blank or too long name (DIP-STEW-155 D-1, D-2).';

revoke all on function public.rename_person(uuid, text) from public, anon, authenticated;
grant execute on function public.rename_person(uuid, text) to authenticated;

-- 2. History records a name change (D-3, B-2 (b)) ------------------------------------------
-- Same body as 20261212073000_audit_history.sql, plus name_changed. No name text is kept:
-- before is null and after is an empty object (write_audit_event skips a row whose before and
-- after are equal), and the app shows the person's current name.
create or replace function private.audit_person_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := private.current_person_id(new.household_id);
begin
  if old.role is distinct from new.role then
    perform private.write_audit_event(new.household_id, null, v_actor, 'role_changed', 'people', new.id,
      jsonb_build_object('role', old.role), jsonb_build_object('role', new.role));
  end if;
  if old.status is distinct from new.status or old.deleted_at is distinct from new.deleted_at then
    perform private.write_audit_event(new.household_id, null, v_actor, 'person_status_changed', 'people', new.id,
      jsonb_build_object('status', old.status, 'deleted_at', old.deleted_at),
      jsonb_build_object('status', new.status, 'deleted_at', new.deleted_at));
  end if;
  if old.display_name is distinct from new.display_name then
    perform private.write_audit_event(new.household_id, null, v_actor, 'name_changed', 'people', new.id,
      null, '{}'::jsonb);
  end if;
  return null;
end $$;
revoke all on function private.audit_person_change() from public, anon, authenticated;

drop trigger people_audit on public.people;
create trigger people_audit
  after update of role, status, deleted_at, display_name on public.people
  for each row execute function private.audit_person_change();
