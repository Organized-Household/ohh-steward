-- S5.7 Children's birth month and year only (DIP-S5.7 D-4). Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted database).
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'birth month tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(38);

-- Helpers ---------------------------------------------------------------------------
create temporary table t_ids (name text primary key, id uuid);

create function pg_temp.id(p_name text) returns uuid
language sql as $$ select id from t_ids where name = p_name $$;

create function pg_temp.today(p_household text) returns date
language sql as $$ select (now() at time zone time_zone)::date from steward.households where id = pg_temp.id(p_household) $$;

create function pg_temp.make_household(p_key text, p_name text, p_owner_name text, p_time_zone text) returns void
language plpgsql as $$
declare
  v_household uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
begin
  set constraints all deferred;
  insert into steward.households (id, name, owner_person_id, time_zone)
    values (v_household, p_name, v_owner, p_time_zone);
  insert into steward.people (id, household_id, display_name, role, sign_in_type)
    values (v_owner, v_household, p_owner_name, 'parent', 'email');
  set constraints all immediate;
  insert into t_ids values (p_key, v_household), (p_key || '_owner', v_owner);
end $$;

create function pg_temp.add_child(p_key text, p_household text, p_name text, p_birth_month date) returns void
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into steward.people (id, household_id, display_name, role, sign_in_type, birth_month)
    values (v_id, pg_temp.id(p_household), p_name, 'child', 'none', p_birth_month);
  insert into t_ids values (p_key, v_id);
end $$;

-- The sqlstate of a statement, or 'ok'.
create function pg_temp.state_of(p_sql text) returns text
language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate;
end $$;

-- A birth month p_years and p_months before the household's today.
create function pg_temp.month_before(p_household text, p_years int, p_months int default 0) returns date
language sql as $$
  select date_trunc('month', pg_temp.today(p_household) - make_interval(years => p_years, months => p_months))::date
$$;

-- Invented households ----------------------------------------------------------------
-- Kiritimati (UTC+14) and Pago Pago (UTC-11) are never on the same date.
select pg_temp.make_household('k', 'Aalto Test Home', 'Ilona Aalto', 'Pacific/Kiritimati');
select pg_temp.make_household('p', 'Faleolo Test Home', 'Tasi Faleolo', 'Pacific/Pago_Pago');

-- 1. The columns (B-1, B-3) --------------------------------------------------------------
create function pg_temp.col_type(p_schema text, p_table text, p_column text) returns text
language sql as $$
  select coalesce((select data_type from information_schema.columns
                   where table_schema = p_schema and table_name = p_table and column_name = p_column), 'none')
$$;
select is(pg_temp.col_type('steward', 'people', 'birth_date'), 'none', 'people has no birth date column any more');
select is(pg_temp.col_type('steward', 'people', 'birth_month'), 'date', 'people has a birth month column, a date (always the 1st)');
select is(pg_temp.col_type('private', 'invites', 'birth_date'), 'none', 'invites have no birth date column any more');
select is(pg_temp.col_type('private', 'invites', 'birth_month'), 'date', 'invites have a birth month column, a date');
select pg_temp.add_child('k_kid', 'k', 'Veera Aalto', pg_temp.month_before('k', 10));
select is(pg_temp.state_of(format('update steward.people set birth_month = %L where id = %L',
                                  pg_temp.month_before('k', 10) + 14, pg_temp.id('k_kid'))),
          '23514', 'a birth month that is not the 1st is refused');
select ok(exists (select 1 from pg_constraint where conrelid = 'private.invites'::regclass and conname = 'invites_birth_month_first_day')
          and exists (select 1 from pg_constraint where conrelid = 'steward.people'::regclass and conname = 'people_birth_month_first_day'),
          'people and invites keep only the 1st of a month');
select ok(not has_column_privilege('authenticated', 'steward.people', 'birth_month', 'SELECT')
          and not has_column_privilege('authenticated', 'steward.people', 'birth_month', 'INSERT')
          and not has_column_privilege('authenticated', 'steward.people', 'birth_month', 'UPDATE'),
          'signed-in callers may not read or write the birth month directly, as before');

-- 2. When a child counts as 18 (B-2) --------------------------------------------------------
select is(private.adult_from(date '2009-03-01'), date '2027-04-01', 'born March 2009: 18 from April 1, 2027');
select is(private.adult_from(date '2008-12-01'), date '2027-01-01', 'born December 2008: 18 from January 1, 2027');
select is(private.adult_from(date '2008-02-01'), date '2026-03-01', 'born February 2008: 18 from March 1, 2026');
select is(private.adult_from(null), null, 'no birth month: no date');
select ok(private.minor_on(date '2009-03-01', date '2027-03-31'), 'on the day before, a child is under 18');
select ok(not private.minor_on(date '2009-03-01', date '2027-04-01'), 'on the 1st of the month after the 18th birthday month, a child is 18');
select ok(private.minor_on(date '2009-03-01', date '2027-03-01'), 'on the 1st of the 18th birthday month, still under 18');
select ok(not private.minor_on(null, date '2027-03-01'), 'no birth month: not counted as under 18');

-- In each household's own today (approval note 3).
select pg_temp.add_child('k_in', 'k', 'Aino Aalto', pg_temp.month_before('k', 18));
select pg_temp.add_child('k_past', 'k', 'Eino Aalto', pg_temp.month_before('k', 18, 1));
select pg_temp.add_child('p_in', 'p', 'Losa Faleolo', pg_temp.month_before('p', 18));
select pg_temp.add_child('p_past', 'p', 'Iosefa Faleolo', pg_temp.month_before('p', 18, 1));
select ok(private.is_minor(pg_temp.id('k_in')), 'Kiritimati: in the 18th birthday month there, under 18');
select ok(not private.is_minor(pg_temp.id('k_past')), 'Kiritimati: from the 1st of the month after, 18');
select ok(private.is_minor(pg_temp.id('p_in')), 'Pago Pago: in the 18th birthday month there, under 18');
select ok(not private.is_minor(pg_temp.id('p_past')), 'Pago Pago: from the 1st of the month after, 18');
select is(private.is_minor(pg_temp.id('k_in')),
          private.minor_on((select birth_month from steward.people where id = pg_temp.id('k_in')), pg_temp.today('k')),
          'Kiritimati: is_minor reads the date in the household time zone');
select is(private.is_minor(pg_temp.id('p_in')),
          private.minor_on((select birth_month from steward.people where id = pg_temp.id('p_in')), pg_temp.today('p')),
          'Pago Pago: is_minor reads the date in the household time zone');

-- 3. The month range (B-4) ------------------------------------------------------------------
select ok(not private.birth_month_out_of_range(pg_temp.id('k'), pg_temp.month_before('k', 0)), 'this month is allowed');
select ok(private.birth_month_out_of_range(pg_temp.id('k'), pg_temp.month_before('k', 0, -1)), 'next month is refused');
select ok(not private.birth_month_out_of_range(pg_temp.id('k'), pg_temp.month_before('k', 25)), 'this month 25 years ago is allowed');
select ok(private.birth_month_out_of_range(pg_temp.id('k'), pg_temp.month_before('k', 25, 1)), 'one month more is refused');
select is(private.child_birth_month(pg_temp.id('p'), 2015, 6), date '2015-06-01', 'year and month become the 1st of that month');
select is(private.child_birth_month(pg_temp.id('p'), null, 6), null, 'no year: no month');
select is(pg_temp.state_of(format('select private.child_birth_month(%L, 2015, 13)', pg_temp.id('p'))), '22023', 'month 13 is refused');
select is(pg_temp.state_of(format('select private.child_birth_month(%L, 99, 6)', pg_temp.id('p'))), '22023', 'a two-digit year is refused');

-- 4. Old signatures are gone; the new ones keep the same grants (approval note 2) -----------
select ok(to_regprocedure('steward.create_child(uuid, text, date, steward.sign_in_type, text, uuid)') is null
          and to_regprocedure('steward.prepare_add_child(text, date, steward.sign_in_type, text)') is null
          and to_regprocedure('private.check_new_child(uuid, text, date, steward.sign_in_type, text)') is null,
          'add a child: the forms that took a date are gone');
select ok(to_regprocedure('steward.create_invite(text, steward.person_role, date, text)') is null
          and to_regprocedure('private.check_new_invite(uuid, text, steward.person_role, date, text)') is null,
          'invites: the forms that took a date are gone');
select ok(to_regprocedure('private.check_child_birth_date()') is null, 'the old birth date trigger function is gone');
select ok(not has_function_privilege('anon', 'steward.prepare_add_child(text, integer, integer, steward.sign_in_type, text)', 'execute')
          and has_function_privilege('authenticated', 'steward.prepare_add_child(text, integer, integer, steward.sign_in_type, text)', 'execute'),
          'prepare_add_child: signed-in callers only, as before');
select ok(not has_function_privilege('anon', 'steward.create_child(uuid, text, integer, integer, steward.sign_in_type, text, uuid)', 'execute')
          and not has_function_privilege('authenticated', 'steward.create_child(uuid, text, integer, integer, steward.sign_in_type, text, uuid)', 'execute')
          and has_function_privilege('service_role', 'steward.create_child(uuid, text, integer, integer, steward.sign_in_type, text, uuid)', 'execute'),
          'create_child: the server only, as before');
select ok(not has_function_privilege('anon', 'steward.create_invite(text, steward.person_role, integer, integer, text)', 'execute')
          and has_function_privilege('authenticated', 'steward.create_invite(text, steward.person_role, integer, integer, text)', 'execute'),
          'create_invite: signed-in callers only, as before');
select ok(not has_function_privilege('authenticated', 'private.check_new_child(uuid, text, integer, integer, steward.sign_in_type, text)', 'execute')
          and not has_function_privilege('authenticated', 'private.check_new_invite(uuid, text, steward.person_role, integer, integer, text)', 'execute')
          and not has_function_privilege('authenticated', 'private.child_birth_month(uuid, integer, integer)', 'execute')
          and not has_function_privilege('authenticated', 'private.minor_on(date, date)', 'execute')
          and not has_function_privilege('authenticated', 'private.adult_from(date)', 'execute'),
          'the private helpers are not callable by signed-in callers');
select is((select count(*)::int from pg_proc p
           where p.oid in (to_regprocedure('steward.prepare_add_child(text, integer, integer, steward.sign_in_type, text)'),
                           to_regprocedure('steward.create_child(uuid, text, integer, integer, steward.sign_in_type, text, uuid)'),
                           to_regprocedure('steward.create_invite(text, steward.person_role, integer, integer, text)'),
                           to_regprocedure('private.check_new_child(uuid, text, integer, integer, steward.sign_in_type, text)'),
                           to_regprocedure('private.check_new_invite(uuid, text, steward.person_role, integer, integer, text)'))
             and p.prosecdef and p.proconfig = array['search_path=""']), 5,
          'the five new forms run as definer with an empty search path, as before');
select is(pg_temp.state_of($$select steward.prepare_add_child('Leo', '2018-01-01'::date, 'none', null)$$), '42883',
          'a call that sends a full date finds no function');

select * from finish();
rollback;
