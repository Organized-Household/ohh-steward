-- S6.5 Periods and first setup (DIP-S6.5 D-8). Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted
-- database), like the S2.5 access suite. The whole file stops here, which CI reports as a failure.
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'period tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(52);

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
language sql as $$ select id from steward.budgets where owner_person_id = pg_temp.id(p_person) $$;
create function pg_temp.household_budget(p_household text) returns uuid
language sql as $$ select id from steward.budgets where household_id = pg_temp.id(p_household) and kind = 'household' $$;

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
  select household_id into v_household from steward.budgets where id = p_budget;
  insert into steward.periods (household_id, budget_id, start_date, end_date)
    values (v_household, p_budget, pg_temp.month(p_offset),
            (pg_temp.month(p_offset) + interval '1 month' - interval '1 day')::date)
    returning id into v_period;
  for v_key in select jsonb_object_keys(p_lines) loop
    insert into steward.budget_lines (household_id, period_id, category_id, planned_amount)
      values (v_household, v_period, pg_temp.id(v_key), (p_lines ->> v_key)::numeric);
  end loop;
  return v_period;
end $$;

create function pg_temp.period_at(p_budget uuid, p_offset int) returns uuid
language sql as $$ select id from steward.periods where budget_id = p_budget and start_date = pg_temp.month(p_offset) $$;
create function pg_temp.period_count(p_budget uuid) returns bigint
language sql as $$ select count(*) from steward.periods where budget_id = p_budget $$;
create function pg_temp.planned(p_period uuid, p_category text) returns numeric
language sql as $$ select planned_amount from steward.budget_lines where period_id = p_period and category_id = pg_temp.id(p_category) $$;

-- Lines as set_up_budget and save_plan take them.
create function pg_temp.lines(p_lines jsonb) returns text
language sql as $$
  select coalesce(jsonb_agg(jsonb_build_object('category_id', pg_temp.id(k), 'planned_amount', p_lines -> k)), '[]'::jsonb)::text
  from jsonb_object_keys(p_lines) k
$$;

-- Setup ------------------------------------------------------------------------------
select pg_temp.make_household('Oaks', 'Pat');
select pg_temp.add_person('Oaks', 'Sam', 'parent');
select pg_temp.add_person('Oaks', 'Kit', 'child', (current_date - interval '10 years')::date);
select pg_temp.add_person('Oaks', 'Ada', 'other_adult');
select pg_temp.add_person('Oaks', 'Bo', 'other_adult');
select pg_temp.make_household('Elms', 'Eve');

insert into steward.categories (household_id, name) values
  (pg_temp.id('Oaks'), 'Food'), (pg_temp.id('Oaks'), 'Fun'), (pg_temp.id('Oaks'), 'Old');
insert into t_ids select name, id from steward.categories where household_id = pg_temp.id('Oaks');
insert into steward.categories (household_id, name) values (pg_temp.id('Elms'), 'Theirs');
insert into t_ids select name, id from steward.categories where household_id = pg_temp.id('Elms');

-- 1. First setup (AC1, AC4) ---------------------------------------------------------------
select is(pg_temp.try_as('Sam', format('select * from steward.set_up_budget(%L, %L::jsonb)',
  pg_temp.budget_of('Pat'), pg_temp.lines('{"Food": 1}'))), '42501',
  'AC4: the other parent can view but not edit Pat''s budget, so first setup is refused');
select is(pg_temp.error_as('Ada', format('select * from steward.set_up_budget(%L, %L::jsonb)',
  pg_temp.household_budget('Oaks'), pg_temp.lines('{"Food": 1}'))), 'P0001 budget_unavailable',
  'AC4: an other adult can''t see the household budget, so first setup is refused');
select is(pg_temp.error_as('Eve', format('select * from steward.set_up_budget(%L, %L::jsonb)',
  pg_temp.budget_of('Pat'), pg_temp.lines('{"Food": 1}'))), 'P0001 budget_unavailable',
  'AC4: someone from another household is refused');

select is(pg_temp.try_as('Pat', format('select * from steward.set_up_budget(%L, %L::jsonb)',
  pg_temp.budget_of('Pat'), pg_temp.lines('{"Food": 300, "Fun": 50.25}'))), 'ok:1',
  'AC1: the owner''s first setup returns this month''s period');
select is((select start_date from steward.periods where budget_id = pg_temp.budget_of('Pat')), pg_temp.month(0),
  'AC1: the period starts on the first of this month in the household time zone');
select is((select end_date from steward.periods where budget_id = pg_temp.budget_of('Pat')),
  (pg_temp.month(1) - 1),
  'AC1: and ends on the month''s last day');
select is(pg_temp.planned(pg_temp.period_at(pg_temp.budget_of('Pat'), 0), 'Food'), 300.00::numeric,
  'AC1: Food is planned at 300');
select is(pg_temp.planned(pg_temp.period_at(pg_temp.budget_of('Pat'), 0), 'Fun'), 50.25::numeric,
  'AC1: Fun is planned at 50.25');
select is(pg_temp.error_as('Pat', format('select * from steward.set_up_budget(%L, %L::jsonb)',
  pg_temp.budget_of('Pat'), pg_temp.lines('{"Food": 1}'))), 'P0001 already_set_up',
  'AC1: first setup runs once; a second gets already_set_up');
select is(pg_temp.period_count(pg_temp.budget_of('Pat')), 1::bigint,
  'AC1: still one period');

-- Refused first setups save nothing (AC4).
update steward.categories set deleted_at = now() where id = pg_temp.id('Old');
select is(pg_temp.try_as('Pat', format('select * from steward.set_up_budget(%L, %L::jsonb)',
  pg_temp.household_budget('Oaks'), pg_temp.lines('{"Food": -1}'))), '23514',
  'AC4: a negative planned amount is refused');
select is(pg_temp.try_as('Pat', format('select * from steward.set_up_budget(%L, %L::jsonb)',
  pg_temp.household_budget('Oaks'), format('[{"category_id": "%s", "planned_amount": "abc"}]', pg_temp.id('Food')))), '22P02',
  'AC4: a planned amount that isn''t a number is refused');
select is(pg_temp.error_as('Pat', format('select * from steward.set_up_budget(%L, %L::jsonb)',
  pg_temp.household_budget('Oaks'), pg_temp.lines('{"Food": 10, "Old": 5}'))), 'P0001 category_unavailable',
  'a deleted category is refused');
select is(pg_temp.error_as('Pat', format('select * from steward.set_up_budget(%L, %L::jsonb)',
  pg_temp.household_budget('Oaks'), pg_temp.lines('{"Theirs": 5}'))), 'P0001 category_unavailable',
  'another household''s category is refused');
select is(pg_temp.period_count(pg_temp.household_budget('Oaks')), 0::bigint,
  'AC4: the refused first setups left no period behind');

-- 2. Rolling forward (AC2) -----------------------------------------------------------------
-- Kit's budget: last month planned Food 20, Fun 10 and Old 5 (Old was deleted since).
select pg_temp.make_period(pg_temp.budget_of('Kit'), -1, '{"Food": 20, "Fun": 10, "Old": 5}');
select is(pg_temp.count_as('Eve', format('select count(*) from steward.ensure_period(%L)', pg_temp.budget_of('Kit'))), 0::bigint,
  'someone who can''t view the budget gets no row');
select is(pg_temp.count_as('Ada', format('select count(*) from steward.ensure_period(%L)', pg_temp.budget_of('Kit'))), 0::bigint,
  'an other adult can''t view a child''s budget: no row');
select is(pg_temp.period_count(pg_temp.budget_of('Kit')), 1::bigint,
  'and nothing was written for them');

select is(pg_temp.count_as('Pat', format('select count(*) from steward.ensure_period(%L)', pg_temp.budget_of('Kit'))), 1::bigint,
  'AC2: a parent opening the child''s budget in a new month gets this month''s period');
select is(pg_temp.period_count(pg_temp.budget_of('Kit')), 2::bigint,
  'AC2: this month was made');
select is(pg_temp.planned(pg_temp.period_at(pg_temp.budget_of('Kit'), 0), 'Food'), 20.00::numeric,
  'AC2: Food copied from last month');
select is(pg_temp.planned(pg_temp.period_at(pg_temp.budget_of('Kit'), 0), 'Fun'), 10.00::numeric,
  'AC2: Fun copied from last month');
select is(pg_temp.planned(pg_temp.period_at(pg_temp.budget_of('Kit'), 0), 'Old'), null::numeric,
  'a deleted category isn''t carried forward');
select is((select count(*) from steward.audit_events
           where table_name = 'budget_lines' and kind = 'child_budget_edit'
             and budget_id = pg_temp.budget_of('Kit') and actor_person_id = pg_temp.id('Pat')
             and after ->> 'period_id' = pg_temp.period_at(pg_temp.budget_of('Kit'), 0)::text), 2::bigint,
  'reviewer note 1: the copy into a child''s budget is in history with the parent as the actor');

select is(pg_temp.count_as('Kit', format('select count(*) from steward.ensure_period(%L)', pg_temp.budget_of('Kit'))), 1::bigint,
  'AC2: opening it again returns the same month');
select is(pg_temp.period_count(pg_temp.budget_of('Kit')), 2::bigint,
  'AC2: no second period');
select is((select count(*) from steward.budget_lines where period_id = pg_temp.period_at(pg_temp.budget_of('Kit'), 0)), 2::bigint,
  'AC2: the plan was copied once only');

select is(pg_temp.try_as('Pat', format('select steward.save_plan(%L, %L::jsonb)',
  pg_temp.period_at(pg_temp.budget_of('Kit'), 0), pg_temp.lines('{"Food": 99}'))), 'ok:1',
  'a parent changes this month''s plan for the child');
select is(pg_temp.count_as('Pat', format('select count(*) from steward.ensure_period(%L)', pg_temp.budget_of('Kit'))), 1::bigint,
  'AC2: opening it again after the change');
select is(pg_temp.planned(pg_temp.period_at(pg_temp.budget_of('Kit'), 0), 'Food'), 99.00::numeric,
  'AC2: a changed amount isn''t overwritten by a later open');

-- Months nobody opened (B-3): Ada's budget is four months old, its last period three months ago.
update steward.budgets set created_at = now() - interval '4 months' where id = pg_temp.budget_of('Ada');
select pg_temp.make_period(pg_temp.budget_of('Ada'), -3, '{"Food": 7}');
select is(pg_temp.count_as('Ada', format('select count(*) from steward.ensure_period(%L)', pg_temp.budget_of('Ada'))), 1::bigint,
  'B-3: opening after three missed months returns this month');
select is(pg_temp.period_count(pg_temp.budget_of('Ada')), 4::bigint,
  'B-3: the two months in between and this month were made');
select is((select count(*) from steward.budget_lines bl join steward.periods p on p.id = bl.period_id
           where p.budget_id = pg_temp.budget_of('Ada') and bl.planned_amount = 7), 4::bigint,
  'B-3: each month copied the one before');

-- The loop never starts before the budget's first month (reviewer note 2), and someone with view
-- rights only rolls forward (B-2): Pat opens Sam's budget (parent visibility on).
select pg_temp.make_period(pg_temp.budget_of('Sam'), -3, '{"Food": 1}');
select is(pg_temp.try_as('Pat', format(
  'insert into steward.periods (household_id, budget_id, start_date, end_date) values (%L, %L, %L, %L)',
  pg_temp.id('Oaks'), pg_temp.budget_of('Sam'), pg_temp.month(-1), pg_temp.month(0) - 1)), '42501',
  'B-2: Pat can''t make a period in Sam''s budget himself');
select is(pg_temp.count_as('Pat', format('select count(*) from steward.ensure_period(%L)', pg_temp.budget_of('Sam'))), 1::bigint,
  'B-2: but opening Sam''s budget rolls it forward to this month');
select is(pg_temp.period_count(pg_temp.budget_of('Sam')), 2::bigint,
  'reviewer note 2: no month before the budget was created is made');

-- No period yet, and an archived budget.
select is(pg_temp.count_as('Eve', format('select count(*) from steward.ensure_period(%L)', pg_temp.budget_of('Eve'))), 0::bigint,
  'a budget with no period returns no row (first setup is needed)');
select is(pg_temp.period_count(pg_temp.budget_of('Eve')), 0::bigint,
  'and gets no period');
select pg_temp.make_period(pg_temp.budget_of('Bo'), -1, '{"Food": 3}');
update steward.budgets set archived_at = now() where id = pg_temp.budget_of('Bo');
select is(pg_temp.count_as('Bo', format('select count(*) from steward.ensure_period(%L)', pg_temp.budget_of('Bo'))), 0::bigint,
  'an archived budget gets no row');
select is(pg_temp.period_count(pg_temp.budget_of('Bo')), 1::bigint,
  'and no new month');
select is(pg_temp.error_as('Bo', format('select steward.set_up_budget(%L, %L::jsonb)',
  pg_temp.budget_of('Bo'), pg_temp.lines('{"Food": 1}'))), 'P0001 budget_unavailable',
  'first setup refuses an archived budget');

-- 3. Past periods (AC3) ------------------------------------------------------------------------
select is(pg_temp.count_as('Pat', format('select count(*) from steward.budget_lines where period_id = %L',
  pg_temp.period_at(pg_temp.budget_of('Kit'), -1))), 3::bigint,
  'AC3: last month''s plan reads back by period, deleted category included');
select is(pg_temp.count_as('Eve', format('select count(*) from steward.budget_lines where period_id = %L',
  pg_temp.period_at(pg_temp.budget_of('Kit'), -1))), 0::bigint,
  'AC3: someone who can''t view the budget reads none');

-- 4. Plan changes refused (AC4) --------------------------------------------------------------
select is(pg_temp.try_as('Pat', format('select steward.save_plan(%L, %L::jsonb)',
  pg_temp.period_at(pg_temp.budget_of('Kit'), 0), pg_temp.lines('{"Food": -5}'))), '23514',
  'AC4: a negative amount in a plan change is refused');
select is(pg_temp.try_as('Pat', format('select steward.save_plan(%L, %L::jsonb)',
  pg_temp.period_at(pg_temp.budget_of('Kit'), 0), format('[{"category_id": "%s", "planned_amount": "ten"}]', pg_temp.id('Food')))), '22P02',
  'AC4: a planned amount that isn''t a number is refused');
select is(pg_temp.try_as('Sam', format('select steward.save_plan(%L, %L::jsonb)',
  pg_temp.period_at(pg_temp.budget_of('Pat'), 0), pg_temp.lines('{"Food": 1}'))), '42501',
  'AC4: the other parent can''t change Pat''s plan');
select is(pg_temp.error_as('Eve', format('select steward.save_plan(%L, %L::jsonb)',
  pg_temp.period_at(pg_temp.budget_of('Pat'), 0), pg_temp.lines('{"Theirs": 1}'))), 'P0001 period_unavailable',
  'AC4: someone from another household can''t find the period');
select is(pg_temp.error_as('Pat', format('select steward.save_plan(%L, %L::jsonb)',
  pg_temp.period_at(pg_temp.budget_of('Kit'), 0), pg_temp.lines('{"Old": 1}'))), 'P0001 category_unavailable',
  'a plan change with a deleted category is refused');
select is(pg_temp.planned(pg_temp.period_at(pg_temp.budget_of('Kit'), 0), 'Food'), 99.00::numeric,
  'AC4: the refused changes saved nothing');
select is(pg_temp.planned(pg_temp.period_at(pg_temp.budget_of('Pat'), 0), 'Food'), 300.00::numeric,
  'AC4: Pat''s plan is as he left it');
select is(pg_temp.try_as('Kit', format('select steward.save_plan(%L, %L::jsonb)',
  pg_temp.period_at(pg_temp.budget_of('Kit'), 0), pg_temp.lines('{"Fun": 12.5}'))), 'ok:1',
  'a child under 18 changes their own plan');
select is(pg_temp.planned(pg_temp.period_at(pg_temp.budget_of('Kit'), 0), 'Fun'), 12.50::numeric,
  'and it is saved');

select * from finish();
rollback;
