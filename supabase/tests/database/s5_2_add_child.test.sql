-- S5.2 Create a child (DIP-S5.2 D-5, R-1, R-2). Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted
-- database), like the S2.5 access suite. The whole file stops here, which CI reports as a failure.
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'add-child tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(59);

-- Helpers ---------------------------------------------------------------------------
create temporary table t_ids (name text primary key, id uuid);

create function pg_temp.id(p_name text) returns uuid
language sql as $$ select id from t_ids where name = p_name $$;

create function pg_temp.new_user(p_hidden boolean default false) returns uuid
language plpgsql as $$
declare
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email)
    values (v_user, 'authenticated', 'authenticated',
            v_user::text || case when p_hidden then '@kids.ohh-steward.invalid' else '@example.invalid' end);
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
                                   p_birth date default null, p_username text default null) returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type,
                             birth_month, username)
    values (v_id, pg_temp.id(p_household), pg_temp.new_user(p_username is not null), p_name, p_role,
            case when p_username is null then 'email' else 'username_pin' end::steward.sign_in_type,
            date_trunc('month', p_birth)::date, p_username);
  insert into t_ids values (p_name, v_id);
  return v_id;
end $$;

-- Today in the households' zone (all test households use Toronto).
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

-- A prepare_add_child call as the named person.
create function pg_temp.prepare(p_person text, p_name text, p_birth date, p_type text, p_username text default null)
returns text
language sql as $$
  select pg_temp.call_as(p_person, format(
    'select steward.prepare_add_child(%L, %L::integer, %L::integer, %L::steward.sign_in_type, %L)::text',
    p_name, extract(year from p_birth)::int, extract(month from p_birth)::int, p_type, p_username))
$$;

-- A create_child call as service_role; keeps the new id under p_key.
create function pg_temp.create(p_actor uuid, p_name text, p_birth date, p_type text, p_username text,
                               p_auth uuid, p_key text default null) returns text
language plpgsql as $$
declare
  v_result text := pg_temp.call_as(null, format(
    'select steward.create_child(%L::uuid, %L, %L::integer, %L::integer, %L::steward.sign_in_type, %L, %L::uuid)::text',
    p_actor, p_name, extract(year from p_birth)::int, extract(month from p_birth)::int, p_type, p_username, p_auth));
begin
  if p_key is not null and v_result !~ '^error:' then
    insert into t_ids values (p_key, v_result::uuid);
  end if;
  return v_result;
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

-- Setup -----------------------------------------------------------------------------
-- Elm: Ava (owner parent), Oli (other adult), Maya (child, username and PIN), Ray (removed parent).
-- Hearth: Hal (owner parent). Solo: Sol, Individual plan.
select is(pg_temp.make_household('Elm', 'Ava')::text is not null, true, 'setup: Elm household');
select is(pg_temp.add_person('Elm', 'Oli', 'other_adult') is not null, true, 'setup: Oli');
select is(pg_temp.add_person('Elm', 'Maya', 'child', date '2015-06-01', 'maya') is not null, true, 'setup: Maya');
select is(pg_temp.add_person('Elm', 'Ray', 'parent') is not null, true, 'setup: Ray');
select is(pg_temp.state_of(format($$update steward.people set status = 'removed' where id = %L$$, pg_temp.id('Ray'))),
          'ok', 'setup: Ray removed');
select is(pg_temp.make_household('Hearth', 'Hal')::text is not null, true, 'setup: Hearth household');
select is(pg_temp.make_household('Solo', 'Sol', 'individual')::text is not null, true, 'setup: Solo household');

-- 1. Who may call what --------------------------------------------------------------
select is(has_function_privilege('authenticated', 'steward.prepare_add_child(text, integer, integer, steward.sign_in_type, text)', 'execute'),
          true, 'authenticated may call prepare_add_child');
select is(has_function_privilege('anon', 'steward.prepare_add_child(text, integer, integer, steward.sign_in_type, text)', 'execute'),
          false, 'anon may not call prepare_add_child');
select is(has_function_privilege('authenticated', 'steward.create_child(uuid, text, integer, integer, steward.sign_in_type, text, uuid)', 'execute'),
          false, 'authenticated may not call create_child');
select is(has_function_privilege('anon', 'steward.create_child(uuid, text, integer, integer, steward.sign_in_type, text, uuid)', 'execute'),
          false, 'anon may not call create_child');
select is(has_function_privilege('service_role', 'steward.create_child(uuid, text, integer, integer, steward.sign_in_type, text, uuid)', 'execute'),
          true, 'service_role may call create_child');
select is(has_function_privilege('authenticated', 'steward.household_people()', 'execute'),
          true, 'authenticated may call household_people');
select is(has_function_privilege('anon', 'steward.household_people()', 'execute'),
          false, 'anon may not call household_people');
select is(pg_temp.call_as('Ava', format(
            'select steward.create_child(%L::uuid, %L, 2018, 1, %L::steward.sign_in_type, null, null)::text',
            pg_temp.id('Ava'), 'Leo', 'none')) ~ '^error:42501:', true,
          'a parent cannot call create_child directly');

-- 2. Who may add a child (prepare) -----------------------------------------------------
select is(pg_temp.prepare('Maya', 'Leo', date '2018-01-01', 'none'), 'error:42501:not_allowed', 'a child may not add a child');
select is(pg_temp.prepare('Oli', 'Leo', date '2018-01-01', 'none'), 'error:42501:not_allowed', 'an other adult may not add a child');
select is(pg_temp.prepare('Ray', 'Leo', date '2018-01-01', 'none'), 'error:42501:not_allowed', 'a removed parent may not add a child');
select is(pg_temp.prepare('Ava', 'Leo', date '2018-01-01', 'none'), pg_temp.id('Ava')::text, 'a parent gets their own person id');

-- 3. The checks ------------------------------------------------------------------------
select is(pg_temp.prepare('Ava', '   ', date '2018-01-01', 'none'), 'error:22023:name_out_of_range', 'a blank name is refused');
select is(pg_temp.prepare('Ava', 'Leo', date '2018-01-01', 'email'), 'error:22023:sign_in_type_not_allowed',
          'email children wait for S5.1');
select is(pg_temp.prepare('Ava', 'Leo', date '2018-01-01', 'username_pin'), 'error:22023:username_invalid',
          'username and PIN needs a username');
select is(pg_temp.prepare('Ava', 'Leo', date '2018-01-01', 'none', 'leo'), 'error:22023:username_invalid',
          'no app access takes no username');
-- Birth month and year (DIP-S5.7 B-4): not after this month, not before this month 25 years ago.
select is(pg_temp.prepare('Ava', 'Leo', (pg_temp.today() + interval '1 month')::date, 'none'), 'error:22023:birth_date_out_of_range',
          'AC5: next month is refused');
select is(pg_temp.prepare('Ava', 'Leo', (pg_temp.today() - interval '25 years 1 month')::date, 'none'),
          'error:22023:birth_date_out_of_range', 'AC5: more than 25 years ago is refused');
select is(pg_temp.prepare('Ava', 'Leo', pg_temp.today(), 'none'), pg_temp.id('Ava')::text, 'AC5: this month is allowed');
select is(pg_temp.prepare('Ava', 'Leo', (pg_temp.today() - interval '25 years')::date, 'none'), pg_temp.id('Ava')::text,
          'AC5: this month 25 years ago is allowed');
select is(pg_temp.call_as('Ava', $$select steward.prepare_add_child('Leo', 2018, 13, 'none', null)::text$$),
          'error:22023:birth_date_out_of_range', 'a month of 13 is refused');
select is(pg_temp.call_as('Ava', $$select steward.prepare_add_child('Leo', 2018, 0, 'none', null)::text$$),
          'error:22023:birth_date_out_of_range', 'a month of 0 is refused');
select is(pg_temp.call_as('Ava', $$select steward.prepare_add_child('Leo', 2018, null, 'none', null)::text$$),
          'error:22023:details_missing', 'a year with no month is refused');
select is(pg_temp.prepare('Ava', 'Leo', date '2018-01-01', 'username_pin', 'maya'), 'error:P0001:username_taken',
          'a username already used in the household is refused');

-- 4. Create: no app access (AC1, AC3, AC4) ----------------------------------------------
select is(pg_temp.create(pg_temp.id('Ava'), ' Leo ', date '2018-01-01', 'none', null, null, 'Leo') ~ '^error:', false,
          'AC1: a parent adds Leo with no app access');
select is((select concat_ws('|', display_name, role, sign_in_type, auth_user_id is null, household_id = pg_temp.id('Elm'))
           from steward.people where id = pg_temp.id('Leo')),
          'Leo|child|none|t|t', 'AC1, AC3: Leo is a child in Elm, trimmed, with no sign-in');
select is((select count(*)::int from steward.budgets where owner_person_id = pg_temp.id('Leo') and kind = 'personal'
           and archived_at is null), 1, 'AC1: Leo has a personal budget');
select is(pg_temp.call_as('Ava', format(
            $$insert into steward.balance_records (household_id, budget_id, kind, name, currency, opening_balance)
              select household_id, id, 'account', 'Wallet', 'CAD', 0 from steward.budgets where owner_person_id = %L
              returning is_main_spending::text$$, pg_temp.id('Leo'))),
          'true', 'AC3, AC4: the parent adds Leo''s first account and it is his main spending account');

-- 5. Create: username and PIN (AC2) ------------------------------------------------------
select is(pg_temp.create(pg_temp.id('Hal'), 'Zoe', date '2016-03-01', 'username_pin', 'zoe', pg_temp.new_user(true), 'Zoe') ~ '^error:',
          false, 'AC2: Hal adds Zoe with a username and PIN');
select is((select household_id from steward.people where id = pg_temp.id('Zoe')), pg_temp.id('Hearth'),
          'R-1: the household comes from the actor''s row');
select is(pg_temp.call_as(null, format(
            $$select person_id::text from steward.kid_sign_in_begin((select login_code from steward.households where id = %L), 'zoe')$$,
            pg_temp.id('Hearth'))),
          pg_temp.id('Zoe')::text, 'AC2: the child sign-in finds Zoe by household code and username');
select is(pg_temp.create(pg_temp.id('Hal'), 'Zed', date '2016-03-01', 'username_pin', 'zed',
                         (select auth_user_id from steward.people where id = pg_temp.id('Zoe'))),
          'error:22023:unknown_user', 'a sign-in already used by someone is refused');
select is(pg_temp.create(pg_temp.id('Hal'), 'Zed', date '2016-03-01', 'username_pin', 'zed', pg_temp.new_user(false)),
          'error:22023:unknown_user', 'a sign-in that is not a hidden child address is refused');
select is(pg_temp.create(pg_temp.id('Hal'), 'Zed', date '2016-03-01', 'username_pin', 'zed', null),
          'error:22023:unknown_user', 'username and PIN without a sign-in is refused');
select is(pg_temp.create(pg_temp.id('Hal'), 'Zed', date '2016-03-01', 'none', null, pg_temp.new_user(true)),
          'error:22023:unknown_user', 'no app access with a sign-in is refused');

-- 6. Create: who may be the actor (R-1) ----------------------------------------------------
select is(pg_temp.create(pg_temp.id('Maya'), 'Ivy', date '2018-01-01', 'none', null, null), 'error:42501:not_allowed',
          'a child as actor is refused');
select is(pg_temp.create(pg_temp.id('Oli'), 'Ivy', date '2018-01-01', 'none', null, null), 'error:42501:not_allowed',
          'an other adult as actor is refused');
select is(pg_temp.create(pg_temp.id('Ray'), 'Ivy', date '2018-01-01', 'none', null, null), 'error:42501:not_allowed',
          'a removed parent as actor is refused');
select is(pg_temp.create(gen_random_uuid(), 'Ivy', date '2018-01-01', 'none', null, null), 'error:42501:not_allowed',
          'an unknown actor is refused');

-- 7. Races between prepare and create (R-2) -----------------------------------------------
-- Elm has Ava, Oli, Maya and Leo; with Gil, one of the 5 places that aren't for parents is left (STEW-161).
select pg_temp.add_person('Elm', 'Gil', 'child', date '2016-03-01');
select is(pg_temp.prepare('Ava', 'Ivy', date '2018-01-01', 'none'), pg_temp.id('Ava')::text, 'R-2: prepare sees the last place free');
select is(pg_temp.add_person('Elm', 'Fay', 'child', date '2015-03-01') is not null, true, 'R-2: another parent takes the last place');
select is(pg_temp.create(pg_temp.id('Ava'), 'Ivy', date '2018-01-01', 'none', null, null),
          'error:P0001:limit_reached:A family can have 5 children', 'R-2: create refuses once the last place is gone');
select is(pg_temp.prepare('Ava', 'Ivy', date '2018-01-01', 'none'), 'error:P0001:limit_reached:A family can have 5 children',
          'AC: with 5 children and other adults prepare refuses too');
-- Gil only filled a place for the checks above.
update steward.people set status = 'removed' where id = pg_temp.id('Gil');
select is(pg_temp.prepare('Hal', 'Sam', date '2018-01-01', 'username_pin', 'sam'), pg_temp.id('Hal')::text,
          'R-2: prepare sees username sam free');
select is(pg_temp.add_person('Hearth', 'Sammy', 'child', date '2015-03-01', 'sam') is not null, true,
          'R-2: another parent takes username sam');
select is(pg_temp.create(pg_temp.id('Hal'), 'Sam', date '2018-01-01', 'username_pin', 'sam', pg_temp.new_user(true)),
          'error:P0001:username_taken', 'R-2: create refuses the username taken in between');
select is(pg_temp.prepare('Sol', 'Ivy', date '2018-01-01', 'none'), 'error:P0001:limit_reached:This plan is for one person',
          'the Individual plan has no place for a child');

-- 8. The birth month rule on every path (B-4; DIP-S5.7) --------------------------------------
select is(pg_temp.state_of(format('update steward.people set birth_month = %L where id = %L',
                                  date_trunc('month', pg_temp.today() + interval '1 month')::date, pg_temp.id('Maya'))),
          '22023:birth_date_out_of_range', 'B-4: a birth month changed to next month is refused');
select is(pg_temp.state_of(format('update steward.people set birth_month = %L where id = %L',
                                  date_trunc('month', pg_temp.today() - interval '25 years 1 month')::date, pg_temp.id('Maya'))),
          '22023:birth_date_out_of_range', 'B-4: a birth month changed to over 25 years ago is refused');

-- 9. The People list (B-3, B-6) --------------------------------------------------------------
select is(pg_temp.call_as('Ava', $$select string_agg(concat_ws(':', display_name, role, is_owner, sign_in_type, username), ',' order by display_name)
                                   from steward.household_people()$$),
          'Ava:parent:t:email,Fay:child:f:email,Leo:child:f:none,Maya:child:f:username_pin:maya,Oli:other_adult:f:email',
          'a parent sees the active people with how children sign in; never Ray (removed)');
select is(pg_temp.call_as('Maya', $$select count(*) filter (where sign_in_type is not null or username is not null)::text || '/' || count(*)::text
                                    from steward.household_people()$$),
          '0/5', 'a child sees the names but no sign-in details');
select is(pg_temp.call_as('Oli', $$select count(*) filter (where sign_in_type is not null or username is not null)::text || '/' || count(*)::text
                                   from steward.household_people()$$),
          '0/5', 'an other adult sees the names but no sign-in details');

select * from finish();
rollback;
