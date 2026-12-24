-- S1.7 Font picker (DIP-S1.7 D-8). Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted
-- database), like the S2.5 access suite. The whole file stops here, which CI reports as a failure.
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'body font tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(41);

-- Helpers ---------------------------------------------------------------------------
create temporary table t_ids (name text primary key, id uuid);

create function pg_temp.id(p_name text) returns uuid
language sql as $$ select id from t_ids where name = p_name $$;

create function pg_temp.make_household(p_name text, p_owner text) returns uuid
language plpgsql as $$
declare
  v_household uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email)
    values (v_user, 'authenticated', 'authenticated', v_user::text || '@example.invalid');
  set constraints all deferred;
  insert into steward.households (id, name, owner_person_id, time_zone)
    values (v_household, p_name, v_owner, 'America/Toronto');
  insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type)
    values (v_owner, v_household, v_user, p_owner, 'parent', 'email');
  set constraints all immediate;
  insert into t_ids values (p_name, v_household), (p_owner, v_owner);
  return v_household;
end $$;

create function pg_temp.add_person(p_household text, p_name text, p_role steward.person_role,
                                   p_birth date default null) returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email)
    values (v_user, 'authenticated', 'authenticated', v_user::text || '@example.invalid');
  insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type, birth_month)
    values (v_id, pg_temp.id(p_household), v_user, p_name, p_role, 'email', date_trunc('month', p_birth)::date);
  insert into t_ids values (p_name, v_id);
  return v_id;
end $$;

create function pg_temp.font(p_person text) returns text
language sql as $$ select body_font from steward.people where id = pg_temp.id(p_person) $$;

-- Runs set_my_body_font as the named person under `authenticated`: the stored value or the SQLSTATE.
create function pg_temp.set_as(p_person text, p_font text) returns text
language plpgsql as $$
declare
  v_user uuid;
  v_result text;
begin
  select auth_user_id into v_user from steward.people where id = pg_temp.id(p_person);
  perform set_config('request.jwt.claims', json_build_object('sub', coalesce(v_user, gen_random_uuid()))::text, true);
  begin
    set local role authenticated;
    v_result := coalesce(steward.set_my_body_font(p_font), '<null>');
    reset role;
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

-- my_person() as the named person: their body font, '<none>' for no row, or the SQLSTATE.
create function pg_temp.my_font_as(p_person text) returns text
language plpgsql as $$
declare
  v_user uuid;
  v_count integer;
  v_result text;
begin
  select auth_user_id into v_user from steward.people where id = pg_temp.id(p_person);
  perform set_config('request.jwt.claims', json_build_object('sub', coalesce(v_user, gen_random_uuid()))::text, true);
  begin
    set local role authenticated;
    select count(*), max(m.body_font) into v_count, v_result from steward.my_person() m;
    reset role;
  exception when others then
    reset role;
    v_count := 1;
    v_result := sqlstate;
  end;
  perform set_config('request.jwt.claims', '', true);
  return case when v_count = 0 then '<none>' else v_result end;
end $$;

-- A direct UPDATE or SELECT of the column as the named person: the SQLSTATE, or 'ok'.
create function pg_temp.direct_as(p_person text, p_update boolean) returns text
language plpgsql as $$
declare
  v_user uuid;
  v_id uuid := pg_temp.id(p_person);
  v_value text;
  v_result text := 'ok';
begin
  select auth_user_id into v_user from steward.people where id = v_id;
  perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
  begin
    set local role authenticated;
    if p_update then
      update steward.people set body_font = 'lato' where id = v_id;
    else
      select p.body_font into v_value from steward.people p where p.id = v_id;
    end if;
    reset role;
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

-- Setup: household a with parent Avery (owner), parent Blake, other adult Casey, child Sam
-- (11), adult child Jules (19) and removed parent Rory; household b with parent Pat.
-- Invented names. The fixture calls print nothing TAP could count.
do $$
begin
  perform pg_temp.make_household('a', 'Avery');
  -- Rory is removed before the second parent joins: a family has at most 2 active parents (STEW-161).
  perform pg_temp.add_person('a', 'Rory', 'parent');
  update steward.people set status = 'removed' where id = pg_temp.id('Rory');
  perform pg_temp.add_person('a', 'Blake', 'parent');
  perform pg_temp.add_person('a', 'Casey', 'other_adult');
  perform pg_temp.add_person('a', 'Sam', 'child', (current_date - interval '11 years')::date);
  perform pg_temp.add_person('a', 'Jules', 'child', (current_date - interval '19 years')::date);
  perform pg_temp.make_household('b', 'Pat');
end $$;

-- Shape and the check (D-2) -----------------------------------------------------------
select col_type_is('steward', 'people', 'body_font', 'text', 'body_font is text');
select col_not_null('steward', 'people', 'body_font', 'body_font is never null');
select col_default_is('steward', 'people', 'body_font', 'inter', 'body_font defaults to inter');
select is(pg_temp.font('Avery'), 'inter', 'an existing person starts on Inter');
select throws_ok($$ update steward.people set body_font = 'comic' where id = pg_temp.id('Avery') $$,
  '23514', null, 'the check refuses a name outside the six');
select throws_ok($$ update steward.people set body_font = 'Lato' where id = pg_temp.id('Avery') $$,
  '23514', null, 'the check matches names exactly, lower case');

-- Everyone changes their own (B-1 (a)) ---------------------------------------------------
select is(pg_temp.set_as('Avery', 'atkinson'), 'atkinson', 'the owner picks Atkinson');
select is(pg_temp.font('Avery'), 'atkinson', 'Atkinson is stored for the owner');
select is(pg_temp.set_as('Blake', 'roboto'), 'roboto', 'a second parent picks Roboto');
select is(pg_temp.set_as('Casey', 'open_sans'), 'open_sans', 'an other adult picks Open Sans');
select is(pg_temp.set_as('Sam', 'nunito'), 'nunito', 'a child picks Nunito');
select is(pg_temp.set_as('Jules', 'lato'), 'lato', 'an adult child picks Lato');
select is(pg_temp.set_as('Pat', 'inter'), 'inter', 'a parent in household b keeps Inter');
select is(pg_temp.font('Blake'), 'roboto', 'Roboto is stored for Blake');
select is(pg_temp.font('Casey'), 'open_sans', 'Open Sans is stored for Casey');
select is(pg_temp.font('Sam'), 'nunito', 'Nunito is stored for Sam');
select is(pg_temp.font('Jules'), 'lato', 'Lato is stored for Jules');
select is(pg_temp.font('Avery'), 'atkinson', 'the others'' choices left the owner on Atkinson');
select is(pg_temp.font('Pat'), 'inter', 'household b is unchanged by household a');

-- Unknown names and refused callers: nothing changes ------------------------------------
select is(pg_temp.set_as('Avery', 'comic'), '22023', 'an unknown name is refused');
select is(pg_temp.set_as('Avery', 'Roboto'), '22023', 'a name in the wrong case is refused');
select is(pg_temp.set_as('Avery', null), '22023', 'null is refused');
select is(pg_temp.set_as('Avery', ''), '22023', 'an empty name is refused');
select is(pg_temp.set_as('Rory', 'roboto'), '42501', 'a removed person is refused');
select is(pg_temp.set_as('nobody', 'roboto'), '42501', 'a signed-in caller with no person is refused');
select is(pg_temp.font('Avery'), 'atkinson', 'the owner''s font is unchanged after the refusals');
select is(pg_temp.font('Rory'), 'inter', 'the removed person''s font is unchanged');
select ok(not has_function_privilege('anon', 'steward.set_my_body_font(text)', 'EXECUTE'),
  'anonymous callers cannot run set_my_body_font');
select ok(has_function_privilege('authenticated', 'steward.set_my_body_font(text)', 'EXECUTE')
          and not has_function_privilege('public', 'steward.set_my_body_font(text)', 'EXECUTE'),
  'execute on set_my_body_font is granted to signed-in callers, not to everyone');

-- No direct update or read of the column ----------------------------------------------
select is(pg_temp.direct_as('Avery', true), '42501', 'a direct update of body_font is refused');
select is(pg_temp.direct_as('Avery', false), '42501', 'a direct read of body_font is refused');
select ok(not has_column_privilege('authenticated', 'steward.people', 'body_font', 'UPDATE')
          and not has_column_privilege('authenticated', 'steward.people', 'body_font', 'SELECT'),
  'signed-in callers have no column privilege on body_font');
select is(pg_temp.font('Avery'), 'atkinson', 'the font is unchanged after the direct update');

-- my_person() returns the caller's own font (build note 1) ---------------------------------
select is(pg_temp.my_font_as('Avery'), 'atkinson', 'my_person gives the owner their own font');
select is(pg_temp.my_font_as('Sam'), 'nunito', 'my_person gives the child their own font');
select is(pg_temp.my_font_as('Rory'), '<none>', 'my_person gives a removed person no row');
select ok(not has_function_privilege('anon', 'steward.my_person()', 'EXECUTE')
          and not has_function_privilege('public', 'steward.my_person()', 'EXECUTE')
          and has_function_privilege('authenticated', 'steward.my_person()', 'EXECUTE'),
  'my_person keeps its grants: signed-in callers only');
select is(pg_get_function_result('steward.my_person()'::regprocedure),
  'TABLE(display_name text, role person_role, is_owner boolean, person_id uuid, is_minor boolean, body_font text, color_pair text)',
  'my_person keeps its earlier columns and body_font, with color_pair after it (STEW-144)');

-- S3.7: a temporary password stands, so the session counts for nothing ---------------------
insert into private.temporary_passwords (person_id, set_by) values (pg_temp.id('Casey'), pg_temp.id('Avery'));
select is(pg_temp.my_font_as('Casey'), '<none>', 'my_person gives no row while a temporary password stands');
select is(pg_temp.set_as('Casey', 'nunito'), '42501', 'set_my_body_font is refused while a temporary password stands');
select is(pg_temp.font('Casey'), 'open_sans', 'Casey''s font is unchanged');

select * from finish();
rollback;
