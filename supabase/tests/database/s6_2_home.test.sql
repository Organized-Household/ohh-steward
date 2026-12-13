-- S6.2 Budget home: the period_spending view (DIP-S6.2 D-1, D-8). Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted
-- database), like the S2.5 access suite. The whole file stops here, which CI reports as a failure.
do $$
begin
  if exists (select 1 from public.households) then
    raise exception 'period tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(23);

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
  insert into public.households (id, name, owner_person_id, time_zone)
    values (v_household, p_name, v_owner, 'America/Toronto');
  insert into public.people (id, household_id, auth_user_id, display_name, role, sign_in_type)
    values (v_owner, v_household, v_user, p_owner, 'parent', 'email');
  set constraints all immediate;
  insert into t_ids values (p_name, v_household), (p_owner, v_owner);
  return v_household;
end $$;

create function pg_temp.add_person(p_household text, p_name text, p_role public.person_role,
                                   p_birth date default null) returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email)
    values (v_user, 'authenticated', 'authenticated', v_user::text || '@example.invalid');
  insert into public.people (id, household_id, auth_user_id, display_name, role, sign_in_type, birth_date)
    values (v_id, pg_temp.id(p_household), v_user, p_name, p_role, 'email', p_birth);
  insert into t_ids values (p_name, v_id);
  return v_id;
end $$;

-- Points request.jwt.claims at the named person (ids looked up before any role switch).
create function pg_temp.claims_for(p_person text) returns void
language plpgsql as $$
declare
  v_user uuid;
begin
  select auth_user_id into v_user from public.people where id = pg_temp.id(p_person);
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


-- The SQLSTATE of a setup-level statement, or 'ok'.
create function pg_temp.state_of(p_sql text) returns text
language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate;
end $$;

-- Ids of budgets and the first value of a query as the named person.
create function pg_temp.budget_of(p_person text) returns uuid
language sql as $$ select id from public.budgets where owner_person_id = pg_temp.id(p_person) $$;
create function pg_temp.household_budget(p_household text) returns uuid
language sql as $$ select id from public.budgets where household_id = pg_temp.id(p_household) and kind = 'household' $$;

-- The SQLSTATE and message of a statement run as the named person, or 'ok:<rows>'.
create function pg_temp.error_as(p_person text, p_sql text) returns text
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
    v_result := sqlstate || ' ' || sqlerrm;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

-- This month and a month n months away, in the household's time zone (America/Toronto).
create function pg_temp.month(p_offset int default 0) returns date
language sql as $$
  select (date_trunc('month', (now() at time zone 'America/Toronto')) + make_interval(months => p_offset))::date
$$;

-- A period made directly (as the test owner), with planned amounts by category name.
create function pg_temp.make_period(p_budget uuid, p_offset int, p_lines jsonb) returns uuid
language plpgsql as $$
declare
  v_household uuid;
  v_period uuid;
  v_key text;
begin
  select household_id into v_household from public.budgets where id = p_budget;
  insert into public.periods (household_id, budget_id, start_date, end_date)
    values (v_household, p_budget, pg_temp.month(p_offset),
            (pg_temp.month(p_offset) + interval '1 month' - interval '1 day')::date)
    returning id into v_period;
  for v_key in select jsonb_object_keys(p_lines) loop
    insert into public.budget_lines (household_id, period_id, category_id, planned_amount)
      values (v_household, v_period, pg_temp.id(v_key), (p_lines ->> v_key)::numeric);
  end loop;
  return v_period;
end $$;

create function pg_temp.period_at(p_budget uuid, p_offset int) returns uuid
language sql as $$ select id from public.periods where budget_id = p_budget and start_date = pg_temp.month(p_offset) $$;
create function pg_temp.period_count(p_budget uuid) returns bigint
language sql as $$ select count(*) from public.periods where budget_id = p_budget $$;
create function pg_temp.planned(p_period uuid, p_category text) returns numeric
language sql as $$ select planned_amount from public.budget_lines where period_id = p_period and category_id = pg_temp.id(p_category) $$;

-- Lines as set_up_budget and save_plan take them.
create function pg_temp.lines(p_lines jsonb) returns text
language sql as $$
  select coalesce(jsonb_agg(jsonb_build_object('category_id', pg_temp.id(k), 'planned_amount', p_lines -> k)), '[]'::jsonb)::text
  from jsonb_object_keys(p_lines) k
$$;
-- A balance record made directly (as the test owner).
create function pg_temp.make_account(p_budget uuid) returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  insert into public.balance_records (household_id, budget_id, kind, name, currency, opening_balance)
    select household_id, id, 'account', 'Cash', currency, 0 from public.budgets where id = p_budget
    returning id into v_id;
  return v_id;
end $$;

-- A transaction made directly, signed in as the named person (the trigger needs one); the
-- category by name or null, the day as a month offset and day of month.
create function pg_temp.spend(p_person text, p_budget uuid, p_category text, p_amount numeric,
                              p_offset int, p_day int default 5,
                              p_direction public.transaction_direction default 'expense') returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  perform pg_temp.claims_for(p_person);
  insert into public.transactions (household_id, budget_id, balance_record_id, category_id, direction,
                                   amount, description, occurred_on)
    select b.household_id, b.id,
           (select id from public.balance_records where budget_id = b.id limit 1),
           case when p_category is null then null else pg_temp.id(p_category) end,
           p_direction, p_amount, 'Test', pg_temp.month(p_offset) + (p_day - 1)
    from public.budgets b where b.id = p_budget
    returning id into v_id;
  perform set_config('request.jwt.claims', '', true);
  return v_id;
end $$;

-- What the named person reads from the view for a budget, month and category (null = none).
create function pg_temp.spent_as(p_person text, p_budget uuid, p_offset int, p_category text) returns numeric
language plpgsql as $$
declare
  v_category uuid := case when p_category is null then null else pg_temp.id(p_category) end;
  v_month date := pg_temp.month(p_offset);
  v_spent numeric;
begin
  perform pg_temp.claims_for(p_person);
  set local role authenticated;
  select s.spent into v_spent
  from public.period_spending s
  join public.periods p on p.id = s.period_id
  where s.budget_id = p_budget and p.start_date = v_month
    and s.category_id is not distinct from v_category;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v_spent;
end $$;

-- Rows of the view an anonymous caller gets.
create function pg_temp.anon_rows() returns bigint
language plpgsql as $$
declare
  v_count bigint;
begin
  set local role anon;
  select count(*) into v_count from public.period_spending;
  reset role;
  return v_count;
end $$;

create function pg_temp.rows_as(p_person text, p_budget uuid) returns bigint
language sql as $$
  select pg_temp.count_as(p_person, format('select count(*) from public.period_spending where budget_id = %L', p_budget))
$$;

-- Setup ------------------------------------------------------------------------------
select pg_temp.make_household('Oaks', 'Pat');
select pg_temp.add_person('Oaks', 'Sam', 'parent');
select pg_temp.add_person('Oaks', 'Kit', 'child', (current_date - interval '10 years')::date);
select pg_temp.add_person('Oaks', 'Ada', 'other_adult');
select pg_temp.make_household('Elms', 'Eve');
insert into public.categories (household_id, name) values (pg_temp.id('Oaks'), 'Food'), (pg_temp.id('Oaks'), 'Fun');
insert into t_ids select name, id from public.categories where household_id = pg_temp.id('Oaks');

select pg_temp.make_account(pg_temp.budget_of('Kit'));
select pg_temp.make_account(pg_temp.budget_of('Pat'));
select pg_temp.make_account(pg_temp.budget_of('Ada'));
select pg_temp.make_period(pg_temp.budget_of('Kit'), -1, '{"Food": 40}');
select pg_temp.make_period(pg_temp.budget_of('Kit'), 0, '{"Food": 40, "Fun": 10}');
select pg_temp.make_period(pg_temp.budget_of('Pat'), 0, '{"Food": 300}');
select pg_temp.make_period(pg_temp.budget_of('Ada'), 0, '{"Food": 100}');

-- Kit's budget: this month Food 10 + 5.50, Fun 7, no category 3; income and a deleted
-- expense that must not count; last month Food 20; next month (no period yet) Food 1.
select pg_temp.spend('Pat', pg_temp.budget_of('Kit'), 'Food', 10, 0, 1);
select pg_temp.spend('Pat', pg_temp.budget_of('Kit'), 'Food', 5.50, 0, 28);
select pg_temp.spend('Kit', pg_temp.budget_of('Kit'), 'Fun', 7, 0);
select pg_temp.spend('Kit', pg_temp.budget_of('Kit'), null, 3, 0);
select pg_temp.spend('Pat', pg_temp.budget_of('Kit'), 'Food', 100, 0, 5, 'income');
select pg_temp.spend('Pat', pg_temp.budget_of('Kit'), 'Food', 50, 0);
select pg_temp.claims_for('Pat');
update public.transactions set deleted_at = now() where budget_id = pg_temp.budget_of('Kit') and amount = 50;
select set_config('request.jwt.claims', '', true);
select pg_temp.spend('Pat', pg_temp.budget_of('Kit'), 'Food', 20, -1, 28);
select pg_temp.spend('Pat', pg_temp.budget_of('Kit'), 'Food', 1, 1, 1);
select pg_temp.spend('Pat', pg_temp.budget_of('Pat'), 'Food', 60, 0);
select pg_temp.spend('Ada', pg_temp.budget_of('Ada'), 'Food', 25, 0);

-- 1. Sums (AC1) ---------------------------------------------------------------------------
select is(pg_temp.spent_as('Pat', pg_temp.budget_of('Kit'), 0, 'Food'), 15.50::numeric,
  'AC1: Food this month is the two expenses; income and the deleted expense are left out');
select is(pg_temp.spent_as('Pat', pg_temp.budget_of('Kit'), 0, 'Fun'), 7.00::numeric,
  'AC1: Fun this month, including what the child added');
select is(pg_temp.spent_as('Pat', pg_temp.budget_of('Kit'), 0, null), 3.00::numeric,
  'AC1: spending with no category is one row with no category');
select is(pg_temp.spent_as('Pat', pg_temp.budget_of('Kit'), -1, 'Food'), 20.00::numeric,
  'AC1: last month''s spending stays in last month (dates on the last day count)');
select is(pg_temp.rows_as('Pat', pg_temp.budget_of('Kit')), 4::bigint,
  'AC1: four rows for Kit: three this month, one last month; next month has no period');
select is(pg_temp.count_as('Pat', format(
  'select count(*) from public.period_spending s join public.periods p on p.id = s.period_id where s.budget_id = %L and p.start_date = %L',
  pg_temp.budget_of('Kit'), pg_temp.month(0))), 3::bigint,
  'AC1: this month: Food, Fun and no category');

-- 2. Who sees which rows (AC3) -------------------------------------------------------------
select is(pg_temp.rows_as('Kit', pg_temp.budget_of('Kit')), 4::bigint, 'the child sees their own budget''s rows');
select is(pg_temp.rows_as('Sam', pg_temp.budget_of('Kit')), 4::bigint, 'the other parent sees a child''s rows');
select is(pg_temp.rows_as('Ada', pg_temp.budget_of('Kit')), 0::bigint,
  'AC3: an other adult gets no row for a child''s budget');
select is(pg_temp.rows_as('Eve', pg_temp.budget_of('Kit')), 0::bigint,
  'AC3: someone from another household gets no row');
select is(pg_temp.rows_as('Kit', pg_temp.budget_of('Pat')), 0::bigint,
  'AC3: a child gets no row for a parent''s budget');
select is(pg_temp.rows_as('Sam', pg_temp.budget_of('Pat')), 1::bigint,
  'the other parent sees Pat''s rows while parent visibility is on');
update public.households set parent_visibility = false where id = pg_temp.id('Oaks');
select is(pg_temp.rows_as('Sam', pg_temp.budget_of('Pat')), 0::bigint,
  'AC3: with parent visibility off, the other parent gets no row');
select is(pg_temp.rows_as('Pat', pg_temp.budget_of('Pat')), 1::bigint, 'Pat still sees their own');
select is(pg_temp.rows_as('Pat', pg_temp.budget_of('Ada')), 0::bigint,
  'AC3: a parent gets no row for an other adult''s budget');
select is(pg_temp.rows_as('Ada', pg_temp.budget_of('Ada')), 1::bigint, 'an other adult sees their own');
select is(pg_temp.anon_rows(), 0::bigint, 'AC3: anon gets no row');

-- 3. Archived budgets (reviewer note) -----------------------------------------------------
update public.budgets set archived_at = now() where id = pg_temp.budget_of('Ada');
select is(pg_temp.rows_as('Ada', pg_temp.budget_of('Ada')), 0::bigint, 'an archived budget gives no row');
update public.budgets set deleted_at = now() where id = pg_temp.budget_of('Pat');
select is(pg_temp.rows_as('Pat', pg_temp.budget_of('Pat')), 0::bigint, 'a deleted budget gives no row');

-- 4. The view itself ----------------------------------------------------------------------
select ok((select 'security_invoker=true' = any (reloptions) from pg_class where oid = 'public.period_spending'::regclass),
  'the view runs with the caller''s rights');
select ok(has_table_privilege('authenticated', 'public.period_spending', 'select'), 'authenticated can read it');
select ok(not has_table_privilege('authenticated', 'public.period_spending', 'insert')
      and not has_table_privilege('authenticated', 'public.period_spending', 'update')
      and not has_table_privilege('authenticated', 'public.period_spending', 'delete'),
  'it has no write grant');
select ok(not has_table_privilege('anon', 'public.period_spending', 'insert'), 'anon has no write grant');

select * from finish();
rollback;
