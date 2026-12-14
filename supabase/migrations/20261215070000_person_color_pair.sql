-- STEW-144 Colour pair per person (documentation/dips/DIP-STEW-144.md, B-1 default).
-- One-time DDL; no user input. Each person picks their own colour pair, kept on their person
-- row so it follows them to every phone, like the S1.7 body font. A person who has not picked
-- (null) sees the household's pair, so nothing changes until they pick. They change only their
-- own, through one function; there is no column grant, so the app cannot read or update the
-- column directly. households.color_pair and set_household_color_pair() stay (B-1): the
-- household pair is the starting pair; the app no longer calls the household function.

-- 1. The column (D-1) ----------------------------------------------------------------------
-- The five names are exactly COLOR_PAIR_NAMES in packages/shared/src/tokens.ts; a phone test
-- reads this file and checks the lists match.
alter table public.people
  add column color_pair text
    constraint people_color_pair_known
      check (color_pair in ('evergreen', 'harbour', 'plum', 'lagoon', 'midnight'));
comment on column public.people.color_pair is
  'The person''s own colour pair, one of the five S1.4 pairs; null until they pick, meaning the household''s pair. Read through my_person() and changed only through set_my_color_pair().';

-- 2. The caller changes their own (D-2) ----------------------------------------------------
-- current_person() is the caller's active, not deleted person, and it obeys S3.7's
-- session rules (no access while a temporary password stands or after a session cutoff).
create function public.set_my_color_pair(p_pair text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_person uuid;
  v_stored text;
begin
  select me.person_id into v_person from private.current_person() me;
  if v_person is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_pair is null or p_pair not in ('evergreen', 'harbour', 'plum', 'lagoon', 'midnight') then
    raise exception 'color_pair_unknown' using errcode = '22023';
  end if;
  update public.people p
     set color_pair = p_pair
   where p.id = v_person
  returning p.color_pair into v_stored;
  return v_stored;
end $$;
comment on function public.set_my_color_pair(text) is
  'Sets the caller''s own colour pair and returns what was stored. Any signed-in active person, for their own row only: not_allowed (42501) with no person; color_pair_unknown (22023) for a name outside the five pairs.';

revoke all on function public.set_my_color_pair(text) from public, anon, authenticated;
grant execute on function public.set_my_color_pair(text) to authenticated;

-- 3. my_person() returns it (D-3) -----------------------------------------------------------
-- Same body, rules and grants as 20261215030000_person_body_font.sql, plus color_pair: the
-- person's own pair, or the household's while they have not picked.
drop function public.my_person();
create function public.my_person()
returns table (display_name text, role public.person_role, is_owner boolean,
               person_id uuid, is_minor boolean, body_font text, color_pair text)
language sql stable security definer set search_path = '' as $$
  select p.display_name, me.role, me.is_owner, me.person_id, private.is_minor(me.person_id), p.body_font,
         coalesce(p.color_pair, h.color_pair)
  from private.current_person() me
  join public.people p on p.id = me.person_id
  join public.households h on h.id = me.household_id
$$;
comment on function public.my_person() is 'The signed-in caller''s own active, not deleted person: display name, role, whether they are the account owner, their person id, whether they are a child under 18, their own body font and their colour pair (their own, or the household''s until they pick). No row when there is none.';

revoke all on function public.my_person() from public, anon, authenticated;
grant execute on function public.my_person() to authenticated;
