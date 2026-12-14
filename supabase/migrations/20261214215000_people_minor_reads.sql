-- Fix in batch 2 (before S7.4): the phone read people.birth_date and people.auth_user_id,
-- which signed-in callers cannot select (column grant in 20261212070500_access_rules.sql).
-- Child home's limit and Lately parts and the allowance child page failed. Instead of
-- widening the grant, the two people functions now answer what the phone needs:
--   my_person()        adds the caller's own person id and whether they are under 18;
--   household_people() adds is_minor for each person, shown to parents only.
-- One-time DDL; no user input. No grant on any table changes.

drop function public.my_person();
create function public.my_person()
returns table (display_name text, role public.person_role, is_owner boolean,
               person_id uuid, is_minor boolean)
language sql stable security definer set search_path = '' as $$
  select p.display_name, me.role, me.is_owner, me.person_id, private.is_minor(me.person_id)
  from private.current_person() me
  join public.people p on p.id = me.person_id
$$;
comment on function public.my_person() is 'The signed-in caller''s own active, not deleted person: display name, role, whether they are the account owner, their person id and whether they are a child under 18. No row when there is none.';

revoke all on function public.my_person() from public, anon, authenticated;
grant execute on function public.my_person() to authenticated;

drop function public.household_people();
create function public.household_people()
returns table (id uuid, display_name text, role public.person_role, is_owner boolean,
               sign_in_type public.sign_in_type, username text, is_minor boolean)
language sql stable security definer set search_path = '' as $$
  select p.id, p.display_name, p.role, h.owner_person_id = p.id,
         case when me.role = 'parent' then p.sign_in_type end,
         case when me.role = 'parent' then p.username end,
         case when me.role = 'parent' then private.is_minor(p.id) end
  from private.current_person() me
  join public.households h on h.id = me.household_id
  join public.people p on p.household_id = me.household_id
  where p.status = 'active' and p.deleted_at is null
  order by p.created_at, p.id
$$;
comment on function public.household_people() is
  'The caller''s household''s active people: name, role and owner flag; sign-in type, username and whether a child is under 18 for parents only (DIP-S5.2 B-3, B-6; batch 2 people-columns fix).';

revoke all on function public.household_people() from public, anon;
grant execute on function public.household_people() to authenticated;
