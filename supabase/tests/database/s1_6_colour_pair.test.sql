-- S1.6 Colour-pair picker (DIP-S1.6 D-8). Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted
-- database), like the S2.5 access suite. The whole file stops here, which CI reports as a failure.
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'colour pair tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(39);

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

create function pg_temp.pair(p_household text) returns text
language sql as $$ select color_pair from steward.households where id = pg_temp.id(p_household) $$;

-- Runs set_household_color_pair as the named person under `authenticated`: the stored value
-- or the SQLSTATE.
create function pg_temp.set_as(p_person text, p_pair text) returns text
language plpgsql as $$
declare
  v_user uuid;
  v_result text;
begin
  select auth_user_id into v_user from steward.people where id = pg_temp.id(p_person);
  perform set_config('request.jwt.claims', json_build_object('sub', coalesce(v_user, gen_random_uuid()))::text, true);
  begin
    set local role authenticated;
    v_result := coalesce(steward.set_household_color_pair(p_pair), '<null>');
    reset role;
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

-- Ids are looked up before switching role: client roles cannot read t_ids.
-- Reads the colour pair of the named household as the named person: '<none>' when no row is visible.
create function pg_temp.read_as(p_person text, p_household text) returns text
language plpgsql as $$
declare
  v_user uuid;
  v_household uuid := pg_temp.id(p_household);
  v_found boolean;
  v_result text;
begin
  select auth_user_id into v_user from steward.people where id = pg_temp.id(p_person);
  perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
  begin
    set local role authenticated;
    select true, h.color_pair into v_found, v_result
    from steward.households h where h.id = v_household;
    reset role;
  exception when others then
    reset role;
    v_result := sqlstate;
    v_found := true;
  end;
  perform set_config('request.jwt.claims', '', true);
  return case when v_found then v_result else '<none>' end;
end $$;

-- A direct UPDATE of the column as the named person: the SQLSTATE, or 'ok'.
create function pg_temp.update_as(p_person text, p_pair text) returns text
language plpgsql as $$
declare
  v_user uuid;
  v_household uuid := pg_temp.id('a');
  v_result text := 'ok';
begin
  select auth_user_id into v_user from steward.people where id = pg_temp.id(p_person);
  perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
  begin
    set local role authenticated;
    update steward.households set color_pair = p_pair where id = v_household;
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

-- Shape and the check (D-1) -----------------------------------------------------------
select col_type_is('steward', 'households', 'color_pair', 'text', 'color_pair is text');
select col_not_null('steward', 'households', 'color_pair', 'color_pair is never null');
select col_default_is('steward', 'households', 'color_pair', 'evergreen', 'color_pair defaults to evergreen');
select is(pg_temp.pair('a'), 'evergreen', 'a household starts on Evergreen');
select throws_ok($$ update steward.households set color_pair = 'teal' where id = pg_temp.id('a') $$,
  '23514', null, 'the check refuses a name outside the five');
select throws_ok($$ update steward.households set color_pair = 'Plum' where id = pg_temp.id('a') $$,
  '23514', null, 'the check matches names exactly, lower case');

-- Parents change it (D-3) -------------------------------------------------------------
select is(pg_temp.set_as('Avery', 'plum'), 'plum', 'the owner picks Plum');
select is(pg_temp.pair('a'), 'plum', 'Plum is stored');
select is(pg_temp.set_as('Blake', 'lagoon'), 'lagoon', 'a second parent picks Lagoon');
select is(pg_temp.pair('a'), 'lagoon', 'Lagoon is stored');
select is(pg_temp.set_as('Avery', 'harbour'), 'harbour', 'Harbour is accepted');
select is(pg_temp.set_as('Avery', 'midnight'), 'midnight', 'Midnight is accepted');
select is(pg_temp.set_as('Avery', 'evergreen'), 'evergreen', 'Evergreen is accepted');

-- Unknown names and refused callers: nothing changes ------------------------------------
select is(pg_temp.set_as('Avery', 'plum'), 'plum', 'reset to a known pair');
select is(pg_temp.set_as('Avery', 'teal'), '22023', 'an unknown name is refused');
select is(pg_temp.set_as('Avery', 'Harbour'), '22023', 'a name in the wrong case is refused');
select is(pg_temp.set_as('Avery', null), '22023', 'null is refused');
select is(pg_temp.set_as('Avery', ''), '22023', 'an empty name is refused');
select is(pg_temp.set_as('Sam', 'midnight'), '42501', 'a child is refused');
select is(pg_temp.set_as('Jules', 'midnight'), '42501', 'an adult child is refused');
select is(pg_temp.set_as('Casey', 'midnight'), '42501', 'an other adult is refused');
select is(pg_temp.set_as('Rory', 'midnight'), '42501', 'a removed parent is refused');
select is(pg_temp.set_as('nobody', 'midnight'), '42501', 'a signed-in caller with no person is refused');
select is(pg_temp.pair('a'), 'plum', 'the pair is unchanged after the refusals');
select ok(not has_function_privilege('anon', 'steward.set_household_color_pair(text)', 'EXECUTE'),
  'anonymous callers cannot run set_household_color_pair');
select ok(has_function_privilege('authenticated', 'steward.set_household_color_pair(text)', 'EXECUTE')
          and not has_function_privilege('public', 'steward.set_household_color_pair(text)', 'EXECUTE'),
  'execute is granted to signed-in callers, not to everyone');

-- Each parent changes only their own household ----------------------------------------
select is(pg_temp.set_as('Pat', 'harbour'), 'harbour', 'a parent in household b picks Harbour for b');
select is(pg_temp.pair('b'), 'harbour', 'household b is on Harbour');
select is(pg_temp.pair('a'), 'plum', 'household a is unchanged by household b''s parent');

-- No direct update, even for the owner ------------------------------------------------
select is(pg_temp.update_as('Avery', 'midnight'), '42501', 'a direct update of color_pair is refused for the owner');
select is(pg_temp.update_as('Sam', 'midnight'), '42501', 'a direct update of color_pair is refused for a child');
select ok(not has_column_privilege('authenticated', 'steward.households', 'color_pair', 'UPDATE'),
  'signed-in callers have no update privilege on color_pair');
select is(pg_temp.pair('a'), 'plum', 'the pair is unchanged after the direct updates');

-- Every member reads their own household's pair, and only theirs (D-2) -------------------
select is(pg_temp.read_as('Avery', 'a'), 'plum', 'the owner reads the pair');
select is(pg_temp.read_as('Casey', 'a'), 'plum', 'an other adult reads the pair');
select is(pg_temp.read_as('Sam', 'a'), 'plum', 'a child reads the pair a parent picked');
select is(pg_temp.read_as('Jules', 'a'), 'plum', 'an adult child reads the pair');
select is(pg_temp.read_as('Sam', 'b'), '<none>', 'a child does not see household b');
select is(pg_temp.read_as('Pat', 'a'), '<none>', 'household b''s parent does not see household a');

select * from finish();
rollback;
