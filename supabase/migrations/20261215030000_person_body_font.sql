-- S1.7 Font picker (documentation/dips/DIP-S1.7.md, B-1 (a), B-2 (a), B-3 (a)).
-- One-time DDL; no user input. Each person picks their own body font, kept on their person
-- row so it follows them to every phone. They change only their own, through one function;
-- there is no column grant, so the app cannot read or update the column directly.

-- 1. The column (D-2) ----------------------------------------------------------------------
-- The six names are exactly BODY_FONT_NAMES in packages/shared/src/tokens.ts; a shared test
-- reads this file and checks the two lists match.
alter table public.people
  add column body_font text not null default 'inter'
    constraint people_body_font_known
      check (body_font in ('inter', 'roboto', 'open_sans', 'lato', 'nunito', 'atkinson'));
comment on column public.people.body_font is
  'The person''s own body font, one of the six S1.7 fonts; Inter by default. Read through my_person() and changed only through set_my_body_font().';

-- 2. The caller changes their own (D-2) ----------------------------------------------------
-- current_person() is the caller's active, not deleted person, and it obeys S3.7's
-- session rules (no access while a temporary password stands or after a session cutoff).
create function public.set_my_body_font(p_font text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_person uuid;
  v_stored text;
begin
  select me.person_id into v_person from private.current_person() me;
  if v_person is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_font is null or p_font not in ('inter', 'roboto', 'open_sans', 'lato', 'nunito', 'atkinson') then
    raise exception 'body_font_unknown' using errcode = '22023';
  end if;
  update public.people p
     set body_font = p_font
   where p.id = v_person
  returning p.body_font into v_stored;
  return v_stored;
end $$;
comment on function public.set_my_body_font(text) is
  'Sets the caller''s own body font and returns what was stored. Any signed-in active person, for their own row only: not_allowed (42501) with no person; body_font_unknown (22023) for a name outside the six fonts.';

revoke all on function public.set_my_body_font(text) from public, anon, authenticated;
grant execute on function public.set_my_body_font(text) to authenticated;

-- 3. my_person() returns it (D-2) -----------------------------------------------------------
-- Same body, rules and grants as 20261214215000_people_minor_reads.sql, plus body_font.
drop function public.my_person();
create function public.my_person()
returns table (display_name text, role public.person_role, is_owner boolean,
               person_id uuid, is_minor boolean, body_font text)
language sql stable security definer set search_path = '' as $$
  select p.display_name, me.role, me.is_owner, me.person_id, private.is_minor(me.person_id), p.body_font
  from private.current_person() me
  join public.people p on p.id = me.person_id
$$;
comment on function public.my_person() is 'The signed-in caller''s own active, not deleted person: display name, role, whether they are the account owner, their person id, whether they are a child under 18 and their own body font. No row when there is none.';

revoke all on function public.my_person() from public, anon, authenticated;
grant execute on function public.my_person() to authenticated;
