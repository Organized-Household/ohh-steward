-- S1.6 Colour-pair picker (documentation/dips/DIP-S1.6.md, B-1 (a), B-2 (a)).
-- One-time DDL; no user input. One colour pair per household, shown to every member on
-- every device. Parents change it through one function; there is no column grant, so the
-- app cannot update it directly.

-- 1. The column (D-1) ----------------------------------------------------------------------
-- The five names are exactly COLOR_PAIR_NAMES in packages/shared/src/tokens.ts (S1.4); a
-- phone test reads this file and checks the two lists match.
alter table public.households
  add column color_pair text not null default 'evergreen'
    constraint households_color_pair_known
      check (color_pair in ('evergreen', 'harbour', 'plum', 'lagoon', 'midnight'));
comment on column public.households.color_pair is
  'The household''s colour pair, one of the five S1.4 pairs; Evergreen by default. Changed only through set_household_color_pair().';

-- Reading (D-2): the S2.4 table-level SELECT grant and the households_read policy already
-- cover the new column for every member of the household. Nothing to grant.

-- 2. Parents change it (D-3) ---------------------------------------------------------------
create function public.set_household_color_pair(p_pair text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_household uuid;
  v_stored text;
begin
  select me.household_id into v_household
  from private.current_person() me
  where me.role = 'parent';
  if v_household is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_pair is null or p_pair not in ('evergreen', 'harbour', 'plum', 'lagoon', 'midnight') then
    raise exception 'color_pair_unknown' using errcode = '22023';
  end if;
  update public.households h
     set color_pair = p_pair
   where h.id = v_household
  returning h.color_pair into v_stored;
  return v_stored;
end $$;
comment on function public.set_household_color_pair(text) is
  'Sets the caller''s household colour pair and returns what was stored. Active parents only: not_allowed (42501) otherwise; color_pair_unknown (22023) for a name outside the five pairs.';

revoke all on function public.set_household_color_pair(text) from public, anon, authenticated;
grant execute on function public.set_household_color_pair(text) to authenticated;
