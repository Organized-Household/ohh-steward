-- S3.3 Session rules: each person's idle timeout (DIP-S3.3 §6).
-- TC-3.3-3 and TC-3.3-4 at the database. Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

select plan(25);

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
select pg_temp.add_person('a', 'Blake', 'parent');
select pg_temp.add_person('a', 'Sam', 'child', (current_date - interval '11 years')::date);
select pg_temp.make_household('b', 'Pat');

-- Shape ------------------------------------------------------------------------------
select col_type_is('steward', 'people', 'idle_timeout_minutes', 'smallint', 'idle_timeout_minutes is smallint');
select col_not_null('steward', 'people', 'idle_timeout_minutes', 'idle_timeout_minutes is required');
select col_default_is('steward', 'people', 'idle_timeout_minutes', '30', 'default is 30 minutes (PIB FC-07)');
select is(pg_temp.minutes('Sam'), 30::smallint, 'a new person starts at 30 minutes');

-- TC-3.3-3: each person changes their own value only ---------------------------------
select is(pg_temp.read_as('Blake'), '30', 'Blake reads his own 30');
select is(pg_temp.set_as('Blake', 45), '45', 'Blake sets 45');
select is(pg_temp.minutes('Blake'), 45::smallint, 'Blake''s row holds 45');
select is(pg_temp.read_as('Blake'), '45', 'Blake reads 45 back');
select is(pg_temp.minutes('Avery'), 30::smallint, 'Avery in the same household keeps 30');
select is(pg_temp.minutes('Sam'), 30::smallint, 'Sam keeps 30');
select is(pg_temp.minutes('Pat'), 30::smallint, 'Pat in another household keeps 30');
select is(pg_temp.set_as('Sam', 10), '10', 'a child sets their own value');
select is(pg_temp.minutes('Blake'), 45::smallint, 'Sam''s change leaves Blake at 45');
select is(pg_temp.set_as('Avery', 5), '5', 'the lowest value, 5, is accepted');
select is(pg_temp.set_as('Pat', 240), '240', 'the highest value, 240, is accepted');

-- TC-3.3-4: values outside the limits are refused, nothing changes ---------------------
select is(pg_temp.set_as('Blake', 4), '22023', '4 minutes is refused');
select is(pg_temp.set_as('Blake', 241), '22023', '241 minutes is refused');
select is(pg_temp.set_as('Blake', -1), '22023', 'a negative value is refused (0 = never since STEW-183, tested there)');
select is(pg_temp.set_as('Blake', null), '22023', 'no value is refused');
select is(pg_temp.minutes('Blake'), 45::smallint, 'Blake still has 45 after the refusals');
select throws_ok(
  $$ update steward.people set idle_timeout_minutes = 300 where id = pg_temp.id('Blake') $$,
  '23514', null, 'the database CHECK refuses 300 even without the function');

-- Access: no direct column access, no access for others ------------------------------
select ok(not has_column_privilege('authenticated', 'steward.people', 'idle_timeout_minutes', 'UPDATE'),
  'signed-in callers cannot update the column directly');
select ok(not has_column_privilege('authenticated', 'steward.people', 'idle_timeout_minutes', 'SELECT'),
  'signed-in callers cannot read the column directly');
select ok(not has_function_privilege('anon', 'steward.set_my_idle_timeout(integer)', 'EXECUTE'),
  'anonymous callers cannot run set_my_idle_timeout');

-- A signed-in caller with no person row is refused.
create function pg_temp.set_as_stranger(p_minutes integer) returns text
language plpgsql as $$
declare
  v_result text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid())::text, true);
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
select is(pg_temp.set_as_stranger(20), '42501', 'a caller with no person cannot set a value');

select * from finish();
rollback;
