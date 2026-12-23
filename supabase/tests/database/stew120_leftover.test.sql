-- STEW-120 Leftover to savings: moving last month's leftover from the main spending account into a
-- savings account or goal once, and every refusal (DIP-STEW-120 D-1 to D-9).
-- Invented names only. Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted
-- database), like the S2.5 access suite. The whole file stops here, which CI reports as a failure.
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'leftover tests: the database is not empty; they run only on a fresh local database';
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
create function pg_temp.make_period(p_name text, p_budget uuid, p_offset int, p_lines jsonb) returns uuid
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
  insert into t_ids values (p_name, v_period);
  return v_period;
end $$;

-- A balance record made directly (as the test owner).
create function pg_temp.make_record(p_name text, p_budget uuid, p_kind steward.balance_record_kind,
                                    p_opening numeric default 0, p_main boolean default false) returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  insert into steward.balance_records (household_id, budget_id, kind, name, currency, opening_balance,
                                      target_amount, is_main_spending)
    select household_id, id, p_kind, p_name, currency, p_opening,
           case when p_kind = 'goal' then 500 end, p_main
    from steward.budgets where id = p_budget
    returning id into v_id;
  insert into t_ids values (p_name, v_id);
  return v_id;
end $$;

-- An entry made directly in a named record, signed in as the named person (the trigger needs one).
create function pg_temp.entry(p_person text, p_record text, p_category text, p_amount numeric,
                              p_offset int, p_direction steward.transaction_direction default 'expense')
returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  perform pg_temp.claims_for(p_person);
  insert into steward.transactions (household_id, budget_id, balance_record_id, category_id, direction,
                                   amount, description, occurred_on)
    select r.household_id, r.budget_id, r.id, pg_temp.id(p_category), p_direction, p_amount, 'Test',
           pg_temp.month(p_offset) + 4
    from steward.balance_records r where r.id = pg_temp.id(p_record)
    returning id into v_id;
  perform set_config('request.jwt.claims', '', true);
  return v_id;
end $$;

-- The call that moves a leftover, as SQL for error_as.
create function pg_temp.move_sql(p_period text, p_to text, p_amount numeric) returns text
language sql as $$
  select format('select steward.move_leftover(%L, %L, %s)', pg_temp.id(p_period), pg_temp.id(p_to), p_amount)
$$;

create function pg_temp.balance(p_record text) returns numeric
language sql as $$ select current_balance from steward.balance_record_totals where balance_record_id = pg_temp.id(p_record) $$;
create function pg_temp.pairs(p_budget text) returns bigint
language sql as $$ select count(*) from steward.transactions where budget_id = pg_temp.id(p_budget) and transfer_id is not null $$;
create function pg_temp.moves(p_budget text) returns bigint
language sql as $$ select count(*) from steward.leftover_moves where budget_id = pg_temp.id(p_budget) $$;
create function pg_temp.last_month() returns text
language sql as $$ select trim(to_char(pg_temp.month(-1), 'FMMonth')) $$;

-- Setup ------------------------------------------------------------------------------
select pg_temp.make_household('Oaks', 'Pat');
select pg_temp.add_person('Oaks', 'Sam', 'parent');
select pg_temp.add_person('Oaks', 'Kit', 'child', (current_date - interval '10 years')::date);
select pg_temp.add_person('Oaks', 'Lee', 'child', (current_date - interval '20 years')::date);
select pg_temp.add_person('Oaks', 'Ada', 'other_adult');
select pg_temp.make_household('Elms', 'Eve');
update steward.people set first_signed_in_at = now() where id = pg_temp.id('Lee');
insert into steward.categories (household_id, name) values (pg_temp.id('Oaks'), 'Food');
insert into steward.categories (household_id, name, kind) values (pg_temp.id('Oaks'), 'Pay', 'income');
insert into t_ids select name, id from steward.categories;
insert into t_ids values
  ('KitB', pg_temp.budget_of('Kit')), ('LeeB', pg_temp.budget_of('Lee')), ('AdaB', pg_temp.budget_of('Ada')),
  ('PatB', pg_temp.budget_of('Pat')), ('HomeB', pg_temp.household_budget('Oaks'));

-- Kit (10): last month planned Food 50 and Pay 500 (Money in, left out); spent 12 on Food, plus a
-- deleted 5 and 500 received, so 38 is left. The month before and this month also exist.
select pg_temp.make_record('KitCash', pg_temp.id('KitB'), 'account', 100, true);
select pg_temp.make_record('KitSpare', pg_temp.id('KitB'), 'account', 0);
select pg_temp.make_record('KitPiggy', pg_temp.id('KitB'), 'savings', 0);
select pg_temp.make_record('KitBike', pg_temp.id('KitB'), 'goal', 0);
select pg_temp.make_record('KitOld', pg_temp.id('KitB'), 'savings', 0);
update steward.balance_records set archived_at = now() where id = pg_temp.id('KitOld');
select pg_temp.make_period('KitP2', pg_temp.id('KitB'), -2, '{"Food": 30}');
select pg_temp.make_period('KitP1', pg_temp.id('KitB'), -1, '{"Food": 50, "Pay": 500}');
select pg_temp.make_period('KitP0', pg_temp.id('KitB'), 0, '{"Food": 20}');
select pg_temp.entry('Kit', 'KitCash', 'Food', 12, -1);
select pg_temp.entry('Kit', 'KitCash', 'Pay', 500, -1, 'income');
insert into t_ids values ('KitGone', pg_temp.entry('Kit', 'KitCash', 'Food', 5, -1));
select pg_temp.claims_for('Kit');
update steward.transactions set deleted_at = now() where id = pg_temp.id('KitGone');
select set_config('request.jwt.claims', '', true);
insert into steward.daily_limits (household_id, child_person_id, amount) values (pg_temp.id('Oaks'), pg_temp.id('Kit'), 5);

-- Lee (20, signed in): 40 left last month.
select pg_temp.make_record('LeeCash', pg_temp.id('LeeB'), 'account', 50, true);
select pg_temp.make_record('LeeCar', pg_temp.id('LeeB'), 'goal', 0);
select pg_temp.make_period('LeeP1', pg_temp.id('LeeB'), -1, '{"Food": 40}');
-- Ada (other adult): 20 left last month.
select pg_temp.make_record('AdaCash', pg_temp.id('AdaB'), 'account', 50, true);
select pg_temp.make_record('AdaTrip', pg_temp.id('AdaB'), 'goal', 0);
select pg_temp.make_period('AdaP1', pg_temp.id('AdaB'), -1, '{"Food": 20}');
-- Pat's own budget: savings only, no spending account.
select pg_temp.make_record('PatSave', pg_temp.id('PatB'), 'savings', 0);
select pg_temp.make_period('PatP1', pg_temp.id('PatB'), -1, '{"Food": 30}');
-- Household budget: 100 left last month, but only 10 in the account.
select pg_temp.make_record('HomeCash', pg_temp.id('HomeB'), 'account', 10, true);
select pg_temp.make_record('HomeTrip', pg_temp.id('HomeB'), 'goal', 0);
select pg_temp.make_period('HomeP1', pg_temp.id('HomeB'), -1, '{"Food": 100}');

select plan(43);

-- 1. Definer rules and grants (D-9 1) ----------------------------------------------------------
select ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc
           where oid = 'steward.move_leftover(uuid, uuid, numeric)'::regprocedure),
  'D-9 1: move_leftover runs as definer with an empty search_path');
select ok(not has_function_privilege('anon', 'steward.move_leftover(uuid, uuid, numeric)', 'execute'),
  'D-9 1: anon can''t call move_leftover');
select ok(has_function_privilege('authenticated', 'steward.move_leftover(uuid, uuid, numeric)', 'execute'),
  'D-9 1: a signed-in person can call move_leftover');
select is(pg_get_function_identity_arguments('steward.move_leftover(uuid, uuid, numeric)'::regprocedure),
  'p_period_id uuid, p_to_id uuid, p_amount numeric',
  'D-9 1: who moves is never a parameter');

-- 2. Amount checks (D-5) ---------------------------------------------------------------------
select is(pg_temp.error_as('Kit', pg_temp.move_sql('KitP1', 'KitPiggy', 0)), 'P0001 amount_invalid', 'D-5: zero is refused');
select is(pg_temp.error_as('Kit', pg_temp.move_sql('KitP1', 'KitPiggy', -5)), 'P0001 amount_invalid', 'D-5: a negative amount is refused');
select is(pg_temp.error_as('Kit', pg_temp.move_sql('KitP1', 'KitPiggy', 1.005)), 'P0001 amount_invalid', 'D-5: three decimals are refused');
select is(pg_temp.error_as('Kit', pg_temp.move_sql('KitP1', 'KitPiggy', 38.01)), 'P0001 amount_too_large',
  'AC3, D-1, D-9 2: more than the 38 left is refused (Money in, the deleted entry and Pay''s plan left out)');

-- 3. Which month and which destination (D-2, D-5) ---------------------------------------------
select is(pg_temp.error_as('Kit', pg_temp.move_sql('KitP0', 'KitPiggy', 5)), 'P0001 period_not_offered', 'D-2: this month isn''t offered');
select is(pg_temp.error_as('Kit', pg_temp.move_sql('KitP2', 'KitPiggy', 5)), 'P0001 period_not_offered', 'D-2: an older month isn''t offered');
select is(pg_temp.error_as('Kit', pg_temp.move_sql('KitP1', 'KitSpare', 5)), 'P0001 savings_unavailable', 'D-5: an account isn''t a savings destination');
select is(pg_temp.error_as('Kit', pg_temp.move_sql('KitP1', 'KitOld', 5)), 'P0001 savings_unavailable', 'D-5: an archived savings account is refused');
select is(pg_temp.error_as('Kit', pg_temp.move_sql('KitP1', 'LeeCar', 5)), 'P0001 savings_unavailable', 'D-5: a goal in another budget is refused');
select is(pg_temp.error_as('Pat', pg_temp.move_sql('PatP1', 'PatSave', 5)), 'P0001 no_spending_account', 'D-5: a budget with no main spending account is refused');

-- 4. Who may move (AC3, D-5) ---------------------------------------------------------------------
select is(pg_temp.error_as('Eve', pg_temp.move_sql('KitP1', 'KitPiggy', 5)), '42501 not_allowed', 'AC3: someone from another household is refused');
select is(pg_temp.error_as('Ada', pg_temp.move_sql('KitP1', 'KitPiggy', 5)), '42501 not_allowed', 'AC3: an other adult can''t move in a child''s budget');
select is(pg_temp.error_as('Pat', pg_temp.move_sql('LeeP1', 'LeeCar', 5)), '42501 not_allowed', 'AC3: a parent can''t move in an 18+ child''s budget');
select is(pg_temp.error_as('Pat', pg_temp.move_sql('AdaP1', 'AdaTrip', 5)), '42501 not_allowed', 'AC3: a parent can''t move in another adult''s budget');
select is(pg_temp.error_as('Kit', pg_temp.move_sql('HomeP1', 'HomeTrip', 5)), '42501 not_allowed', 'AC3: a child can''t move in the household budget');

-- 5. Not enough in the account, and nothing half made (D-9 3, D-9 4) ------------------------------
select is(pg_temp.error_as('Pat', pg_temp.move_sql('HomeP1', 'HomeTrip', 50)), 'P0001 not_enough_in_account',
  'D-9 3: more than the main spending account holds is refused');
select is(pg_temp.pairs('HomeB') + pg_temp.moves('HomeB'), 0::bigint, 'D-9 4: the refused move left no entry and no record');
select is(pg_temp.pairs('KitB') + pg_temp.moves('KitB'), 0::bigint, 'D-9 4: none of Kit''s refused moves left anything');
select is(pg_temp.error_as('Pat', pg_temp.move_sql('HomeP1', 'HomeTrip', 10)), 'ok:1', 'AC2: the whole account can be moved');
select is(pg_temp.balance('HomeCash'), 0::numeric, 'AC2: the household account is empty after it');

-- 6. A partial move (AC2, D-4) ---------------------------------------------------------------------
select is(pg_temp.error_as('Kit', pg_temp.move_sql('KitP1', 'KitBike', 30)), 'ok:1', 'AC2: a child under 18 moves part of the leftover in their own budget, past the daily limit');
select is(pg_temp.balance('KitCash'), 558::numeric, 'AC2: the main spending account is 30 lower (100 + 500 - 12 - 30)');
select is(pg_temp.balance('KitBike'), 30::numeric, 'AC2: the goal is 30 higher');
select is(pg_temp.pairs('KitB'), 2::bigint, 'AC2: one pair of entries');
select is((select count(distinct transfer_id) from steward.transactions where budget_id = pg_temp.id('KitB') and transfer_id is not null),
  1::bigint, 'AC2: both halves share one transfer');
select is((select transfer_id from steward.leftover_moves where period_id = pg_temp.id('KitP1')),
  (select transfer_id from steward.transactions where balance_record_id = pg_temp.id('KitBike') and transfer_id is not null),
  'D-4: the record points at that transfer');
select is((select moved_by from steward.leftover_moves where period_id = pg_temp.id('KitP1')), pg_temp.id('Kit'),
  'D-9 1: moved_by is the caller');
select is((select description from steward.transactions where balance_record_id = pg_temp.id('KitCash') and transfer_id is not null),
  'Leftover from ' || pg_temp.last_month() || ' to KitBike', 'D-4: the money-out half is described');
select is((select description from steward.transactions where balance_record_id = pg_temp.id('KitBike') and transfer_id is not null),
  'Leftover from ' || pg_temp.last_month(), 'D-4: the money-in half is described');
select is(pg_temp.count_as('Kit', format('select count(*) from steward.period_spending where period_id = %L', pg_temp.id('KitP0'))),
  0::bigint, 'D-4: the move isn''t spending this month');

-- 7. Once per month (AC2, B-3) -------------------------------------------------------------------
select is(pg_temp.error_as('Kit', pg_temp.move_sql('KitP1', 'KitPiggy', 1)), 'P0001 already_moved', 'B-3: a second move for the same month is refused');
select is(pg_temp.error_as('Sam', pg_temp.move_sql('KitP1', 'KitPiggy', 1)), 'P0001 already_moved', 'B-3: also from a parent on another phone');
select is(pg_temp.pairs('KitB'), 2::bigint, 'B-3: still one pair of entries');

-- 8. A full move by an 18+ child (AC2) --------------------------------------------------------------
select is(pg_temp.error_as('Lee', pg_temp.move_sql('LeeP1', 'LeeCar', 40)), 'ok:1', 'AC2: an 18+ child moves the whole leftover in their own budget');
select is(pg_temp.balance('LeeCar'), 40::numeric, 'AC2: all of it reaches the goal');

-- 9. Reading and writing the record (D-6) -------------------------------------------------------
select is(pg_temp.count_as('Pat', format('select count(*) from steward.leftover_moves where budget_id = %L', pg_temp.id('KitB'))),
  1::bigint, 'D-6: a parent who can see the budget reads the record');
select is(pg_temp.count_as('Eve', 'select count(*) from steward.leftover_moves'), 0::bigint, 'D-6: another household reads none');
select is(pg_temp.try_as('Kit', format('insert into steward.leftover_moves (household_id, budget_id, period_id, transfer_id, amount)
  values (%L, %L, %L, gen_random_uuid(), 1)', pg_temp.id('Oaks'), pg_temp.id('KitB'), pg_temp.id('KitP2'))), '42501',
  'D-6: a client can''t add a record');
select is(pg_temp.try_as('Kit', format('update steward.leftover_moves set amount = 1 where period_id = %L', pg_temp.id('KitP1'))), '42501',
  'D-6: nor change one');

select * from finish();
rollback;
