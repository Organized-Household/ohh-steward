-- S7.1 Child home (DIP-S7.1 AC3; TC-7.1-3). Invented households only. A child signed in runs every
-- read Child home makes (and the others the DIP lists) against a sibling's budget, a parent's, an
-- other adult's and the household budget, and against another household: nothing comes back. The
-- same reads of the child's own budget return its rows, so the checks can't pass by returning
-- nothing at all. Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'child home tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(14);

-- Helpers ---------------------------------------------------------------------------
create temporary table t_ids (name text primary key, id uuid);

create function pg_temp.id(p_name text) returns uuid
language sql as $$ select id from t_ids where name = p_name $$;

create function pg_temp.add_person(p_household text, p_name text, p_role steward.person_role, p_birth date) returns uuid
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
  insert into t_ids values (p_name, v_household), (p_owner, v_owner),
    (p_name || '_house', (select id from steward.budgets where household_id = v_household and kind = 'household'));
  return v_household;
end $$;

create function pg_temp.budget_of(p_person text) returns uuid
language sql as $$ select id from steward.budgets where owner_person_id = pg_temp.id(p_person) and kind = 'personal' $$;

create function pg_temp.claims_for(p_person text) returns void
language plpgsql as $$
declare
  v_user uuid;
begin
  select auth_user_id into v_user from steward.people where id = pg_temp.id(p_person);
  perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
end $$;

-- Runs a statement as the named person under `authenticated`: 'ok:<rows>' or 'SQLSTATE message'.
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
    v_result := sqlstate || ' ' || sqlerrm;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

-- One count read as the named person under `authenticated`.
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

-- Gives a budget one of everything Child home reads: an account (a child already has their main
-- spending account), a goal, an expense, a month and, for a child's budget, an allowance schedule
-- with one entry. The expense is added by the budget's owner, or by the parent for the household's.
create function pg_temp.fill(p_budget uuid, p_writer text, p_child text default null) returns void
language plpgsql as $$
declare
  v_household uuid;
  v_account uuid := gen_random_uuid();
  v_schedule uuid := gen_random_uuid();
  v_today date := (now() at time zone 'America/Toronto')::date;
begin
  select household_id into v_household from steward.budgets where id = p_budget;
  if p_child is null then
    insert into steward.balance_records (id, household_id, budget_id, kind, name, currency, opening_balance)
      values (v_account, v_household, p_budget, 'account', 'Invented account', 'CAD', 40);
  else
    v_account := pg_temp.id(p_child || '_acct');
  end if;
  insert into steward.balance_records (household_id, budget_id, kind, name, currency, opening_balance, target_amount)
    values (v_household, p_budget, 'goal', 'Invented goal', 'CAD', 5, 150);
  insert into steward.periods (household_id, budget_id, start_date, end_date)
    values (v_household, p_budget, date_trunc('month', v_today)::date,
            (date_trunc('month', v_today) + interval '1 month - 1 day')::date);
  perform pg_temp.try_as(p_writer, format(
    'insert into steward.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on, direction) values (%L, %L, %L, 3, %L, %L, %L)',
    v_household, p_budget, v_account, 'Invented snack', v_today, 'expense'));
  if p_child is not null then
    insert into steward.allowance_schedules (id, household_id, budget_id, child_person_id, amount, frequency, day,
                                            start_date, destination_record_id)
      values (v_schedule, v_household, p_budget, pg_temp.id(p_child), 10, 'weekly', 6, v_today - 14, v_account);
    insert into steward.allowance_entries (household_id, budget_id, schedule_id, due_date, amount)
      values (v_household, p_budget, v_schedule, v_today - 7, 10);
    insert into steward.daily_limits (household_id, child_person_id, amount)
      values (v_household, pg_temp.id(p_child), 10);
  end if;
end $$;

create function pg_temp.add_child(p_household text, p_name text, p_birth date) returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  v_id := pg_temp.add_person(p_household, p_name, 'child', p_birth);
  insert into t_ids values (p_name || '_acct', (select id from steward.balance_records
                                                 where budget_id = pg_temp.budget_of(p_name) and is_main_spending));
  if pg_temp.id(p_name || '_acct') is null then
    insert into steward.balance_records (household_id, budget_id, kind, name, currency, opening_balance, is_main_spending)
      values (pg_temp.id(p_household), pg_temp.budget_of(p_name), 'account', 'Invented spending', 'CAD', 25, true);
    update t_ids set id = (select id from steward.balance_records where budget_id = pg_temp.budget_of(p_name) and is_main_spending)
      where name = p_name || '_acct';
  end if;
  return v_id;
end $$;

-- Every read Child home makes for one budget, as the named person, as one line of counts.
create function pg_temp.reads(p_person text, p_budget uuid) returns text
language plpgsql as $$
declare
  v_records uuid[];
  v_periods uuid[];
begin
  select array_agg(id) into v_records from steward.balance_records where budget_id = p_budget;
  select array_agg(id) into v_periods from steward.periods where budget_id = p_budget;
  return concat_ws(' ',
    'my_budgets:' || pg_temp.count_as(p_person, format('select count(*) from steward.my_budgets() where id = %L', p_budget)),
    'budgets:' || pg_temp.count_as(p_person, format('select count(*) from steward.budgets where id = %L', p_budget)),
    'records:' || pg_temp.count_as(p_person, format('select count(*) from steward.balance_records where budget_id = %L', p_budget)),
    'totals:' || pg_temp.count_as(p_person, format('select count(*) from steward.balance_record_totals where balance_record_id = any(%L::uuid[])', v_records)),
    'transactions:' || pg_temp.count_as(p_person, format('select count(*) from steward.transactions where budget_id = %L', p_budget)),
    'spending:' || pg_temp.count_as(p_person, format('select count(*) from steward.period_spending where period_id = any(%L::uuid[])', v_periods)),
    'schedules:' || pg_temp.count_as(p_person, format('select count(*) from steward.allowance_schedules where budget_id = %L', p_budget)),
    'entries:' || pg_temp.count_as(p_person, format('select count(*) from steward.allowance_entries where budget_id = %L', p_budget)));
end $$;

-- Invented households --------------------------------------------------------------
select pg_temp.make_household('Oaks', 'Pat');
select pg_temp.add_child('Oaks', 'Leo', '2014-05-01');
select pg_temp.add_child('Oaks', 'Mia', '2016-08-09');
select pg_temp.add_person('Oaks', 'Ana', 'other_adult', null);
select pg_temp.make_household('Pines', 'Ray');
select pg_temp.add_child('Pines', 'Kit', '2015-02-03');

select pg_temp.fill(pg_temp.budget_of('Leo'), 'Leo', 'Leo');
select pg_temp.fill(pg_temp.budget_of('Mia'), 'Mia', 'Mia');
select pg_temp.fill(pg_temp.budget_of('Pat'), 'Pat');
select pg_temp.fill(pg_temp.budget_of('Ana'), 'Ana');
select pg_temp.fill(pg_temp.id('Oaks_house'), 'Pat');
select pg_temp.fill(pg_temp.budget_of('Kit'), 'Kit', 'Kit');

-- The seeds are really there for the people allowed to see them, so "nothing" below means refused.
select is(pg_temp.reads('Mia', pg_temp.budget_of('Mia')),
  'my_budgets:1 budgets:1 records:2 totals:2 transactions:1 spending:1 schedules:1 entries:1',
  'a sibling''s budget holds an account, a goal, an expense, a month, an allowance and an entry');
select is(pg_temp.reads('Pat', pg_temp.id('Oaks_house')),
  'my_budgets:1 budgets:1 records:2 totals:2 transactions:1 spending:1 schedules:0 entries:0',
  'the household budget holds an account, a goal, an expense and a month (parents see it)');
select is(pg_temp.reads('Pat', pg_temp.budget_of('Pat')),
  'my_budgets:1 budgets:1 records:2 totals:2 transactions:1 spending:1 schedules:0 entries:0',
  'the parent''s budget holds an account, a goal, an expense and a month');
select is(pg_temp.reads('Ana', pg_temp.budget_of('Ana')),
  'my_budgets:1 budgets:1 records:2 totals:2 transactions:1 spending:1 schedules:0 entries:0',
  'the other adult''s budget holds an account, a goal, an expense and a month');

-- AC1, AC3: the child reads their own budget in full -------------------------------------
select is(pg_temp.reads('Leo', pg_temp.budget_of('Leo')),
  'my_budgets:1 budgets:1 records:2 totals:2 transactions:1 spending:1 schedules:1 entries:1',
  'the child reads every part of their own budget');
select is(pg_temp.count_as('Leo', format('select count(*) from steward.daily_limits where child_person_id = %L', pg_temp.id('Leo'))), 1::bigint,
  'the child reads their own daily limit');

-- AC3: nothing from any other budget, by any of the screen's reads ------------------------
select is(pg_temp.reads('Leo', pg_temp.budget_of('Mia')),
  'my_budgets:0 budgets:0 records:0 totals:0 transactions:0 spending:0 schedules:0 entries:0',
  'nothing from a sibling''s budget');
select is(pg_temp.reads('Leo', pg_temp.budget_of('Pat')),
  'my_budgets:0 budgets:0 records:0 totals:0 transactions:0 spending:0 schedules:0 entries:0',
  'nothing from a parent''s budget');
select is(pg_temp.reads('Leo', pg_temp.budget_of('Ana')),
  'my_budgets:0 budgets:0 records:0 totals:0 transactions:0 spending:0 schedules:0 entries:0',
  'nothing from the other adult''s budget');
select is(pg_temp.reads('Leo', pg_temp.id('Oaks_house')),
  'my_budgets:0 budgets:0 records:0 totals:0 transactions:0 spending:0 schedules:0 entries:0',
  'nothing from the household budget');
select is(pg_temp.reads('Leo', pg_temp.budget_of('Kit')),
  'my_budgets:0 budgets:0 records:0 totals:0 transactions:0 spending:0 schedules:0 entries:0',
  'nothing from a child''s budget in another household');
select is(pg_temp.count_as('Leo', format('select count(*) from steward.daily_limits where child_person_id <> %L', pg_temp.id('Leo'))), 0::bigint,
  'no other child''s daily limit');
select is(pg_temp.count_as('Leo', 'select count(*) from steward.my_budgets()'), 1::bigint,
  'my_budgets lists only the child''s own budget');
select is(pg_temp.count_as('Leo', format('select count(*) from steward.people where household_id = %L', pg_temp.id('Pines'))), 0::bigint,
  'no one from another household');

select * from finish();
rollback;
