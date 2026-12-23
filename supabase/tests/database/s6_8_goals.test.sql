-- S6.8 Savings goals: creating a goal, putting money in and taking it out, reaching the
-- target, and every refusal (DIP-S6.8 B-1 (a), D-9; reviewer additions 1 to 3; TC-6.8-1 to TC-6.8-4).
-- Invented names only. Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted
-- database), like the S2.5 access suite. The whole file stops here, which CI reports as a failure.
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'goals tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(74);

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
-- A balance record made directly (as the test owner).
create function pg_temp.make_account(p_budget uuid) returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  insert into steward.balance_records (household_id, budget_id, kind, name, currency, opening_balance)
    select household_id, id, 'account', 'Cash', currency, 0 from steward.budgets where id = p_budget
    returning id into v_id;
  return v_id;
end $$;

-- A transaction made directly, signed in as the named person (the trigger needs one); the
-- category by name or null, the day as a month offset and day of month.
create function pg_temp.spend(p_person text, p_budget uuid, p_category text, p_amount numeric,
                              p_offset int, p_day int default 5,
                              p_direction steward.transaction_direction default 'expense') returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  perform pg_temp.claims_for(p_person);
  insert into steward.transactions (household_id, budget_id, balance_record_id, category_id, direction,
                                   amount, description, occurred_on)
    select b.household_id, b.id,
           (select id from steward.balance_records where budget_id = b.id limit 1),
           case when p_category is null then null else pg_temp.id(p_category) end,
           p_direction, p_amount, 'Test', pg_temp.month(p_offset) + (p_day - 1)
    from steward.budgets b where b.id = p_budget
    returning id into v_id;
  perform set_config('request.jwt.claims', '', true);
  return v_id;
end $$;

create function pg_temp.account_of(p_budget uuid) returns uuid
language sql as $$ select id from steward.balance_records where budget_id = p_budget order by created_at limit 1 $$;

-- Rows of one budget that the named person gets by every read route: entries, account
-- totals, Home's spending view and history (ids looked up before any role switch).
create function pg_temp.routes_as(p_person text, p_budget uuid) returns bigint
language plpgsql as $$
begin
  return pg_temp.count_as(p_person, format(
    'select (select count(*) from steward.transactions where budget_id = %1$L)
          + (select count(*) from steward.balance_record_totals where budget_id = %1$L)
          + (select count(*) from steward.period_spending where budget_id = %1$L)
          + (select count(*) from steward.audit_events where budget_id = %1$L)', p_budget));
end $$;

-- What anon gets from one read: the row count, or -1 when it may not read at all.
create function pg_temp.anon_count(p_sql text) returns bigint
language plpgsql as $$
declare
  v_count bigint;
begin
  perform set_config('request.jwt.claims', '', true);
  begin
    set local role anon;
    execute p_sql into v_count;
    reset role;
  exception when insufficient_privilege then
    reset role;
    v_count := -1;
  end;
  return v_count;
end $$;

-- Home's spent for a budget this month and an account's balance, read as the named person.
create function pg_temp.spent_as(p_person text, p_budget uuid) returns numeric
language plpgsql as $$
declare
  v_spent numeric;
  v_period uuid := pg_temp.period_at(p_budget, 0);
begin
  perform pg_temp.claims_for(p_person);
  set local role authenticated;
  execute format('select coalesce(sum(spent), 0) from steward.period_spending where period_id = %L', v_period)
    into v_spent;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v_spent;
end $$;

create function pg_temp.balance_as(p_person text, p_account uuid) returns numeric
language plpgsql as $$
declare
  v_balance numeric;
begin
  perform pg_temp.claims_for(p_person);
  set local role authenticated;
  execute format('select current_balance from steward.balance_record_totals where balance_record_id = %L', p_account)
    into v_balance;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v_balance;
end $$;

create function pg_temp.del_sql(p_id uuid) returns text
language sql as $$ select format('update steward.transactions set deleted_at = now() where id = %L', p_id) $$;
create function pg_temp.restore_sql(p_id uuid) returns text
language sql as $$ select format('update steward.transactions set deleted_at = null where id = %L', p_id) $$;

-- History rows for one entry by one person that deleted it (p_deleted) or restored it.
create function pg_temp.history(p_entry text, p_actor text, p_deleted boolean) returns bigint
language sql as $$
  select count(*) from steward.audit_events
  where kind = 'child_budget_edit' and table_name = 'transactions'
    and row_id = pg_temp.id(p_entry) and actor_person_id = pg_temp.id(p_actor)
    and case when p_deleted
             then before ->> 'deleted_at' is null and after ->> 'deleted_at' is not null
             else before ->> 'deleted_at' is not null and after ->> 'deleted_at' is null end
$$;

-- A goal or other balance record made directly (as the test owner).
create function pg_temp.make_record(p_name text, p_budget uuid, p_kind steward.balance_record_kind,
                                    p_opening numeric default 0, p_target numeric default null,
                                    p_main boolean default false) returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  insert into steward.balance_records (household_id, budget_id, kind, name, currency, opening_balance,
                                      target_amount, is_main_spending)
    select household_id, id, p_kind, p_name, currency, p_opening, p_target, p_main
    from steward.budgets where id = p_budget
    returning id into v_id;
  insert into t_ids values (p_name, v_id);
  return v_id;
end $$;

-- The call that moves money, as SQL for try_as and error_as.
create function pg_temp.move_sql(p_goal text, p_account text, p_amount numeric, p_direction text) returns text
language sql as $$
  select format('select steward.move_goal_money(%L, %L, %s, %L)', pg_temp.id(p_goal), pg_temp.id(p_account),
                p_amount, p_direction)
$$;

-- A goal insert as a client sends it.
create function pg_temp.goal_sql(p_budget text, p_name text, p_target numeric, p_date date default null) returns text
language sql as $$
  select format('insert into steward.balance_records (household_id, budget_id, kind, name, currency, target_amount, target_date)
                 values (%L, %L, %L, %L, %L, %s, %L)',
                b.household_id, b.id, 'goal', p_name, b.currency, coalesce(p_target::text, 'null'), p_date)
  from steward.budgets b where b.id = pg_temp.id(p_budget)
$$;

-- The rows of the newest move into or out of a goal (both halves share one transfer_id).
create function pg_temp.last_move(p_goal text) returns uuid
language sql as $$
  select t.transfer_id from steward.transactions t
  where t.balance_record_id = pg_temp.id(p_goal) and t.transfer_id is not null
  order by t.created_at desc, t.id limit 1
$$;
-- The move whose half in this record has this description.
create function pg_temp.move_by(p_record text, p_description text) returns uuid
language sql as $$
  select transfer_id from steward.transactions
  where balance_record_id = pg_temp.id(p_record) and description = p_description and transfer_id is not null
$$;
create function pg_temp.move_rows(p_transfer uuid, p_where text default 'true') returns bigint
language plpgsql as $$
declare
  v_count bigint;
begin
  execute format('select count(*) from steward.transactions where transfer_id = %L and (%s)', p_transfer, p_where)
    into v_count;
  return v_count;
end $$;
create function pg_temp.half(p_transfer uuid, p_record text) returns uuid
language sql as $$
  select id from steward.transactions where transfer_id = p_transfer and balance_record_id = pg_temp.id(p_record)
$$;

-- Setup ------------------------------------------------------------------------------
select pg_temp.make_household('Oaks', 'Pat');
select pg_temp.add_person('Oaks', 'Sam', 'parent');
select pg_temp.add_person('Oaks', 'Kit', 'child', (current_date - interval '10 years')::date);
select pg_temp.add_person('Oaks', 'Lee', 'child', (current_date - interval '20 years')::date);
select pg_temp.add_person('Oaks', 'Ada', 'other_adult');
select pg_temp.make_household('Elms', 'Eve');
update steward.people set first_signed_in_at = now() where id = pg_temp.id('Lee');
insert into steward.categories (household_id, name) values (pg_temp.id('Oaks'), 'Food');
insert into t_ids select name, id from steward.categories;
insert into t_ids values
  ('KitB', pg_temp.budget_of('Kit')), ('LeeB', pg_temp.budget_of('Lee')), ('AdaB', pg_temp.budget_of('Ada')),
  ('SamB', pg_temp.budget_of('Sam')), ('EveB', pg_temp.budget_of('Eve')), ('HomeB', pg_temp.household_budget('Oaks'));
select pg_temp.make_record('KitCash', pg_temp.id('KitB'), 'account', 100, null, true);
select pg_temp.make_record('KitPiggy', pg_temp.id('KitB'), 'savings', 0);
select pg_temp.make_record('KitOld', pg_temp.id('KitB'), 'account', 0);
update steward.balance_records set archived_at = now() where id = pg_temp.id('KitOld');
select pg_temp.make_record('KitBike', pg_temp.id('KitB'), 'goal', 0, 150);
select pg_temp.make_record('KitGame', pg_temp.id('KitB'), 'goal', 0, 60);
select pg_temp.make_record('LeeCash', pg_temp.id('LeeB'), 'account', 50, null, true);
select pg_temp.make_record('LeeCar', pg_temp.id('LeeB'), 'goal', 0, 5000);
select pg_temp.make_record('HomeCash', pg_temp.id('HomeB'), 'account', 500);
select pg_temp.make_record('HomeTrip', pg_temp.id('HomeB'), 'goal', 0, 2000);
select pg_temp.make_record('AdaCash', pg_temp.id('AdaB'), 'account', 40);
select pg_temp.make_record('AdaTrip', pg_temp.id('AdaB'), 'goal', 0, 300);
select pg_temp.make_record('SamCash', pg_temp.id('SamB'), 'account', 40);
select pg_temp.make_record('SamTrip', pg_temp.id('SamB'), 'goal', 0, 300);
select pg_temp.make_record('EveCash', pg_temp.id('EveB'), 'account', 40);
select pg_temp.make_record('EveTrip', pg_temp.id('EveB'), 'goal', 0, 300);
select pg_temp.make_period(pg_temp.id('KitB'), 0, '{"Food": 20}');
insert into steward.daily_limits (household_id, child_person_id, amount) values (pg_temp.id('Oaks'), pg_temp.id('Kit'), 5);

-- 1. Creating a goal (AC1, TC-6.8-1) ----------------------------------------------------------
select is(pg_temp.try_as('Kit', pg_temp.goal_sql('KitB', 'Skates', 80, current_date + 90)), 'ok:1',
  'AC1: a child creates a goal with a target and a date in their own budget');
select is(pg_temp.count_as('Kit', format('select count(*) from steward.balance_records where budget_id = %L and kind = %L
  and name = %L and target_amount = 80 and target_date = %L and opening_balance = 0',
  pg_temp.id('KitB'), 'goal', 'Skates', current_date + 90)), 1::bigint, 'AC1: it reads back as a savings goal with that target and date');
select is(pg_temp.try_as('Pat', pg_temp.goal_sql('KitB', 'Bus pass', 40)), 'ok:1', 'AC1: a parent creates one in an under-18 child''s budget, with no date');
select is(pg_temp.try_as('Pat', pg_temp.goal_sql('HomeB', 'New fridge', 1200)), 'ok:1', 'AC1: a parent creates one in the household budget');
select is(pg_temp.try_as('Pat', pg_temp.goal_sql('LeeB', 'Laptop', 900)), '42501', 'AC1: a parent can''t in an 18+ child''s budget');
select is(pg_temp.try_as('Ada', pg_temp.goal_sql('KitB', 'Kite', 20)), '42501', 'AC1: an other adult can''t in a child''s budget');
select is(pg_temp.try_as('Eve', pg_temp.goal_sql('KitB', 'Kite', 20)), '42501', 'AC1: nor someone from another household');
select is(pg_temp.try_as('Kit', pg_temp.goal_sql('KitB', 'Kite', null)), '23514', 'AC1: a goal without a target is refused');
select ok(not has_table_privilege('anon', 'steward.balance_records', 'insert'), 'AC1: anon can''t create a goal');

-- 2. Putting money in (AC2, TC-6.8-2) ----------------------------------------------------------
select is(pg_temp.try_as('Kit', pg_temp.move_sql('KitBike', 'KitCash', 30, 'in')), 'ok:1', 'AC2: a child puts 30 into their goal from spending money');
select is(pg_temp.balance_as('Kit', pg_temp.id('KitCash')), 70::numeric, 'AC2: spending money goes down by 30');
select is(pg_temp.balance_as('Kit', pg_temp.id('KitBike')), 30::numeric, 'AC2: the goal goes up by 30');
select is(pg_temp.move_rows(pg_temp.last_move('KitBike')), 2::bigint, 'AC2: the move is two entries sharing one link');
select is(pg_temp.move_rows(pg_temp.last_move('KitBike'), format(
  '(balance_record_id = %L and direction = ''expense'' and description = ''Put into KitBike'') or
   (balance_record_id = %L and direction = ''income'' and description = ''Put in from KitCash'')',
  pg_temp.id('KitCash'), pg_temp.id('KitBike'))), 2::bigint, 'AC2: an expense from spending money and income into the goal, named for each other');
select is(pg_temp.move_rows(pg_temp.last_move('KitBike'), format('created_by = %L and updated_by = %L and source = ''manual''',
  pg_temp.id('Kit'), pg_temp.id('Kit'))), 2::bigint, 'AC2: both name the child as who added them');
select is(pg_temp.spent_as('Kit', pg_temp.id('KitB')), 0::numeric, 'AC2: a move is not spending on Home');
select is(pg_temp.move_rows(pg_temp.last_move('KitBike'), 'approval_status = ''not_needed''') , 2::bigint,
  'AC2: a move over the child''s daily limit is not marked not approved');
select pg_temp.claims_for('Kit');
insert into steward.transactions (household_id, budget_id, balance_record_id, category_id, amount, description, occurred_on)
  values (pg_temp.id('Oaks'), pg_temp.id('KitB'), pg_temp.id('KitCash'), pg_temp.id('Food'), 3, 'Snack', pg_temp.month(0));
select set_config('request.jwt.claims', '', true);
select is(pg_temp.spent_as('Kit', pg_temp.id('KitB')), 3::numeric, 'control: an ordinary expense still counts as spending');
select is(pg_temp.try_as('Pat', pg_temp.move_sql('KitBike', 'KitPiggy', 10, 'in')), 'ok:1', 'AC2: a parent puts money in from another account in the child''s budget');
select is(pg_temp.count_as('Pat', format('select count(*) from steward.audit_events where kind = ''child_budget_edit''
  and table_name = ''transactions'' and actor_person_id = %L and row_id in (select id from steward.transactions where transfer_id = %L)',
  pg_temp.id('Pat'), pg_temp.move_by('KitBike', 'Put in from KitPiggy'))), 2::bigint, 'AC2: history names the parent for both halves');
select is(pg_temp.try_as('Pat', pg_temp.move_sql('HomeTrip', 'HomeCash', 100, 'in')), 'ok:1', 'AC2: a parent moves money in the household budget');
select is(pg_temp.try_as('Lee', pg_temp.move_sql('LeeCar', 'LeeCash', 20, 'in')), 'ok:1', 'AC2: a grown child moves money in their own budget');

-- 3. Reaching the goal (AC3, TC-6.8-3) ----------------------------------------------------------
select is(pg_temp.try_as('Pat', pg_temp.move_sql('KitBike', 'KitCash', 110, 'in')), 'ok:1', 'AC3: a put-in brings the goal to its target');
select is(pg_temp.count_as('Kit', format('select count(*) from steward.balance_record_totals t join steward.balance_records r
  on r.id = t.balance_record_id where r.id = %L and t.current_balance >= r.target_amount', pg_temp.id('KitBike'))), 1::bigint,
  'AC3: the child reads the goal as reached (balance at the target)');

-- 4. Taking money out (AC4, TC-6.8-4; reviewer addition 2) ---------------------------------------
select is(pg_temp.error_as('Kit', pg_temp.move_sql('KitBike', 'KitCash', 150.01, 'out')), 'P0001 goal_balance_too_low',
  'AC4: a take-out larger than the goal''s balance is refused');
select is(pg_temp.balance_as('Kit', pg_temp.id('KitBike')), 150::numeric, 'AC4: the goal keeps its balance');
select is(pg_temp.balance_as('Kit', pg_temp.id('KitCash')), -43::numeric, 'AC4: and spending money keeps its balance');
select is(pg_temp.try_as('Kit', pg_temp.move_sql('KitBike', 'KitCash', 150, 'out')), 'ok:1', 'AC4: a take-out equal to the balance is allowed');
select is(pg_temp.balance_as('Kit', pg_temp.id('KitBike')), 0::numeric, 'AC4: the goal is empty');
select is(pg_temp.balance_as('Kit', pg_temp.id('KitCash')), 107::numeric, 'AC4: the money is back in spending money');
select is(pg_temp.move_rows(pg_temp.move_by('KitBike', 'Taken out to KitCash'), format(
  '(balance_record_id = %L and direction = ''expense'' and description = ''Taken out to KitCash'') or
   (balance_record_id = %L and direction = ''income'' and description = ''Taken out of KitBike'')',
  pg_temp.id('KitBike'), pg_temp.id('KitCash'))), 2::bigint, 'AC4: the take-out is an expense from the goal and income into the account');
select is(pg_temp.error_as('Kit', pg_temp.move_sql('KitBike', 'KitCash', 0.01, 'out')), 'P0001 goal_balance_too_low',
  'AC4: a second take-out of 0.01 after emptying the goal is refused');
select is(pg_temp.spent_as('Kit', pg_temp.id('KitB')), 3::numeric, 'AC4: take-outs are not spending either');

-- 5. Who may move money, and what --------------------------------------------------------------
select is(pg_temp.error_as('Ada', pg_temp.move_sql('KitBike', 'KitCash', 5, 'in')), '42501 not_allowed', 'an other adult can''t move money in a child''s budget');
select is(pg_temp.error_as('Eve', pg_temp.move_sql('KitBike', 'KitCash', 5, 'in')), '42501 not_allowed', 'nor someone from another household');
select is(pg_temp.error_as('Pat', pg_temp.move_sql('EveTrip', 'EveCash', 5, 'in')), '42501 not_allowed', 'nor the other way round');
select is(pg_temp.error_as('Pat', pg_temp.move_sql('LeeCar', 'LeeCash', 5, 'in')), '42501 not_allowed', 'a parent can''t in an 18+ child''s budget');
select is(pg_temp.error_as('Kit', pg_temp.move_sql('HomeTrip', 'HomeCash', 5, 'in')), '42501 not_allowed', 'a child can''t in the household budget');
select ok(not has_function_privilege('anon', 'steward.move_goal_money(uuid, uuid, numeric, text)', 'execute'), 'anon can''t move money');
update steward.budgets set archived_at = now() where id = pg_temp.id('AdaB');
select is(pg_temp.error_as('Ada', pg_temp.move_sql('AdaTrip', 'AdaCash', 5, 'in')), 'P0001 budget_unavailable', 'addition 1: nothing moves in an archived budget');
update steward.budgets set deleted_at = now() where id = pg_temp.id('SamB');
select is(pg_temp.error_as('Sam', pg_temp.move_sql('SamTrip', 'SamCash', 5, 'in')), 'P0001 budget_unavailable', 'addition 1: nor in a deleted one');
select is(pg_temp.error_as('Pat', pg_temp.move_sql('HomeTrip', 'KitCash', 5, 'in')), 'P0001 account_unavailable', 'an account in another budget is refused');
select is(pg_temp.error_as('Kit', pg_temp.move_sql('KitBike', 'KitOld', 5, 'in')), 'P0001 account_unavailable', 'an archived account is refused');
select is(pg_temp.error_as('Kit', pg_temp.move_sql('KitBike', 'KitGame', 5, 'in')), 'P0001 account_unavailable', 'a goal can''t be the account');
select is(pg_temp.error_as('Kit', pg_temp.move_sql('KitPiggy', 'KitCash', 5, 'in')), 'P0001 goal_unavailable', 'a savings account can''t be the goal');
select is(pg_temp.error_as('Kit', pg_temp.move_sql('KitBike', 'KitCash', 5, 'sideways')), 'P0001 direction_invalid', 'a bad direction is refused');
select is(pg_temp.error_as('Kit', pg_temp.move_sql('KitBike', 'KitCash', 0, 'in')), 'P0001 amount_invalid', 'an amount of 0 is refused');
select is(pg_temp.error_as('Kit', pg_temp.move_sql('KitBike', 'KitCash', 1000000.01, 'in')), 'P0001 amount_invalid', 'an amount over 1,000,000 is refused');

-- 6. A move can't be changed or deleted by a client (reviewer addition 3) -------------------------
select ok(not has_column_privilege('authenticated', 'steward.transactions', 'transfer_id', 'insert'), 'a client can''t set the link on a new entry');
select ok(not has_column_privilege('authenticated', 'steward.transactions', 'transfer_id', 'update'), 'nor change it on an entry');
insert into t_ids values ('Move', pg_temp.move_by('KitBike', 'Put in from KitCash'));
select is(pg_temp.error_as('Kit', format('update steward.transactions set deleted_at = now() where id = %L', pg_temp.half(pg_temp.id('Move'), 'KitBike'))),
  'P0001 transfer_locked', 'the goal half of a move can''t be soft-deleted');
select is(pg_temp.error_as('Kit', format('update steward.transactions set deleted_at = now() where id = %L', pg_temp.half(pg_temp.id('Move'), 'KitCash'))),
  'P0001 transfer_locked', 'nor the account half');
select is(pg_temp.error_as('Pat', format('update steward.transactions set amount = 1 where id = %L', pg_temp.half(pg_temp.id('Move'), 'KitBike'))),
  'P0001 transfer_locked', 'a parent can''t change either half');
-- Deleted directly as the test owner (not a client), so a restore can be tried.
select pg_temp.claims_for('Kit');
update steward.transactions set deleted_at = now() where transfer_id = pg_temp.id('Move');
select set_config('request.jwt.claims', '', true);
select is(pg_temp.error_as('Kit', format('update steward.transactions set deleted_at = null where id = %L', pg_temp.half(pg_temp.id('Move'), 'KitBike'))),
  'P0001 transfer_locked', 'nor can a client restore a half');
select is(pg_temp.try_as('Kit', format('update steward.transactions set deleted_at = now() where budget_id = %L and transfer_id is null', pg_temp.id('KitB'))),
  'ok:1', 'control: an ordinary entry can still be deleted');

-- 7. Moves leave the daily limit's day total alone (review fix) -------------------------------
-- A child with a 12 daily limit puts 10 into a goal, then spends 5: the 5 stays within the limit.
select pg_temp.add_person('Elms', 'Mo', 'child', (current_date - interval '12 years')::date);
insert into t_ids values ('MoB', pg_temp.budget_of('Mo'));
select pg_temp.make_record('MoCash', pg_temp.id('MoB'), 'account', 50, null, true);
select pg_temp.make_record('MoBox', pg_temp.id('MoB'), 'goal', 0, 100);
insert into steward.daily_limits (household_id, child_person_id, amount) values (pg_temp.id('Elms'), pg_temp.id('Mo'), 12);
create function pg_temp.mo_spend_sql(p_amount numeric, p_description text) returns text
language sql as $$
  select format('insert into steward.transactions (household_id, budget_id, balance_record_id, direction, amount, description, occurred_on)
                 values (%L, %L, %L, %L, %s, %L, %L)',
                pg_temp.id('Elms'), pg_temp.id('MoB'), pg_temp.id('MoCash'), 'expense', p_amount, p_description,
                (now() at time zone (select time_zone from steward.households where id = pg_temp.id('Elms')))::date)
$$;
select is(pg_temp.try_as('Mo', pg_temp.move_sql('MoBox', 'MoCash', 10, 'in')), 'ok:1', 'a child with a 12 daily limit puts 10 into a goal');
select is(pg_temp.try_as('Mo', pg_temp.mo_spend_sql(5, 'Snack')), 'ok:1', 'then adds a 5 expense');
select is((select approval_status::text from steward.transactions where budget_id = pg_temp.id('MoB') and description = 'Snack'),
  'not_needed', 'a 5 expense after putting 10 into a goal stays within a 12 daily limit');
select is((select count(*) from steward.transactions where budget_id = pg_temp.id('MoB') and transfer_id is not null
  and approval_status = 'not_needed'), 2::bigint, 'the move''s own halves are not marked either');
select is(pg_temp.try_as('Mo', pg_temp.mo_spend_sql(8, 'Comic')), 'ok:1', 'control: then adds an 8 expense');
select is((select approval_status::text from steward.transactions where budget_id = pg_temp.id('MoB') and description = 'Comic'),
  'not_approved', 'control: real spending past the limit (5 + 8) is still marked');

-- Changing a goal's name and target (STEW-158) -----------------------------------------------
-- The app's Edit goal saves name and target_amount straight to balance_records; the existing
-- update rule (can_edit_budget) decides who may. These pin it for goals.
create function pg_temp.change_sql(p_goal text, p_name text, p_target numeric) returns text
language sql as $$
  select format('update steward.balance_records set name = %L, target_amount = %s where id = %L and kind = %L',
    p_name, coalesce(p_target::text, 'null'), pg_temp.id(p_goal), 'goal')
$$;
select is(pg_temp.try_as('Kit', pg_temp.change_sql('KitGame', 'New game', 80)), 'ok:1', 'edit: a child changes their own goal''s name and target');
select is((select name || ' ' || target_amount from steward.balance_records where id = pg_temp.id('KitGame')), 'New game 80.00',
  'edit: the new name and target read back');
select is(pg_temp.try_as('Pat', pg_temp.change_sql('KitGame', 'Game', 70)), 'ok:1', 'edit: a parent changes an under-18 child''s goal');
select is(pg_temp.try_as('Lee', pg_temp.change_sql('LeeCar', 'Car', 4500)), 'ok:1', 'edit: a grown child changes their own goal');
select is(pg_temp.try_as('Pat', pg_temp.change_sql('LeeCar', 'Truck', 9000)), 'ok:0', 'edit: a parent can''t change an 18+ child''s goal');
select is(pg_temp.try_as('Ada', pg_temp.change_sql('KitGame', 'Kite', 20)), 'ok:0', 'edit: an other adult can''t change a child''s goal');
select is(pg_temp.try_as('Eve', pg_temp.change_sql('KitGame', 'Kite', 20)), 'ok:0', 'edit: nor someone from another household');
select is(pg_temp.try_as('Kit', pg_temp.change_sql('KitGame', 'Game', null)), '23514', 'edit: a goal can''t lose its target');

-- Changing a goal's target date (STEW-166) ----------------------------------------------------
-- Edit goal also saves target_date through the same update rule: set, change or clear it.
create function pg_temp.date_sql(p_goal text, p_date date) returns text
language sql as $$
  select format('update steward.balance_records set target_date = %s where id = %L and kind = %L',
    coalesce(quote_literal(p_date::text), 'null'), pg_temp.id(p_goal), 'goal')
$$;
select is(pg_temp.try_as('Kit', pg_temp.date_sql('KitGame', '2027-06-01')), 'ok:1', 'edit date: a child sets their own goal''s date');
select is((select target_date::text from steward.balance_records where id = pg_temp.id('KitGame')), '2027-06-01',
  'edit date: the new date reads back');
select is(pg_temp.try_as('Pat', pg_temp.date_sql('KitGame', null)), 'ok:1', 'edit date: a parent clears an under-18 child''s goal date');
select is(pg_temp.try_as('Pat', pg_temp.date_sql('LeeCar', '2027-01-01')), 'ok:0', 'edit date: a parent can''t change an 18+ child''s goal date');
select is(pg_temp.try_as('Eve', pg_temp.date_sql('KitGame', '2027-01-01')), 'ok:0', 'edit date: nor someone from another household');

select * from finish();
rollback;
