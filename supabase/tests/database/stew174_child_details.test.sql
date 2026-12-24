-- STEW-174 Reuse a deleted member's username; edit a child's birth month and year (DIP-STEW-174 Tests). Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted
-- database), like the S2.5 access suite. The whole file stops here, which CI reports as a failure.
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'child details tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(43);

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

-- Runs one statement as the named caller under `authenticated`: 'ok' or the SQLSTATE.
create function pg_temp.try_as(p_caller text, p_sql text) returns text
language plpgsql as $$
declare
  v_user uuid;
  v_result text := 'ok';
begin
  select auth_user_id into v_user from steward.people where id = pg_temp.id(p_caller);
  perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
  begin
    set local role authenticated;
    execute p_sql;
    reset role;
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  return v_result;
end $$;

create function pg_temp.month_of(p_person text) returns date
language sql as $$ select birth_month from steward.people where id = pg_temp.id(p_person) $$;
create function pg_temp.months_ago(p_years integer, p_months integer default 0) returns date
language sql as $$ select (date_trunc('month', (now() at time zone 'America/Toronto')::date)
                           - make_interval(years => p_years, months => p_months))::date $$;
create function pg_temp.set_sql(p_person text, p_month date) returns text
language sql as $$
  select format('select steward.change_child_birth_month(%L, %s, %s)', pg_temp.id(p_person),
                coalesce(extract(year from p_month)::text, 'null'), coalesce(extract(month from p_month)::text, 'null'))
$$;
create function pg_temp.prepare_sql(p_username text) returns text
language sql as $$
  select format('select steward.prepare_add_child(%L, %s, 1, %L, %L)', 'New kid',
                extract(year from pg_temp.months_ago(10))::int, 'username_pin', p_username)
$$;
create function pg_temp.events(p_person text) returns bigint
language sql as $$
  select count(*) from steward.audit_events where kind = 'birth_month_changed' and row_id = pg_temp.id(p_person)
$$;

-- Invented households, at most five people each. a: the owner, another adult, a child under 18,
-- a grown child who never signed in and a grown child who has; b: another family; d: an owner and a
-- grown child with a username, for the username flow (Part A).
do $$
begin
  perform pg_temp.make_household('a', 'Avery');
  perform pg_temp.add_person('a', 'Casey', 'other_adult');
  perform pg_temp.add_person('a', 'Sam', 'child', pg_temp.months_ago(11));
  perform pg_temp.add_person('a', 'Jules', 'child', pg_temp.months_ago(19));
  perform pg_temp.add_person('a', 'Lee', 'child', pg_temp.months_ago(20));
  update steward.people set first_signed_in_at = now() - interval '1 day' where id = pg_temp.id('Lee');
  perform pg_temp.make_household('b', 'Pat');
  perform pg_temp.add_person('b', 'Quinn', 'child', pg_temp.months_ago(9));
  perform pg_temp.make_household('d', 'Dee');
  perform pg_temp.add_person('d', 'Kim', 'child', pg_temp.months_ago(20));
  update steward.people set sign_in_type = 'username_pin', username = 'kim_one' where id = pg_temp.id('Kim');
end $$;

-- Shape and grants (D-3) ---------------------------------------------------------------
select has_function('steward', 'change_child_birth_month', array['uuid', 'integer', 'integer'], 'change_child_birth_month exists');
select is_definer('steward', 'change_child_birth_month', array['uuid', 'integer', 'integer'], 'it is security definer');
select ok((select proconfig from pg_proc where oid = 'steward.change_child_birth_month(uuid, integer, integer)'::regprocedure)
          @> array['search_path=""'], 'it pins an empty search_path');
select ok(not has_function_privilege('anon', 'steward.change_child_birth_month(uuid, integer, integer)', 'EXECUTE'), 'anon cannot run it');
select ok(not has_function_privilege('public', 'steward.change_child_birth_month(uuid, integer, integer)', 'EXECUTE'), 'public cannot run it');
select ok(has_function_privilege('authenticated', 'steward.change_child_birth_month(uuid, integer, integer)', 'EXECUTE'), 'authenticated can run it');

-- Part A: a username comes free after Delete for good (D-1) -------------------------------------
select is(pg_temp.try_as('Dee', pg_temp.prepare_sql('kim_one')), 'P0001', 'A: the username is taken while Kim is active');
select is(pg_temp.try_as('Dee', format('select steward.remove_person(%L)', pg_temp.id('Kim'))), 'ok', 'A: the parent removes Kim');
select is(pg_temp.try_as('Dee', pg_temp.prepare_sql('kim_one')), 'P0001', 'A: still taken while Kim is removed');
select is(pg_temp.try_as('Dee', format('select steward.restore_person(%L)', pg_temp.id('Kim'))), 'ok', 'A: the parent restores Kim');
select is(pg_temp.try_as('Dee', format('select steward.remove_person(%L)', pg_temp.id('Kim'))), 'ok', 'A: and removes Kim again');
select is(pg_temp.try_as('Dee', format('select steward.delete_removed_person(%L)', pg_temp.id('Kim'))), 'ok', 'A: then deletes Kim for good');
select is((select count(*) from steward.people where id = pg_temp.id('Kim')), 0::bigint, 'A: Kim is gone');
select is(pg_temp.try_as('Dee', pg_temp.prepare_sql('kim_one')), 'ok', 'A: the username can be used for a new child');
select is(pg_temp.try_as('Dee', pg_temp.prepare_sql('kim_two')), 'ok', 'A: and so can a new one');

-- Part B: who may change a birth month (D-4, B-1 (a), B-2 (a)) ------------------------------
select is(pg_temp.try_as('Avery', pg_temp.set_sql('Sam', pg_temp.months_ago(12, 2))), 'ok', 'B: a parent changes an under-18 child''s month');
select is(pg_temp.month_of('Sam'), pg_temp.months_ago(12, 2), 'B: the new month is saved as its 1st');
select is(pg_temp.try_as('Avery', pg_temp.set_sql('Jules', pg_temp.months_ago(18, 6))), 'ok', 'B: and a grown child''s who never signed in');
select is(pg_temp.try_as('Avery', pg_temp.set_sql('Lee', pg_temp.months_ago(15))), '42501', 'B: not a grown child''s who has signed in');
select is(pg_temp.month_of('Lee'), pg_temp.months_ago(20), 'B: Lee''s month is unchanged');
select is(pg_temp.try_as('Sam', pg_temp.set_sql('Sam', pg_temp.months_ago(19))), '42501', 'B: a child can''t change their own month');
select is(pg_temp.try_as('Lee', pg_temp.set_sql('Lee', pg_temp.months_ago(21))), '42501', 'B: nor can a grown child');
select is(pg_temp.try_as('Casey', pg_temp.set_sql('Sam', pg_temp.months_ago(13))), '42501', 'B: nor an other adult');
select is(pg_temp.try_as('Pat', pg_temp.set_sql('Sam', pg_temp.months_ago(13))), '42501', 'B: nor a parent of another family');
select is(pg_temp.try_as('Avery', pg_temp.set_sql('Quinn', pg_temp.months_ago(13))), '42501', 'B: a parent can''t change another family''s child');
select is(pg_temp.try_as('Avery', format('select steward.change_child_birth_month(%L, 1990, 1)', pg_temp.id('Avery'))), '42501',
  'B: only a child has a birth month to change');
select is(pg_temp.try_as('Avery', format('select steward.change_child_birth_month(%L, 2015, 1)', gen_random_uuid())), '42501',
  'B: an unknown id reads as not allowed');

-- Part B: the month rule of Add child (D-3) ---------------------------------------------------
select is(pg_temp.try_as('Avery', pg_temp.set_sql('Sam', pg_temp.months_ago(0, -1))), '22023', 'B: next month is refused');
select is(pg_temp.try_as('Avery', pg_temp.set_sql('Sam', pg_temp.months_ago(26))), '22023', 'B: more than 25 years back is refused');
select is(pg_temp.try_as('Avery', format('select steward.change_child_birth_month(%L, 2015, 13)', pg_temp.id('Sam'))), '22023',
  'B: a month that doesn''t exist is refused');
select is(pg_temp.try_as('Avery', format('select steward.change_child_birth_month(%L, null, 3)', pg_temp.id('Sam'))), '22023',
  'B: a missing year is refused');
select is(pg_temp.month_of('Sam'), pg_temp.months_ago(12, 2), 'B: refused changes leave the month as it was');

-- Part B: under 18 follows the new month (D-5) ----------------------------------------------
select ok(private.is_minor(pg_temp.id('Sam')), 'B: Sam is under 18');
select is(pg_temp.try_as('Avery', pg_temp.set_sql('Sam', pg_temp.months_ago(19))), 'ok', 'B: a parent sets Sam''s month 19 years back');
select ok(not private.is_minor(pg_temp.id('Sam')), 'B: Sam is now 18 or over');
select is(pg_temp.try_as('Avery', pg_temp.set_sql('Sam', pg_temp.months_ago(12, 2))), 'ok',
  'B: Sam never signed in, so the parent can still put it back');
select ok(private.is_minor(pg_temp.id('Sam')), 'B: and Sam is under 18 again');

-- Part B: History (D-6) ------------------------------------------------------------------------
select is(pg_temp.events('Sam'), 3::bigint, 'B: each change of Sam''s month is in History');
select is((select count(*) from steward.audit_events where kind = 'birth_month_changed'
            and (before is not null or after <> '{}'::jsonb or actor_person_id is distinct from pg_temp.id('Avery')
                 or budget_id is not null)), 0::bigint,
  'B: History says who changed it, and keeps no month');
select is(pg_temp.try_as('Avery', pg_temp.set_sql('Sam', pg_temp.months_ago(12, 2))), 'ok', 'B: saving the same month again is fine');
select is(pg_temp.events('Sam'), 3::bigint, 'B: and adds nothing to History');
select is(pg_temp.events('Lee') + pg_temp.events('Quinn'), 0::bigint, 'B: refused changes add nothing to History');
select ok(not has_column_privilege('authenticated', 'steward.people', 'birth_month', 'SELECT'),
  'B-3 (a): signed-in callers still can''t read birth months');

select * from finish();
rollback;
