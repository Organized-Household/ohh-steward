-- S6.4 Transactions list: who sees entries and their tags, soft delete and restore, and
-- nothing by any route without view rights (DIP-S6.4 D-8, D-9; TC-6.4-1 to TC-6.4-3).
-- Invented names only. Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted
-- database), like the S2.5 access suite. The whole file stops here, which CI reports as a failure.
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'entries tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(48);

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

-- Setup ------------------------------------------------------------------------------
select pg_temp.make_household('Oaks', 'Pat');
select pg_temp.add_person('Oaks', 'Sam', 'parent');
select pg_temp.add_person('Oaks', 'Kit', 'child', (current_date - interval '10 years')::date);
select pg_temp.add_person('Oaks', 'Ada', 'other_adult');
select pg_temp.make_household('Elms', 'Eve');
update steward.households set parent_visibility = true where id = pg_temp.id('Oaks');
insert into steward.categories (household_id, name) values (pg_temp.id('Oaks'), 'Food');
insert into t_ids select name, id from steward.categories;
insert into t_ids values
  ('PatB', pg_temp.budget_of('Pat')), ('KitB', pg_temp.budget_of('Kit')), ('AdaB', pg_temp.budget_of('Ada')),
  ('EveB', pg_temp.budget_of('Eve'));
select pg_temp.make_account(pg_temp.id(n || 'B')) from unnest(array['Pat','Kit','Ada','Eve']) n;
insert into t_ids select n || 'A', pg_temp.account_of(pg_temp.id(n || 'B')) from unnest(array['Pat','Kit','Ada','Eve']) n;
select pg_temp.make_period(pg_temp.id('PatB'), 0, '{"Food": 100}');
select pg_temp.make_period(pg_temp.id('KitB'), 0, '{"Food": 20}');
insert into t_ids values
  ('PatT', pg_temp.spend('Pat', pg_temp.id('PatB'), 'Food', 20, 0, 1)),
  ('KitT', pg_temp.spend('Kit', pg_temp.id('KitB'), 'Food', 3, 0, 1)),
  ('EveT', pg_temp.spend('Eve', pg_temp.id('EveB'), null, 8, 0, 1));
insert into steward.daily_limits (household_id, child_person_id, amount) values (pg_temp.id('Oaks'), pg_temp.id('Kit'), 5);
insert into t_ids values ('KitT2', pg_temp.spend('Kit', pg_temp.id('KitB'), null, 10, 0, 1));

-- 1. The list with added by and changed by (AC1, TC-6.4-1) ------------------------------------
select is(pg_temp.count_as('Pat', format('select count(*) from steward.transactions where budget_id = %L
  and occurred_on between %L and %L and created_by = %L and updated_by = %L',
  pg_temp.id('PatB'), pg_temp.month(0), pg_temp.month(1) - 1, pg_temp.id('Pat'), pg_temp.id('Pat'))), 1::bigint,
  'AC1: the owner reads this month''s entries with who added and changed them');
select is(pg_temp.count_as('Sam', format('select count(*) from steward.transactions where budget_id = %L', pg_temp.id('PatB'))),
  1::bigint, 'AC1: the other parent reads them while parent visibility is on');
select is(pg_temp.count_as('Pat', format('select count(*) from steward.transactions where budget_id = %L and balance_record_id = %L',
  pg_temp.id('KitB'), pg_temp.id('KitA'))), 2::bigint, 'AC1: a parent reads a child''s entries by account');
select is(pg_temp.try_as('Pat', format('update steward.transactions set amount = 4 where id = %L', pg_temp.id('KitT'))),
  'ok:1', 'AC1: a parent changes a child''s entry');
select is(pg_temp.count_as('Kit', format('select count(*) from steward.transactions where id = %L and created_by = %L and updated_by = %L',
  pg_temp.id('KitT'), pg_temp.id('Kit'), pg_temp.id('Pat'))), 1::bigint,
  'AC1: the child reads it as added by them and changed by the parent');
select is(pg_temp.count_as('Kit', format('select count(*) from steward.people where id = %L and display_name = %L',
  pg_temp.id('Pat'), 'Pat')), 1::bigint, 'AC1: and can read that parent''s name for the tag');
select is(pg_temp.count_as('Kit', format('select count(*) from steward.transactions where id = %L and approval_status = %L',
  pg_temp.id('KitT2'), 'not_approved')), 1::bigint, 'an entry over the child''s daily limit reads back as not approved to the child');
select is(pg_temp.count_as('Pat', format('select count(*) from steward.transactions where id = %L and approval_status = %L',
  pg_temp.id('KitT2'), 'not_approved')), 1::bigint, 'and to a parent');

-- 2. Soft delete and restore (AC2, TC-6.4-2) --------------------------------------------------
select is(pg_temp.spent_as('Pat', pg_temp.id('PatB')), 20::numeric, 'AC2: before a delete, Home''s spent counts the entry');
select is(pg_temp.balance_as('Pat', pg_temp.id('PatA')), -20::numeric, 'AC2: and so does the account balance');
select is(pg_temp.try_as('Pat', pg_temp.del_sql(pg_temp.id('PatT'))), 'ok:1', 'AC2: the owner deletes their entry');
select is(pg_temp.count_as('Pat', format('select count(*) from steward.transactions where id = %L and deleted_at is not null and updated_by = %L',
  pg_temp.id('PatT'), pg_temp.id('Pat'))), 1::bigint, 'AC2: it is kept, marked deleted, naming who deleted it');
select is(pg_temp.spent_as('Pat', pg_temp.id('PatB')), 0::numeric, 'AC2: it drops out of Home''s spent');
select is(pg_temp.balance_as('Pat', pg_temp.id('PatA')), 0::numeric, 'AC2: and out of the account balance');
select is(pg_temp.try_as('Pat', pg_temp.restore_sql(pg_temp.id('PatT'))), 'ok:1', 'AC2: the owner restores it');
select is(pg_temp.spent_as('Pat', pg_temp.id('PatB')), 20::numeric, 'AC2: it counts in Home''s spent again');
select is(pg_temp.balance_as('Pat', pg_temp.id('PatA')), -20::numeric, 'AC2: and in the balance');

select is(pg_temp.spent_as('Kit', pg_temp.id('KitB')), 14::numeric, 'AC2: the child''s spent before a parent deletes');
select is(pg_temp.try_as('Pat', pg_temp.del_sql(pg_temp.id('KitT'))), 'ok:1', 'AC2: a parent deletes an entry in a child''s budget');
select is(pg_temp.spent_as('Kit', pg_temp.id('KitB')), 10::numeric, 'AC2: the child''s spent drops');
select is(pg_temp.history('KitT', 'Pat', true), 1::bigint, 'AC2: one history row names the parent who deleted it');
select is(pg_temp.try_as('Pat', pg_temp.restore_sql(pg_temp.id('KitT'))), 'ok:1', 'AC2: the parent restores it');
select is(pg_temp.spent_as('Kit', pg_temp.id('KitB')), 14::numeric, 'AC2: the child''s spent goes back up');
select is(pg_temp.history('KitT', 'Pat', false), 1::bigint, 'AC2: one history row names the parent who restored it');
select is(pg_temp.count_as('Kit', format('select count(*) from steward.transactions where id = %L and deleted_at is null and updated_by = %L',
  pg_temp.id('KitT'), pg_temp.id('Pat'))), 1::bigint, 'AC2: the child reads it as live, changed by the parent');

select is(pg_temp.try_as('Sam', pg_temp.del_sql(pg_temp.id('PatT'))), 'ok:0', 'AC2: a parent who can only view a budget deletes nothing in it');
select is(pg_temp.try_as('Kit', pg_temp.del_sql(pg_temp.id('PatT'))), 'ok:0', 'AC2: nor does a child in a parent''s budget');
select is(pg_temp.try_as('Ada', pg_temp.del_sql(pg_temp.id('KitT'))), 'ok:0', 'AC2: nor an other adult in a child''s budget');
select is(pg_temp.try_as('Eve', pg_temp.del_sql(pg_temp.id('PatT'))), 'ok:0', 'AC2: nor someone from another household');
select is(pg_temp.try_as('Kit', pg_temp.del_sql(pg_temp.id('KitT2'))), 'ok:1', 'AC2: a child deletes their own entry');
select is(pg_temp.try_as('Sam', pg_temp.restore_sql(pg_temp.id('KitT2'))), 'ok:1', 'AC2: the other parent restores it');
select is(pg_temp.try_as('Kit', pg_temp.del_sql(pg_temp.id('KitT2'))), 'ok:1', 'AC2: the child deletes it again');
update steward.people set birth_month = date_trunc('month', current_date - interval '20 years')::date, first_signed_in_at = now()
  where id = pg_temp.id('Kit');
select is(pg_temp.try_as('Pat', pg_temp.restore_sql(pg_temp.id('KitT2'))), 'ok:0',
  'AC2: at 18+ after first sign-in, a parent restores nothing in the child''s budget');
select is(pg_temp.try_as('Pat', pg_temp.del_sql(pg_temp.id('KitT'))), 'ok:0', 'AC2: nor deletes');
select is(pg_temp.try_as('Kit', pg_temp.restore_sql(pg_temp.id('KitT2'))), 'ok:1', 'the grown child restores their own entry');
select ok(not has_column_privilege('anon', 'steward.transactions', 'deleted_at', 'update'), 'AC2: anon can''t delete or restore');

-- 3. Nothing by any route without view rights (AC3, TC-6.4-3) ---------------------------------
select ok(pg_temp.routes_as('Pat', pg_temp.id('KitB')) >= 4, 'AC3: control: a parent who can view a child''s budget gets its rows and history');
select is(pg_temp.routes_as('Ada', pg_temp.id('PatB')), 0::bigint, 'AC3: an other adult gets nothing of a parent''s budget');
select is(pg_temp.routes_as('Ada', pg_temp.id('KitB')), 0::bigint, 'AC3: nor of a child''s budget');
select is(pg_temp.routes_as('Kit', pg_temp.id('PatB')), 0::bigint, 'AC3: a child gets nothing of a parent''s budget');
select is(pg_temp.routes_as('Eve', pg_temp.id('PatB')), 0::bigint, 'AC3: someone from another household gets nothing of a budget there');
select is(pg_temp.routes_as('Eve', pg_temp.id('KitB')), 0::bigint, 'AC3: including a child''s budget and its history');
select is(pg_temp.routes_as('Pat', pg_temp.id('EveB')), 0::bigint, 'AC3: and the other way round');
update steward.households set parent_visibility = false where id = pg_temp.id('Oaks');
select is(pg_temp.routes_as('Sam', pg_temp.id('PatB')), 0::bigint, 'AC3: with parent visibility off, the other parent gets nothing');
select ok(pg_temp.anon_count('select count(*) from steward.transactions') <= 0, 'AC3: anon gets no entries');
select ok(pg_temp.anon_count('select count(*) from steward.balance_record_totals') <= 0, 'AC3: anon gets no account totals');
select ok(pg_temp.anon_count('select count(*) from steward.period_spending') <= 0, 'AC3: anon gets nothing from Home''s spending view');
select ok(pg_temp.anon_count('select count(*) from steward.audit_events') <= 0, 'AC3: anon gets no history');

select * from finish();
rollback;
