-- S3.3 Session rules: each person's idle timeout (documentation/dips/DIP-S3.3.md).
-- One-time DDL; no user input. The phone enforces the timeout (ATD DD-07, AA-2); the
-- database keeps each person's choice and is the authority on its limits (ATD §3.6).

-- 1. The setting, on the person's own row ------------------------------------------------
alter table public.people
  add column idle_timeout_minutes smallint not null default 30
    constraint people_idle_timeout_range check (idle_timeout_minutes between 5 and 240);
comment on column public.people.idle_timeout_minutes is
  'Minutes without use before the phone signs this person out (5 to 240, default 30). Read and changed only through my_idle_timeout() and set_my_idle_timeout().';

-- No column grant: clients keep the S2.4 column list on people. The two functions below are
-- the only way in, and each acts on the caller's own active person only.

-- 2. Read and change one's own value ------------------------------------------------------
create function public.my_idle_timeout() returns smallint
language plpgsql stable security definer set search_path = '' as $$
declare
  v_minutes smallint;
begin
  select p.idle_timeout_minutes into v_minutes
  from private.current_person() me
  join public.people p on p.id = me.person_id;
  if v_minutes is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  return v_minutes;
end $$;
comment on function public.my_idle_timeout() is 'The signed-in caller''s idle timeout in minutes. not_allowed when the caller has no active person.';

create function public.set_my_idle_timeout(p_minutes integer) returns smallint
language plpgsql security definer set search_path = '' as $$
declare
  v_minutes smallint;
begin
  if p_minutes is null or p_minutes < 5 or p_minutes > 240 then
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
comment on function public.set_my_idle_timeout(integer) is 'Sets the signed-in caller''s own idle timeout (5 to 240 minutes) and returns it. idle_timeout_out_of_range or not_allowed otherwise.';

revoke all on function public.my_idle_timeout() from public, anon, authenticated;
revoke all on function public.set_my_idle_timeout(integer) from public, anon, authenticated;
grant execute on function public.my_idle_timeout() to authenticated;
grant execute on function public.set_my_idle_timeout(integer) to authenticated;

-- NEGATIVE RUN (g): deliberate column grant; reverted in the next commit.
grant update (idle_timeout_minutes) on public.people to authenticated;
