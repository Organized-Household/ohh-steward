-- STEW-183: 0 minutes = never sign me out (DIP-STEW-183 D-1, D-5).
-- At the database. Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

select plan(8);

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

create function pg_temp.minutes(p_person text) returns smallint
language sql as $$ select idle_timeout_minutes from steward.people where id = pg_temp.id(p_person) $$;

-- Runs set_my_idle_timeout as the named person under `authenticated`: the value or the SQLSTATE.
create function pg_temp.set_as(p_person text, p_minutes integer) returns text
language plpgsql as $$
declare
  v_user uuid;
  v_result text;
begin
  select auth_user_id into v_user from steward.people where id = pg_temp.id(p_person);
  perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
  begin
    set local role authenticated;
    v_result := steward.set_my_idle_timeout(p_minutes)::text;
    reset role;
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

create function pg_temp.read_as(p_person text) returns text
language plpgsql as $$
declare
  v_user uuid;
  v_result text;
begin
  select auth_user_id into v_user from steward.people where id = pg_temp.id(p_person);
  perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
  begin
    set local role authenticated;
    v_result := steward.my_idle_timeout()::text;
    reset role;
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

-- Setup: household a with parent Avery (owner), parent Blake and child Sam (11);
-- household b with parent Pat. Invented names.
select pg_temp.make_household('a', 'Avery');
select pg_temp.add_person('a', 'Sam', 'child', (current_date - interval '11 years')::date);
select pg_temp.make_household('b', 'Pat');

select is(pg_temp.set_as('Avery', 0), '0', 'an adult sets 0 (never)');
select is(pg_temp.minutes('Avery'), 0::smallint, 'Avery''s row holds 0');
select is(pg_temp.read_as('Avery'), '0', 'Avery reads 0 back');
select is(pg_temp.set_as('Sam', 0), '0', 'a child sets 0 too (owner, Dec 21)');
select is(pg_temp.minutes('Pat'), 30::smallint, 'another household keeps 30');
select is(pg_temp.set_as('Pat', 4), '22023', '1 to 4 minutes is still refused');
select throws_ok(
  $$ update steward.people set idle_timeout_minutes = 3 where id = pg_temp.id('Pat') $$,
  '23514', null, 'the table refuses 3 minutes');
select is(pg_temp.set_as('Avery', 30), '30', 'back from 0 to a number of minutes');

select * from finish();
rollback;
