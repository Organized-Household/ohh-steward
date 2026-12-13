-- S6.1 Menu: who is signed in (documentation/dips/DIP-S6.1.md D-1).
-- One-time DDL; no user input. The phone can read the display fields of everyone in its
-- household (S2.4) but not which row is its own; this function answers that for the caller
-- only. No grant on any table changes.

create function public.my_person()
returns table (display_name text, role public.person_role, is_owner boolean)
language sql stable security definer set search_path = '' as $$
  select p.display_name, me.role, me.is_owner
  from private.current_person() me
  join public.people p on p.id = me.person_id
$$;
comment on function public.my_person() is 'The signed-in caller''s own active, not deleted person: display name, role and whether they are the account owner. No row when there is none.';

revoke all on function public.my_person() from public, anon, authenticated;
grant execute on function public.my_person() to authenticated;
grant select (auth_user_id) on public.people to authenticated;
