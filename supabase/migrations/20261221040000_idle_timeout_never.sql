-- STEW-183: 0 minutes means "never sign me out" (documentation/dips/DIP-STEW-183.md).
-- Joseph, Dec 20-21: 0 means always signed in; anyone may pick it, children included.
-- One-time DDL; no user input. No row holds 0 before this migration.

-- 1. The limits: 0, or 5 to 240 as before ------------------------------------------------
alter table public.people drop constraint people_idle_timeout_range;
alter table public.people
  add constraint people_idle_timeout_range check (idle_timeout_minutes = 0 or idle_timeout_minutes between 5 and 240);
comment on column public.people.idle_timeout_minutes is
  'Minutes without use before the phone signs this person out (0 = never, else 5 to 240; default 30). Read and changed only through my_idle_timeout() and set_my_idle_timeout().';

-- 2. Setting one's own value accepts 0 -------------------------------------------------------
create or replace function public.set_my_idle_timeout(p_minutes integer) returns smallint
language plpgsql security definer set search_path = '' as $$
declare
  v_minutes smallint;
begin
  if p_minutes is null or not (p_minutes = 0 or p_minutes between 5 and 240) then
    raise exception 'idle_timeout_out_of_range' using errcode = '22023';
  end if;
  update public.people p
     set idle_timeout_minutes = p_minutes
    from private.current_person() me
   where p.id = me.person_id
  returning p.idle_timeout_minutes into v_minutes;
  if v_minutes is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  return v_minutes;
end $$;
comment on function public.set_my_idle_timeout(integer) is 'Sets the signed-in caller''s own idle timeout (0 = never, else 5 to 240 minutes) and returns it. idle_timeout_out_of_range or not_allowed otherwise.';

revoke all on function public.set_my_idle_timeout(integer) from public, anon, authenticated;
grant execute on function public.set_my_idle_timeout(integer) to authenticated;
