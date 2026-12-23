-- UX2 Family nickname (DIP-UX2 Tests). Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted
-- database), like the S2.5 access suite. The whole file stops here, which CI reports as a failure.
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'nickname tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(38);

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

create function pg_temp.nickname(p_household text) returns text
language sql as $$ select nickname from steward.households where id = pg_temp.id(p_household) $$;

-- Runs set_household_nickname as the named person under `authenticated`: the stored value
-- ('<null>' for null) or the SQLSTATE.
create function pg_temp.set_as(p_person text, p_nickname text) returns text
language plpgsql as $$
declare
  v_user uuid;
  v_result text;
begin
  select auth_user_id into v_user from steward.people where id = pg_temp.id(p_person);
  perform set_config('request.jwt.claims', json_build_object('sub', coalesce(v_user, gen_random_uuid()))::text, true);
  begin
    set local role authenticated;
    v_result := coalesce(steward.set_household_nickname(p_nickname), '<null>');
    reset role;
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

-- Ids are looked up before switching role: client roles cannot read t_ids.
-- Reads the nickname of the named household as the named person: '<none>' when no row is
-- visible, '<null>' for a visible row with no nickname.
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
    select true, coalesce(h.nickname, '<null>') into v_found, v_result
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
create function pg_temp.update_as(p_person text, p_nickname text) returns text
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
    update steward.households set nickname = p_nickname where id = v_household;
    reset role;
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

-- Setup: household a with parent Avery (owner), parent Blake, other adult Casey, child Sam
-- (11) and removed parent Rory; household b with parent Pat. Invented names.
select pg_temp.make_household('a', 'Avery');
-- Rory is removed before the second parent joins: a family has at most 2 active parents (STEW-161).
select pg_temp.add_person('a', 'Rory', 'parent');
update steward.people set status = 'removed' where id = pg_temp.id('Rory');
select pg_temp.add_person('a', 'Blake', 'parent');
select pg_temp.add_person('a', 'Casey', 'other_adult');
select pg_temp.add_person('a', 'Sam', 'child', (current_date - interval '11 years')::date);
select pg_temp.make_household('b', 'Pat');

-- Shape and the check (D-1) -----------------------------------------------------------
select col_type_is('steward', 'households', 'nickname', 'text', 'nickname is text');
select col_is_null('steward', 'households', 'nickname', 'nickname may be null');
select is(pg_temp.nickname('a'), null, 'a household starts with no nickname');
select throws_ok($$ update steward.households set nickname = '' where id = pg_temp.id('a') $$,
  '23514', null, 'the check refuses an empty nickname');
select throws_ok($$ update steward.households set nickname = '   ' where id = pg_temp.id('a') $$,
  '23514', null, 'the check refuses a blank nickname');
select throws_ok($$ update steward.households set nickname = repeat('x', 41) where id = pg_temp.id('a') $$,
  '23514', null, 'the check refuses 41 characters');
select throws_ok($$ update steward.households set nickname = ' Saving Punzalans' where id = pg_temp.id('a') $$,
  '23514', null, 'the check refuses an untrimmed nickname');
select lives_ok($$ update steward.households set nickname = repeat('x', 40) where id = pg_temp.id('a') $$,
  'the check accepts 40 characters');
update steward.households set nickname = null where id = pg_temp.id('a');

-- Parents set and clear it (D-3) ------------------------------------------------------
select is(pg_temp.set_as('Avery', '  Saving Punzalans  '), 'Saving Punzalans', 'the owner sets a nickname, trimmed');
select is(pg_temp.nickname('a'), 'Saving Punzalans', 'the stored nickname is trimmed');
select is(pg_temp.set_as('Blake', 'Saving Monsters'), 'Saving Monsters', 'a second parent changes it');
select is(pg_temp.nickname('a'), 'Saving Monsters', 'the second parent''s nickname is stored');
select is(pg_temp.set_as('Blake', '   '), '<null>', 'a blank value clears it');
select is(pg_temp.nickname('a'), null, 'cleared to null by a blank value');
select is(pg_temp.set_as('Avery', 'Saving Punzalans'), 'Saving Punzalans', 'the owner sets it again');
select is(pg_temp.set_as('Avery', null), '<null>', 'null clears it');
select is(pg_temp.nickname('a'), null, 'cleared to null by null');
select is(pg_temp.set_as('Avery', repeat('y', 40)), repeat('y', 40), '40 characters is accepted');

-- Too long, and refused callers: nothing changes ---------------------------------------
select is(pg_temp.set_as('Avery', 'Saving Punzalans'), 'Saving Punzalans', 'reset to a known value');
select is(pg_temp.set_as('Avery', repeat('z', 41)), '22023', '41 characters is refused');
select is(pg_temp.set_as('Sam', 'Kid Rules'), '42501', 'a child is refused');
select is(pg_temp.set_as('Casey', 'Adults Only'), '42501', 'an other adult is refused');
select is(pg_temp.set_as('Rory', 'Gone'), '42501', 'a removed parent is refused');
select is(pg_temp.set_as('nobody', 'Stranger'), '42501', 'a signed-in caller with no person is refused');
select is(pg_temp.nickname('a'), 'Saving Punzalans', 'the nickname is unchanged after the refusals');
select ok(not has_function_privilege('anon', 'steward.set_household_nickname(text)', 'EXECUTE'),
  'anonymous callers cannot run set_household_nickname');
select ok(has_function_privilege('authenticated', 'steward.set_household_nickname(text)', 'EXECUTE')
          and not has_function_privilege('public', 'steward.set_household_nickname(text)', 'EXECUTE'),
  'execute is granted to signed-in callers, not to everyone');

-- Each parent changes only their own household ----------------------------------------
select is(pg_temp.set_as('Pat', 'Team B'), 'Team B', 'a parent in household b sets b''s nickname');
select is(pg_temp.nickname('a'), 'Saving Punzalans', 'household a is unchanged by household b''s parent');

-- No direct update, even for the owner ------------------------------------------------
select is(pg_temp.update_as('Avery', 'Direct'), '42501', 'a direct update of nickname is refused for the owner');
select ok(not has_column_privilege('authenticated', 'steward.households', 'nickname', 'UPDATE'),
  'signed-in callers have no update privilege on nickname');

-- Every member reads their own household's nickname, and only theirs (D-2) ---------------
select is(pg_temp.read_as('Avery', 'a'), 'Saving Punzalans', 'the owner reads the nickname');
select is(pg_temp.read_as('Blake', 'a'), 'Saving Punzalans', 'a parent reads the nickname');
select is(pg_temp.read_as('Casey', 'a'), 'Saving Punzalans', 'an other adult reads the nickname');
select is(pg_temp.read_as('Sam', 'a'), 'Saving Punzalans', 'a child reads the nickname');
select is(pg_temp.read_as('Sam', 'b'), '<none>', 'a child does not see household b');
select is(pg_temp.read_as('Avery', 'b'), '<none>', 'the owner does not see household b');

-- The function's shape ---------------------------------------------------------------
select ok((select prosecdef and proconfig = array['search_path=""']
           from pg_proc where oid = 'steward.set_household_nickname(text)'::regprocedure),
  'set_household_nickname is security definer with an empty search path');

select * from finish();
rollback;
