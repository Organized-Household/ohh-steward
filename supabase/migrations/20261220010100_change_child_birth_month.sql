-- STEW-174 Edit a child's birth month and year (documentation/dips/DIP-STEW-174.md D-3 to D-6;
-- approved Dec 20 with B-1 (a) any active parent while parent_can_edit_child, B-2 (a) not the
-- child, B-3 (a) the month is never read back). One-time DDL; no user input.
-- There is still no client UPDATE grant on people: the month changes only through this function.

-- Allowed: an active parent of the household, for an active child of the same household, while
-- private.parent_can_edit_child(child) (under 18, or 18 and over and never signed in): the rule
-- that lets a parent edit the child's budget. So a grown child who has signed in can't be made a
-- minor again. Every refusal is the same not_allowed (42501), so another household's ids reveal
-- nothing. Locks the household, then the child, in the same order as rename_person().
create function public.change_child_birth_month(p_person uuid, p_year integer, p_month integer)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_me record;
  v_target public.people;
  v_month date;
begin
  select me.person_id, me.household_id, me.role into v_me
  from private.current_person() me;
  if v_me.person_id is null or v_me.role <> 'parent' or p_person is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  perform 1 from public.households h where h.id = v_me.household_id for update;

  select p.* into v_target
  from public.people p
  where p.id = p_person
    and p.household_id = v_me.household_id
    and p.role = 'child'
    and p.status = 'active'
    and p.deleted_at is null
  for update;
  if v_target.id is null or not private.parent_can_edit_child(v_target.id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  -- The month rule of Add child (D-3): birth_date_out_of_range (22023) otherwise.
  v_month := private.child_birth_month(v_me.household_id, p_year, p_month);
  if v_month is null then
    raise exception 'birth_date_out_of_range' using errcode = '22023';
  end if;

  if v_target.birth_month is distinct from v_month then
    update public.people set birth_month = v_month where id = v_target.id;
    -- History records that it changed and who changed it, never the month (D-6).
    perform private.write_audit_event(v_me.household_id, null, v_me.person_id, 'birth_month_changed',
      'people', v_target.id, null, '{}'::jsonb);
  end if;
  return v_target.id;
end $$;
comment on function public.change_child_birth_month(uuid, integer, integer) is
  'A parent sets an active child''s birth year and month, while parent_can_edit_child (under 18, or 18 and over and never signed in). not_allowed (42501) otherwise; birth_date_out_of_range (22023) for a month Add child would refuse. History gets birth_month_changed with no month in it (DIP-STEW-174 D-3 to D-6).';

revoke all on function public.change_child_birth_month(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.change_child_birth_month(uuid, integer, integer) to authenticated;
