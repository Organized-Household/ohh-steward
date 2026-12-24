-- S5.3 Parent visibility switch with notice (DIP-S5.3 Tests). Invented names only.
-- The switch is the phone's direct column update (D-3): update ... returning parent_visibility,
-- as PostgREST sends it. Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted database).
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'visibility switch tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(30);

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

-- Points request.jwt.claims at the named person (ids looked up before any role switch).
create function pg_temp.claims_for(p_person text) returns void
language plpgsql as $$
declare
  v_user uuid;
begin
  select auth_user_id into v_user from steward.people where id = pg_temp.id(p_person);
  perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
end $$;

-- Runs a statement as the named person under `authenticated`: 'ok:<rows>' or the SQLSTATE.
create function pg_temp.try_as(p_person text, p_sql text) returns text
language plpgsql as $$
declare
  v_rows bigint;
  v_result text;
begin
  perform pg_temp.claims_for(p_person);
  begin
    set local role authenticated;
    execute p_sql;
    get diagnostics v_rows = row_count;
    reset role;
    v_result := 'ok:' || v_rows;
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

-- A count read as the named person under `authenticated`.
create function pg_temp.count_as(p_person text, p_sql text) returns bigint
language plpgsql as $$
declare
  v_count bigint;
begin
  perform pg_temp.claims_for(p_person);
  set local role authenticated;
  execute p_sql into v_count;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v_count;
end $$;


create function pg_temp.budget_of(p_person text) returns uuid
language sql as $$ select id from steward.budgets where owner_person_id = pg_temp.id(p_person) $$;
create function pg_temp.household_budget(p_household text) returns uuid
language sql as $$ select id from steward.budgets where household_id = pg_temp.id(p_household) and kind = 'household' $$;

-- The phone's save, as the named person: 'ok:<rows>' or the SQLSTATE.
create function pg_temp.switch_as(p_person text, p_household text, p_value boolean) returns text
language sql as $$
  select pg_temp.try_as(p_person, format(
    'update steward.households set parent_visibility = %L where id = %L returning parent_visibility', p_value, pg_temp.id(p_household)))
$$;

create function pg_temp.visibility(p_household text) returns boolean
language sql as $$ select parent_visibility from steward.households where id = pg_temp.id(p_household) $$;

-- Whether a budget is in the named person's my_budgets() (the picker's list).
create function pg_temp.lists(p_person text, p_budget uuid) returns boolean
language sql as $$
  select pg_temp.count_as(p_person, format('select count(*) from steward.my_budgets() where id = %L', p_budget)) = 1
$$;

create function pg_temp.unread_as(p_person text) returns bigint
language sql as $$ select pg_temp.count_as(p_person, 'select count(*) from steward.notices where read_at is null') $$;

create function pg_temp.history(p_household text) returns bigint
language sql as $$
  select count(*) from steward.audit_events where household_id = pg_temp.id(p_household) and kind = 'visibility_changed'
$$;

-- Setup ------------------------------------------------------------------------------
select pg_temp.make_household('Oaks', 'Pat');
select pg_temp.add_person('Oaks', 'Sam', 'parent');
select pg_temp.add_person('Oaks', 'Kit', 'child', (current_date - interval '10 years')::date);
select pg_temp.add_person('Oaks', 'Ada', 'other_adult');
select pg_temp.make_household('Elms', 'Eve');

select is(pg_temp.visibility('Oaks'), true, 'parents share by default');
select ok(pg_temp.lists('Sam', pg_temp.budget_of('Pat')) and pg_temp.lists('Pat', pg_temp.budget_of('Sam')),
  'while sharing, each parent''s picker lists the other''s budget');

-- AC1 (TC-5.3-1): the owner turns sharing off; history and notice -----------------------
select is(pg_temp.switch_as('Pat', 'Oaks', false), 'ok:1', 'the owner''s save changes one row and returns it');
select is(pg_temp.visibility('Oaks'), false, 'the setting is off');
select is(pg_temp.unread_as('Sam'), 1::bigint, 'the other parent has one new notice');
select is(pg_temp.unread_as('Pat'), 0::bigint, 'the owner who made the change has none');
select is(pg_temp.unread_as('Kit'), 0::bigint, 'a child has none');
select is(pg_temp.unread_as('Ada'), 0::bigint, 'an other adult has none');
select is(pg_temp.history('Oaks'), 1::bigint, 'the history has one visibility entry');
select is((select actor_person_id from steward.audit_events where household_id = pg_temp.id('Oaks') and kind = 'visibility_changed'),
  pg_temp.id('Pat'), 'the history entry names the owner');

-- AC2 (TC-5.3-2): the pickers change at once ------------------------------------------
select ok(not pg_temp.lists('Sam', pg_temp.budget_of('Pat')), 'the other parent''s picker no longer lists the owner''s budget');
select ok(not pg_temp.lists('Pat', pg_temp.budget_of('Sam')), 'the owner''s picker no longer lists the other parent''s budget');
select ok(pg_temp.lists('Sam', pg_temp.household_budget('Oaks')) and pg_temp.lists('Pat', pg_temp.household_budget('Oaks')),
  'both still have the household budget');
select ok(pg_temp.lists('Sam', pg_temp.budget_of('Kit')) and pg_temp.lists('Sam', pg_temp.budget_of('Sam')),
  'the other parent still has their own and the child''s budget');
select is(pg_temp.count_as('Sam', format('select count(*) from steward.budgets where id = %L', pg_temp.budget_of('Pat'))), 0::bigint,
  'the owner''s budget is not readable to the other parent at all');

-- Turning it back on -------------------------------------------------------------------
select is(pg_temp.switch_as('Pat', 'Oaks', true), 'ok:1', 'the owner turns sharing back on');
select ok(pg_temp.lists('Sam', pg_temp.budget_of('Pat')) and pg_temp.lists('Pat', pg_temp.budget_of('Sam')),
  'both pickers list the other parent''s budget again');
select is(pg_temp.unread_as('Sam'), 2::bigint, 'the other parent gets a second notice');
select is(pg_temp.history('Oaks'), 2::bigint, 'the history has a second entry');
select is(pg_temp.switch_as('Pat', 'Oaks', true), 'ok:1', 'saving the same value again is allowed');
select ok(pg_temp.unread_as('Sam') = 2 and pg_temp.history('Oaks') = 2, 'saving the same value writes no notice and no history');

-- AC3 (TC-5.3-3): nobody else changes it ------------------------------------------------
select is(pg_temp.switch_as('Sam', 'Oaks', false), '42501', 'the other parent''s save is refused');
select is(pg_temp.switch_as('Kit', 'Oaks', false), '42501', 'a child''s save is refused');
select is(pg_temp.switch_as('Ada', 'Oaks', false), '42501', 'an other adult''s save is refused');
select is(pg_temp.switch_as('Eve', 'Oaks', false), 'ok:0', 'another household''s owner reaches no row');
select is(pg_temp.visibility('Oaks'), true, 'the setting is unchanged after every refusal');
select ok(pg_temp.unread_as('Sam') = 2 and pg_temp.history('Oaks') = 2, 'the refusals write no notice and no history');
select is(pg_temp.try_as('Pat', format('update steward.households set name = %L where id = %L', 'Other', pg_temp.id('Oaks'))),
  '42501', 'the owner''s update reaches parent visibility only');
select ok(not has_table_privilege('anon', 'steward.households', 'update'), 'anon cannot update households');
select is(pg_temp.visibility('Elms'), true, 'the other household is untouched');

select * from finish();
rollback;
