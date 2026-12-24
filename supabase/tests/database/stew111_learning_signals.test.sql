-- STEW-111 Learning signals report: per child under 18, weeks with an entry, goals reached and
-- days within the daily limit, read only, opaque labels, no client access (DIP-STEW-111 D-1 to D-8).
-- Invented names only. Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted
-- database), like the S2.5 access suite. The whole file stops here, which CI reports as a failure.
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'learning signals tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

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

-- A local time n days before now in the household's time zone, as a timestamptz.
create function pg_temp.ago(p_days int) returns timestamptz
language sql as $$
  select ((now() at time zone 'America/Toronto') - make_interval(days => p_days)) at time zone 'America/Toronto'
$$;
create function pg_temp.today() returns date
language sql as $$ select (now() at time zone 'America/Toronto')::date $$;

create function pg_temp.budget_of(p_person text) returns uuid
language sql as $$ select id from steward.budgets where owner_person_id = pg_temp.id(p_person) and kind = 'personal' $$;

-- A balance record made directly (as the test owner).
create function pg_temp.make_record(p_name text, p_person text, p_kind steward.balance_record_kind,
                                    p_opening numeric default 0, p_target numeric default null) returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  insert into steward.balance_records (household_id, budget_id, kind, name, currency, opening_balance,
                                      target_amount, is_main_spending)
    select household_id, id, p_kind, p_name, currency, p_opening, p_target, p_kind = 'account'
    from steward.budgets where id = pg_temp.budget_of(p_person)
    returning id into v_id;
  insert into t_ids values (p_name, v_id);
  return v_id;
end $$;

-- An entry made directly in a named record, signed in as the named person (the trigger needs one).
create function pg_temp.entry(p_name text, p_person text, p_record text, p_category text, p_amount numeric,
                              p_on date, p_direction steward.transaction_direction default 'expense',
                              p_transfer uuid default null)
returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  perform pg_temp.claims_for(p_person);
  insert into steward.transactions (household_id, budget_id, balance_record_id, category_id, direction,
                                   amount, description, occurred_on, transfer_id)
    select r.household_id, r.budget_id, r.id, pg_temp.id(p_category), p_direction, p_amount, 'Test',
           p_on, p_transfer
    from steward.balance_records r where r.id = pg_temp.id(p_record)
    returning id into v_id;
  perform set_config('request.jwt.claims', '', true);
  insert into t_ids values (p_name, v_id);
  return v_id;
end $$;

-- Deletes an entry the way the app does (sets deleted_at), signed in as the named person.
create function pg_temp.delete_entry(p_person text, p_name text) returns void
language plpgsql as $$
begin
  perform pg_temp.claims_for(p_person);
  update steward.transactions set deleted_at = now() where id = pg_temp.id(p_name);
  perform set_config('request.jwt.claims', '', true);
end $$;

-- Sets an entry's saved time back n days, as if it had been entered then. The trigger that stamps
-- created_at is switched off for this one update only, like the S7.2 allowance tests.
create function pg_temp.entered_ago(p_name text, p_days int) returns void
language plpgsql as $$
begin
  alter table steward.transactions disable trigger transactions_people;
  update steward.transactions set created_at = pg_temp.ago(p_days) where id = pg_temp.id(p_name);
  alter table steward.transactions enable trigger transactions_people;
end $$;

-- Total rows in every table in public, to show the report changes nothing.
create function pg_temp.all_rows() returns bigint
language plpgsql as $$
declare
  v_table text;
  v_count bigint;
  v_total bigint := 0;
begin
  for v_table in select format('%I.%I', table_schema, table_name) from information_schema.tables
                 where table_schema = 'steward' and table_type = 'BASE TABLE' loop
    execute 'select count(*) from ' || v_table into v_count;
    v_total := v_total + v_count;
  end loop;
  return v_total;
end $$;

-- One figure of the named child's row.
create function pg_temp.signal(p_person text, p_column text) returns integer
language plpgsql as $$
declare
  v integer;
begin
  execute format('select %I from private.learning_signals() where child_label = $1', p_column)
    into v using 'child-' || left(md5(pg_temp.id(p_person)::text), 8);
  return v;
end $$;

-- Invented households --------------------------------------------------------------
select pg_temp.make_household('Oaks', 'Pat');
select pg_temp.add_person('Oaks', 'Kit', 'child', (current_date - interval '10 years')::date);
select pg_temp.add_person('Oaks', 'Max', 'child', (current_date - interval '8 years')::date);
select pg_temp.add_person('Oaks', 'Lee', 'child', (current_date - interval '20 years')::date);
select pg_temp.add_person('Oaks', 'Gus', 'child', (current_date - interval '12 years')::date);
select pg_temp.make_household('Elms', 'Eve');
select pg_temp.add_person('Elms', 'Ivy', 'child', (current_date - interval '9 years')::date);
insert into steward.categories (household_id, name) values (pg_temp.id('Oaks'), 'Food');
insert into steward.categories (household_id, name, kind) values (pg_temp.id('Oaks'), 'Pay', 'income');
insert into t_ids select name, id from steward.categories;

-- Kit (10) joined 3 weeks ago, so 4 weeks are counted (that week to this one).
update steward.people set created_at = pg_temp.ago(21) where id = pg_temp.id('Kit');
select pg_temp.make_record('KitCash', 'Kit', 'account', 100);
-- M1: Kit's own entries this week, 1 week ago and 2 weeks ago.
select pg_temp.entry('E0', 'Kit', 'KitCash', 'Pay', 3, pg_temp.today(), 'income');
select pg_temp.entry('E1', 'Kit', 'KitCash', 'Pay', 3, pg_temp.today() - 7, 'income');
select pg_temp.entry('E2', 'Kit', 'KitCash', 'Pay', 3, pg_temp.today() - 14, 'income');
select pg_temp.entered_ago('E1', 7);
select pg_temp.entered_ago('E2', 14);
-- In the 4th week only things that don't count: a deleted entry, a parent's entry in Kit's budget
-- and a goal move.
select pg_temp.entry('E3gone', 'Kit', 'KitCash', 'Pay', 3, pg_temp.today() - 21, 'income');
select pg_temp.delete_entry('Kit', 'E3gone');
select pg_temp.entry('E3pat', 'Pat', 'KitCash', 'Pay', 3, pg_temp.today() - 21, 'income');
select pg_temp.entry('E3move', 'Kit', 'KitCash', 'Food', 1, pg_temp.today() - 21, 'expense', gen_random_uuid());
select pg_temp.entered_ago('E3gone', 21);
select pg_temp.entered_ago('E3pat', 21);
select pg_temp.entered_ago('E3move', 21);

-- M2: one goal at its target, one below, one archived at its target, one deleted at its target.
select pg_temp.make_record('KitBike', 'Kit', 'goal', 500, 500);
select pg_temp.make_record('KitTrip', 'Kit', 'goal', 100, 300);
select pg_temp.make_record('KitDone', 'Kit', 'goal', 50, 50);
select pg_temp.make_record('KitGone', 'Kit', 'goal', 900, 100);
update steward.balance_records set archived_at = now() where id = pg_temp.id('KitDone');
update steward.balance_records set deleted_at = now() where id = pg_temp.id('KitGone');

-- M3: a daily limit of 5 set 5 days ago, so 5 days are counted (5 days ago to yesterday).
insert into steward.daily_limits (household_id, child_person_id, amount)
  values (pg_temp.id('Oaks'), pg_temp.id('Kit'), 5);
update steward.daily_limits set created_at = pg_temp.ago(5) where child_person_id = pg_temp.id('Kit');
-- Over the limit 3 days ago (counts), 2 days ago but deleted (doesn't), today (not over yet),
-- and 7 days ago, before the limit was set (doesn't).
select pg_temp.entry('Over3', 'Kit', 'KitCash', 'Food', 10, pg_temp.today() - 3);
select pg_temp.entry('Over2', 'Kit', 'KitCash', 'Food', 10, pg_temp.today() - 2);
select pg_temp.delete_entry('Kit', 'Over2');
select pg_temp.entry('Over0', 'Kit', 'KitCash', 'Food', 10, pg_temp.today());
select pg_temp.entry('Over7', 'Kit', 'KitCash', 'Food', 10, pg_temp.today() - 7);
-- Within the limit 1 day ago.
select pg_temp.entry('Fine1', 'Kit', 'KitCash', 'Food', 4, pg_temp.today() - 1);

-- Gus is deleted; Lee is 20; Pat is a parent; Max has nothing at all.
update steward.people set deleted_at = now() where id = pg_temp.id('Gus');

select plan(22);

-- 1. Read only and no client access (AC2, D-6, D-8 2) ---------------------------------------------
select is((select provolatile from pg_proc where oid = 'private.learning_signals()'::regprocedure), 's'::"char",
  'AC2, D-6: the report is stable, so Postgres refuses any write inside it');
select ok(not (select prosecdef from pg_proc where oid = 'private.learning_signals()'::regprocedure),
  'D-1: it runs with the caller''s rights (security invoker)');
select ok(not has_function_privilege('anon', 'private.learning_signals()', 'execute'),
  'D-8 2: anon can''t call it');
select ok(not has_function_privilege('authenticated', 'private.learning_signals()', 'execute'),
  'D-8 2: a signed-in person can''t call it');
select ok(not has_function_privilege('public', 'private.learning_signals()', 'execute'),
  'D-8 2: public can''t call it');
select is(pg_temp.try_as('Pat', 'select * from private.learning_signals()'), '42501',
  'D-8 2: a signed-in owner calling it from a client is refused');

-- 2. Who is listed (D-2, D-8 3) --------------------------------------------------------------------
select is((select count(*) from private.learning_signals()), 3::bigint,
  'D-8 3: three children under 18 are listed (Kit, Max, Ivy)');
select is((select count(*) from private.learning_signals()
           where child_label = 'child-' || left(md5(pg_temp.id('Gus')::text), 8)), 0::bigint,
  'D-8 3: a deleted child isn''t listed');
select is((select count(*) from private.learning_signals()
           where child_label = 'child-' || left(md5(pg_temp.id('Lee')::text), 8)), 0::bigint,
  'D-8 3: a child who is 18 or older isn''t listed');
select is((select household_label from private.learning_signals()
           where child_label = 'child-' || left(md5(pg_temp.id('Ivy')::text), 8)),
  'household-' || left(md5(pg_temp.id('Elms')::text), 8),
  'D-2: a child in another household is listed under that household''s label');

-- 3. No names or birth months (D-8 1) ----------------------------------------------------------------
select is((select array_agg(a order by n) from pg_proc, unnest(proargnames) with ordinality u(a, n)
           where oid = 'private.learning_signals()'::regprocedure),
  array['household_label', 'child_label', 'weeks_with_entry', 'weeks_counted', 'goals_reached',
        'goals_total', 'days_within_limit', 'days_counted']::text[],
  'D-8 1: the output columns are labels and counts only');
select is((select count(*) from private.learning_signals() s
           where exists (select 1 from steward.people p where position(p.display_name in s::text) > 0)
              or exists (select 1 from steward.households h where position(h.name in s::text) > 0)),
  0::bigint, 'D-8 1: no person or household name appears anywhere in the output');
select ok((select bool_and(household_label ~ '^household-[0-9a-f]{8}$' and child_label ~ '^child-[0-9a-f]{8}$')
           from private.learning_signals()),
  'D-8 1: every label is an opaque short hash');

-- 4. M1 weekly logging (D-3) ----------------------------------------------------------------------
select is(pg_temp.signal('Kit', 'weeks_with_entry'), 3,
  'AC1, D-3: Kit entered things in 3 weeks (a deleted entry, a parent''s entry and a goal move don''t count)');
select is(pg_temp.signal('Kit', 'weeks_counted'), 4,
  'D-3: 4 weeks are counted, from the week Kit was added to this one');

-- 5. M2 goals (D-4) --------------------------------------------------------------------------------
select is(pg_temp.signal('Kit', 'goals_reached'), 2,
  'AC1, D-4: 2 goals at or above target (an archived goal counts, a deleted one doesn''t)');
select is(pg_temp.signal('Kit', 'goals_total'), 3,
  'D-4: 3 goals in all (the deleted one left out)');

-- 6. M3 days within the limit (D-5) ----------------------------------------------------------------
select is(pg_temp.signal('Kit', 'days_within_limit'), 4,
  'AC1, D-5: 4 days within the limit (one over-limit day; a deleted entry, today and days before the limit don''t count)');
select is(pg_temp.signal('Kit', 'days_counted'), 5,
  'D-5: 5 days are counted, from the day the limit was set to yesterday');

-- 7. A child with nothing (AC3) ---------------------------------------------------------------------
select is((select (s.weeks_with_entry, s.goals_reached, s.goals_total, s.days_within_limit, s.days_counted)::text
           from private.learning_signals() s
           where s.child_label = 'child-' || left(md5(pg_temp.id('Max')::text), 8)),
  '(0,0,0,0,0)', 'AC3: Max, with no entries, goals or limit, shows zeros, not an error');
select is((select s.weeks_counted::integer from private.learning_signals() s
           where s.child_label = 'child-' || left(md5(pg_temp.id('Max')::text), 8)), 1,
  'AC3: Max was added this week, so 1 week is counted');

-- 8. Running it changes nothing (AC2) ---------------------------------------------------------------
create temporary table t_before as select pg_temp.all_rows() as n;
select count(*) from private.learning_signals();
select is(pg_temp.all_rows(), (select n from t_before), 'AC2: running the report leaves every table''s row count unchanged');

select * from finish();
rollback;
