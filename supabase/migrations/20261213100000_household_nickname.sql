-- UX2 Family nickname on the Home banner (documentation/dips/DIP-UX2.md).
-- One-time DDL; no user input. The banner shows the nickname when set, otherwise the
-- household name (DIP-UX2 B-1 (a)). Parents change it through one function; there is no
-- column grant, so the app cannot update it directly.

-- 1. The column (D-1) ----------------------------------------------------------------------
alter table public.households
  add column nickname text
    constraint households_nickname_length
      check (nickname is null or (char_length(nickname) between 1 and 40 and nickname = btrim(nickname)));
comment on column public.households.nickname is
  'Family nickname shown at the top of the app, 1 to 40 characters, stored trimmed. Null shows the household name. Changed only through set_household_nickname().';

-- Reading (D-2): the S2.4 table-level SELECT grant and the households_read policy already
-- cover the new column for every member of the household. Nothing to grant.

-- 2. Parents set or clear it (D-3) --------------------------------------------------------
create function public.set_household_nickname(p_nickname text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_household uuid;
  v_value text := nullif(btrim(p_nickname), '');
  v_stored text;
begin
  select me.household_id into v_household
  from private.current_person() me
  where me.role = 'parent';
  if v_household is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if v_value is not null and char_length(v_value) > 40 then
    raise exception 'nickname_out_of_range' using errcode = '22023';
  end if;
  update public.households h
     set nickname = v_value
   where h.id = v_household
  returning h.nickname into v_stored;
  return v_stored;
end $$;
comment on function public.set_household_nickname(text) is
  'Sets or clears the caller''s household nickname (trimmed; empty or null clears; 1 to 40 characters) and returns what was stored. Active parents only: not_allowed (42501) otherwise; nickname_out_of_range (22023) over 40 characters.';

revoke all on function public.set_household_nickname(text) from public, anon, authenticated;
grant execute on function public.set_household_nickname(text) to authenticated;
