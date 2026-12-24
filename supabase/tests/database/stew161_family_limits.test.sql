-- STEW-161 Family limits: up to 7 people, at most 2 parents and 5 children or other adults, and
-- 8 budgets (DIP-STEW-161, approved Dec 16: B-1 (a), B-2 (a)). Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'family limit tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(34);

-- Helpers ---------------------------------------------------------------------------
create temporary table t_ids (name text primary key, id uuid);
create temporary table t_tokens (name text primary key, invite_id uuid, token text);

create function pg_temp.id(p_name text) returns uuid
language sql as $$ select id from t_ids where name = p_name $$;

create function pg_temp.new_user(p_email text default null) returns uuid
language plpgsql as $$
declare
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email)
    values (v_user, 'authenticated', 'authenticated', coalesce(p_email, v_user::text || '@example.invalid'));
  return v_user;
end $$;

create function pg_temp.make_household(p_name text, p_owner text,
                                       p_plan steward.plan_kind default 'family') returns uuid
language plpgsql as $$
declare
  v_household uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
begin
  set constraints all deferred;
  insert into steward.households (id, name, owner_person_id, time_zone, plan)
    values (v_household, p_name, v_owner, 'America/Toronto', p_plan);
  insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type)
    values (v_owner, v_household, pg_temp.new_user(), p_owner, 'parent', 'email');
  set constraints all immediate;
  insert into t_ids values (p_name, v_household), (p_owner, v_owner);
  return v_household;
end $$;

create function pg_temp.add_person(p_household text, p_name text, p_role steward.person_role,
                                   p_birth date default null, p_email text default null) returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type, birth_month)
    values (v_id, pg_temp.id(p_household), pg_temp.new_user(p_email), p_name, p_role, 'email', date_trunc('month', p_birth)::date);
  insert into t_ids values (p_name, v_id);
  return v_id;
end $$;

-- The SQLSTATE and message of a setup-level statement, or 'ok'.
create function pg_temp.state_of(p_sql text) returns text
language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate || ':' || sqlerrm;
end $$;

create function pg_temp.today() returns date
language sql as $$ select (now() at time zone 'America/Toronto')::date $$;

-- Runs a query that returns one value as the named person under `authenticated` (or as
-- service_role when p_person is null): the value as text, or 'error:<sqlstate>:<message>[:<hint>]'.
create function pg_temp.call_as(p_person text, p_sql text) returns text
language plpgsql as $$
declare
  v_user uuid;
  v_result text;
  v_hint text;
begin
  if p_person is not null then
    select auth_user_id into v_user from steward.people where id = pg_temp.id(p_person);
    perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
  end if;
  begin
    if p_person is null then
      set local role service_role;
    else
      set local role authenticated;
    end if;
    execute p_sql into v_result;
    reset role;
  exception when others then
    reset role;
    get stacked diagnostics v_hint = pg_exception_hint;
    v_result := 'error:' || sqlstate || ':' || sqlerrm || coalesce(nullif(':' || v_hint, ':'), '');
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

-- create_invite as the named person; keeps the invite id and token under p_key. Returns 'ok'
-- or the error.
create function pg_temp.invite(p_person text, p_name text, p_role text, p_birth date, p_email text,
                               p_key text default null) returns text
language plpgsql as $$
declare
  v_result text := pg_temp.call_as(p_person, format(
    'select i.invite_id::text || '' '' || i.token from steward.create_invite(%L, %L::steward.person_role, %L::integer, %L::integer, %L) i',
    p_name, p_role, extract(year from p_birth)::int, extract(month from p_birth)::int, p_email));
begin
  if v_result ~ '^error:' then
    return v_result;
  end if;
  if p_key is not null then
    delete from t_tokens where name = p_key;
    insert into t_tokens values (p_key, split_part(v_result, ' ', 1)::uuid, split_part(v_result, ' ', 2));
  end if;
  return 'ok';
end $$;


-- Adds a person as the test owner (the people_limit trigger runs): 'ok' or 'sqlstate:message:hint'.
create function pg_temp.try_add(p_household text, p_name text, p_role steward.person_role) returns text
language plpgsql as $$
declare
  v_hint text;
begin
  perform pg_temp.add_person(p_household, p_name, p_role,
                             case when p_role = 'child' then date '2015-06-01' end);
  return 'ok';
exception when others then
  get stacked diagnostics v_hint = pg_exception_hint;
  return sqlstate || ':' || sqlerrm || ':' || coalesce(v_hint, '');
end $$;

-- Runs a statement as the test owner: 'ok' or 'sqlstate:message:hint'.
create function pg_temp.try_sql(p_sql text) returns text
language plpgsql as $$
declare
  v_hint text;
begin
  execute p_sql;
  return 'ok';
exception when others then
  get stacked diagnostics v_hint = pg_exception_hint;
  return sqlstate || ':' || sqlerrm || ':' || coalesce(v_hint, '');
end $$;

create function pg_temp.live_budgets(p_household text) returns integer
language sql as $$
  select count(*)::int from steward.budgets
  where household_id = pg_temp.id(p_household) and archived_at is null and deleted_at is null
$$;

-- 1. The check -----------------------------------------------------------------------------
select has_function('private', 'check_places', array['uuid', 'person_role', 'uuid'], 'check_places takes the role');
select hasnt_function('private', 'check_places', array['uuid', 'uuid'], 'the old two-argument check is gone');

-- 2. Oak: 2 parents and 5 children is a full family ------------------------------------------
select pg_temp.make_household('Oak', 'Ann');
select is(pg_temp.try_add('Oak', 'Ben', 'parent'), 'ok', 'a second parent joins');
select is(pg_temp.try_add('Oak', 'Pia', 'parent'), 'P0001:limit_reached:A family can have 2 parents',
          'a third parent is refused');
select is(pg_temp.try_add('Oak', 'Cy1', 'child') || pg_temp.try_add('Oak', 'Cy2', 'child') ||
          pg_temp.try_add('Oak', 'Cy3', 'child') || pg_temp.try_add('Oak', 'Cy4', 'child'),
          'okokokok', 'four children join');
select is(pg_temp.try_add('Oak', 'Cy5', 'child'), 'ok', 'a fifth child is the seventh person');
select is((select count(*)::int from steward.people where household_id = pg_temp.id('Oak') and status = 'active'), 7,
          'Oak has 7 people');
select is(pg_temp.try_add('Oak', 'Cy6', 'child'), 'P0001:limit_reached:A family can have 5 children',
          'a sixth child is refused');
select is(pg_temp.try_add('Oak', 'Ola', 'other_adult'), 'P0001:limit_reached:All 7 places are used',
          'an eighth person is refused');

-- 3. Budgets: 8 live, the 9th refused --------------------------------------------------------
select is(pg_temp.live_budgets('Oak'), 8, 'a full family has 8 live budgets: 7 personal and the household budget');
update steward.people set status = 'removed' where id = pg_temp.id('Cy5');
select is(pg_temp.try_add('Oak', 'Ola', 'other_adult'), 'ok', 'after a removal an other adult takes the seventh place');
select is(pg_temp.live_budgets('Oak'), 8, 'Oak has 8 live budgets again');
select is(pg_temp.try_sql(format('update steward.budgets set archived_at = null where owner_person_id = %L', pg_temp.id('Cy5'))),
          'P0001:limit_reached:All 8 budgets are used', 'a 9th live budget is refused');
select is(pg_temp.try_sql(format('update steward.people set status = %L where id = %L', 'active', pg_temp.id('Cy5'))),
          'P0001:limit_reached:A family can have 5 children', 'bringing back a sixth child is refused');

-- 4. Elm: parent limits on every way in, and open invites count -----------------------------
select pg_temp.make_household('Elm', 'Eve');
select pg_temp.add_person('Elm', 'Fin', 'parent');
select is(pg_temp.invite('Eve', 'Gus', 'parent', null, 'gus@example.invalid'),
          'error:P0001:limit_reached:A family can have 2 parents', 'inviting a third parent is refused');
select is(pg_temp.call_as('Eve', $$ select steward.prepare_add_adult('Gus', 'parent', 'gus_elm')::text $$),
          'error:P0001:limit_reached:A family can have 2 parents', 'making a login for a third parent is refused');
select ok(pg_temp.call_as('Eve', $$ select steward.prepare_add_adult('Gus', 'other_adult', 'gus_elm')::text $$) !~ '^error:',
          'a login for an other adult is still allowed');
update steward.people set status = 'removed' where id = pg_temp.id('Fin');
select is(pg_temp.invite('Eve', 'Gus', 'parent', null, 'gus@example.invalid'), 'ok',
          'with one parent left, a second parent can be invited');
select is(pg_temp.try_sql(format('update steward.people set status = %L where id = %L', 'active', pg_temp.id('Fin'))),
          'P0001:limit_reached:A family can have 2 parents',
          'bringing back a removed parent is refused while an open parent invite holds the place');
select pg_temp.add_person('Elm', 'Hy1', 'child', date '2014-04-01');
select pg_temp.add_person('Elm', 'Hy2', 'child', date '2015-04-01');
select pg_temp.add_person('Elm', 'Hy3', 'child', date '2016-04-01');
select pg_temp.add_person('Elm', 'Hy4', 'child', date '2017-04-01');
select is(pg_temp.invite('Eve', 'Jo', 'other_adult', null, 'jo@example.invalid'), 'ok',
          'an other adult is invited as the fifth child or other adult');
select is(private.places_used(pg_temp.id('Elm')), 7, 'Elm uses 7 places: 5 people and 2 open invites');
select is(pg_temp.try_add('Elm', 'Hy5', 'child'), 'P0001:limit_reached:A family can have 5 children',
          'an open invite counts toward the 5 children or other adults');
select is(pg_temp.call_as('Eve', $$ select steward.prepare_add_child('Hy5', 2018, 4, 'none', null)::text $$),
          'error:P0001:limit_reached:A family can have 5 children', 'adding a child login is refused too');

-- 5. Pine: a family that already has 3 parents keeps working (B-2 (a)) ----------------------
select pg_temp.make_household('Pine', 'Kim');
select pg_temp.add_person('Pine', 'Lou', 'parent');
alter table steward.people disable trigger people_limit;
select pg_temp.add_person('Pine', 'Max', 'parent');
alter table steward.people enable trigger people_limit;
select is(pg_temp.call_as('Max', $$ select count(*)::text from steward.people $$), '3',
          'the third parent still signs in and reads the household');
select is(pg_temp.call_as('Kim', $$ select count(*)::text from steward.budgets where kind = 'household' $$), '1',
          'the owner still reads the household budget');
select is(pg_temp.try_add('Pine', 'Ned', 'child'), 'ok', 'the family can still add a child');
select is(pg_temp.try_add('Pine', 'Oz', 'parent'), 'P0001:limit_reached:A family can have 2 parents',
          'but cannot add a fourth parent');

-- 5b. Role changes are checked too ------------------------------------------------------------
-- Oak now has Ann and Ben (parents), Cy1-Cy4 (children) and Ola (other adult): 7 people.
select is(pg_temp.try_sql(format('update steward.people set role = %L where id = %L', 'parent', pg_temp.id('Ola'))),
          'P0001:limit_reached:A family can have 2 parents', 'an other adult cannot be made a third parent');
select is(pg_temp.try_sql(format('update steward.people set role = %L where id = %L', 'other_adult', pg_temp.id('Ben'))),
          'P0001:limit_reached:All 7 places are used', 'a parent cannot be made a sixth child or other adult');
select is(pg_temp.call_as('Ann', format('select steward.hand_off_owner(%L)::text', pg_temp.id('Ben'))), '',
          'handing off the owner role in a full family still works');
select is((select owner_person_id from steward.households where id = pg_temp.id('Oak')), pg_temp.id('Ben'),
          'Ben is now the owner');
-- Pine has 3 parents from before STEW-161 (Kim, Lou, Max) and Ned.
select is(pg_temp.try_sql(format('update steward.people set role = %L where id = %L', 'other_adult', pg_temp.id('Max'))),
          'ok', 'a role change within the limits still works');
select is(pg_temp.try_sql(format('update steward.people set role = %L where id = %L', 'parent', pg_temp.id('Max'))),
          'P0001:limit_reached:A family can have 2 parents', 'and the change cannot be undone once 2 parents are active');

-- 6. Individual is unchanged --------------------------------------------------------------
select pg_temp.make_household('Yew', 'Zed', 'individual');
select is(pg_temp.try_add('Yew', 'Zoe', 'child'), 'P0001:limit_reached:This plan is for one person',
          'an Individual plan stays one person');

select * from finish();
rollback;
