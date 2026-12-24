-- S6.7 Accounts and savings (DIP-S6.7 D-9). Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted
-- database), like the S2.5 access suite. The whole file stops here, which CI reports as a failure.
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'account tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(54);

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

-- Adds a record as the named person under `authenticated`, keeps its id under p_key, and returns
-- whether it came in as the main spending account ('main', 'plain') or the SQLSTATE.
create function pg_temp.add_record(p_person text, p_budget uuid, p_kind text, p_name text, p_key text,
                                   p_opening numeric default 0) returns text
language plpgsql as $$
declare
  v_id uuid;
  v_household uuid;
  v_main boolean;
  v_result text;
begin
  select household_id into v_household from steward.budgets where id = p_budget;
  perform pg_temp.claims_for(p_person);
  begin
    set local role authenticated;
    insert into steward.balance_records (household_id, budget_id, kind, name, currency, opening_balance)
      values (v_household, p_budget, p_kind::steward.balance_record_kind, p_name, 'CAD', p_opening)
      returning id, is_main_spending into v_id, v_main;
    reset role;
    insert into t_ids values (p_key, v_id);
    v_result := case when v_main then 'main' else 'plain' end;
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

create function pg_temp.is_main(p_key text) returns boolean
language sql as $$ select is_main_spending from steward.balance_records where id = pg_temp.id(p_key) $$;

-- Setup ------------------------------------------------------------------------------
select pg_temp.make_household('Oaks', 'Pat');
select pg_temp.add_person('Oaks', 'Sam', 'parent');
select pg_temp.add_person('Oaks', 'Kit', 'child', (current_date - interval '10 years')::date);
select pg_temp.add_person('Oaks', 'Ada', 'other_adult');
select pg_temp.make_household('Elms', 'Eve');
update steward.households set parent_visibility = false where id = pg_temp.id('Oaks');

-- 1. my_budgets() (B-2, AC3) ----------------------------------------------------------
select is(pg_temp.count_as('Pat', 'select count(*) from steward.my_budgets()'), 3::bigint,
  'a parent sees own, household and the child''s budget while parent visibility is off');
select is(pg_temp.count_as('Pat', 'select count(*) from steward.my_budgets() where can_edit'), 3::bigint,
  'a parent may edit all three');
select is(pg_temp.count_as('Pat', format('select count(*) from steward.my_budgets() where id = %L', pg_temp.budget_of('Sam'))), 0::bigint,
  'the other parent''s budget is not listed while visibility is off');
select is(pg_temp.count_as('Pat', 'select count(*) from steward.my_budgets() where is_mine'), 1::bigint,
  'exactly one budget is the caller''s own');
update steward.households set parent_visibility = true where id = pg_temp.id('Oaks');
select is(pg_temp.count_as('Pat', format('select count(*) from steward.my_budgets() where id = %L and not can_edit', pg_temp.budget_of('Sam'))), 1::bigint,
  'with visibility on the other parent''s budget is listed, read-only');
select is(pg_temp.count_as('Kit', 'select count(*) from steward.my_budgets()'), 1::bigint,
  'a child sees only their own budget');
select is(pg_temp.count_as('Kit', 'select count(*) from steward.my_budgets() where is_mine and can_edit and owner_role = ''child'''), 1::bigint,
  'a child may edit their own budget');
select is(pg_temp.count_as('Ada', 'select count(*) from steward.my_budgets()'), 1::bigint,
  'an other adult sees only their own budget');
select is(pg_temp.count_as('Eve', format('select count(*) from steward.my_budgets() where id in (%L, %L, %L)',
  pg_temp.budget_of('Pat'), pg_temp.budget_of('Kit'), pg_temp.household_budget('Oaks'))), 0::bigint,
  'someone from another household gets none of these budgets');
select ok(not has_function_privilege('anon', 'steward.my_budgets()', 'execute'), 'anon cannot call my_budgets()');
select ok(has_function_privilege('authenticated', 'steward.my_budgets()', 'execute'), 'signed-in people can call my_budgets()');

-- 2. The main spending trigger (B-3, reviewer notes 1 and 2) -------------------------------
select ok((select prosecdef from pg_proc where oid = 'private.balance_records_main_spending()'::regprocedure),
  'the trigger function is security definer, so its lookup sees every row of the budget');
select ok(not has_function_privilege('authenticated', 'private.balance_records_main_spending()', 'execute')
       and not has_function_privilege('anon', 'private.balance_records_main_spending()', 'execute'),
  'nobody signed in can call the trigger function');
select ok(pg_get_functiondef('private.balance_records_main_spending()'::regprocedure) ~ 'pg_advisory_xact_lock',
  'the trigger locks the budget before looking, so a concurrent first account waits and comes in plain');
select is(pg_temp.add_record('Pat', pg_temp.budget_of('Kit'), 'savings', 'Piggy', 'kit_savings'), 'plain',
  'a child''s savings record is never the main spending account');
select is(pg_temp.add_record('Pat', pg_temp.budget_of('Kit'), 'account', 'Wallet', 'kit_wallet', 12.50), 'main',
  'a child''s first account becomes their main spending account');
select is(pg_temp.add_record('Kit', pg_temp.budget_of('Kit'), 'account', 'Jar', 'kit_jar'), 'plain',
  'a child''s second account is ordinary');
select is(pg_temp.add_record('Pat', pg_temp.budget_of('Pat'), 'account', 'Chequing', 'pat_chq'), 'plain',
  'an adult''s first account is not made main');
select is(pg_temp.add_record('Pat', pg_temp.household_budget('Oaks'), 'account', 'Joint', 'joint'), 'plain',
  'the household budget''s first account is not made main');
select is(pg_temp.try_as('Pat', format('update steward.balance_records set archived_at = now() where id = %L', pg_temp.id('kit_wallet'))), 'ok:1',
  'a parent with edit rights archives the child''s main account');
select is(pg_temp.is_main('kit_wallet'), false, 'archiving gives up the main spot');
select is(pg_temp.add_record('Pat', pg_temp.budget_of('Kit'), 'account', 'Pouch', 'kit_pouch'), 'main',
  'with the spot free, the next account added becomes main');
select is(pg_temp.try_as('Pat', format('update steward.balance_records set archived_at = null where id = %L', pg_temp.id('kit_wallet'))), 'ok:1',
  'the archived account can be restored');
select is(pg_temp.is_main('kit_wallet'), false, 'restored while another holds the spot: it comes back ordinary');
select is(pg_temp.try_as('Pat', format('update steward.balance_records set archived_at = now() where id = %L', pg_temp.id('kit_pouch'))), 'ok:1',
  'archive the current main');
select is(pg_temp.is_main('kit_jar'), false, 'another live account does not take the spot by itself');
select is(pg_temp.try_as('Pat', format('update steward.balance_records set archived_at = null where id = %L', pg_temp.id('kit_pouch'))), 'ok:1',
  'restore the archived account');
select is(pg_temp.is_main('kit_pouch'), true, 'restored with the spot free: it takes the spot back');
select is((select count(*) from steward.balance_records where budget_id = pg_temp.budget_of('Kit')
           and is_main_spending and archived_at is null and deleted_at is null), 1::bigint,
  'the child has exactly one live main spending account');
select is(pg_temp.try_as('Pat', format('update steward.balance_records set name = %L where id = %L', 'Wallet 2', pg_temp.id('kit_jar'))), 'ok:1',
  'other updates leave the main flag alone');
select is(pg_temp.is_main('kit_jar'), false, 'a rename does not make an account main');

-- 3. Who may add and archive; who sees nothing (AC1, AC3) ----------------------------------
select is(pg_temp.add_record('Ada', pg_temp.budget_of('Kit'), 'account', 'Mine', 'ada_try'), '42501',
  'an other adult cannot add an account to a child''s budget');
select is(pg_temp.add_record('Sam', pg_temp.budget_of('Pat'), 'account', 'Peek', 'sam_try'), '42501',
  'a parent who can only view the other parent''s budget cannot add to it');
select is(pg_temp.try_as('Ada', format('update steward.balance_records set archived_at = now() where id = %L', pg_temp.id('kit_pouch'))), 'ok:0',
  'an other adult cannot archive a child''s account');
select is(pg_temp.count_as('Ada', format('select count(*) from steward.balance_records where budget_id = %L', pg_temp.budget_of('Kit'))), 0::bigint,
  'no view rights: no records returned');
select is(pg_temp.count_as('Ada', format('select count(*) from steward.balance_record_totals where budget_id = %L', pg_temp.budget_of('Kit'))), 0::bigint,
  'no view rights: no balances returned');
select is(pg_temp.count_as('Eve', format('select count(*) from steward.balance_records where budget_id = %L', pg_temp.budget_of('Kit'))), 0::bigint,
  'another household: no records returned');
select is(pg_temp.count_as('Pat', format('select count(*) from steward.balance_records where budget_id = %L', pg_temp.budget_of('Kit'))), 4::bigint,
  'a parent sees all of the child''s records');

-- 4. Archive keeps history and balance (AC2) ---------------------------------------------
select is(pg_temp.try_as('Pat', format(
  'insert into steward.transactions (household_id, budget_id, balance_record_id, direction, amount, description, occurred_on) values (%L, %L, %L, ''income'', 10, ''Allowance'', current_date)',
  pg_temp.id('Oaks'), pg_temp.budget_of('Kit'), pg_temp.id('kit_wallet'))), 'ok:1', 'an entry on the restored wallet');
select is((select current_balance from steward.balance_record_totals where balance_record_id = pg_temp.id('kit_wallet')), 22.50::numeric,
  'current balance is opening plus entries');
select is(pg_temp.try_as('Pat', format('update steward.balance_records set archived_at = now() where id = %L', pg_temp.id('kit_wallet'))), 'ok:1',
  'archive it again');
select is((select current_balance from steward.balance_record_totals where balance_record_id = pg_temp.id('kit_wallet')), 22.50::numeric,
  'an archived account keeps its balance');
select is((select count(*) from steward.transactions where balance_record_id = pg_temp.id('kit_wallet') and deleted_at is null), 1::bigint,
  'an archived account keeps its entries');

-- 5. Changing an account's name and opening balance (STEW-159) -----------------------------
-- The app's Edit account saves name and opening_balance straight to balance_records; the existing
-- update rule (can_edit_budget) decides who may, and the audit trigger records it as before.
select pg_temp.add_person('Oaks', 'Lee', 'child', (current_date - interval '20 years')::date);
update steward.people set first_signed_in_at = now() where id = pg_temp.id('Lee');
select ok(pg_temp.add_record('Lee', pg_temp.budget_of('Lee'), 'account', 'Card', 'lee_card', 30) in ('main', 'plain'), 'setup: a grown child adds their own account');
create function pg_temp.change_sql(p_key text, p_name text, p_opening numeric) returns text
language sql as $$
  select format('update steward.balance_records set name = %L, opening_balance = %s where id = %L and kind in (''account'', ''savings'')',
    p_name, p_opening, pg_temp.id(p_key))
$$;
select is(pg_temp.try_as('Kit', pg_temp.change_sql('kit_jar', 'Coin jar', 3)), 'ok:1', 'edit: a child changes their own account''s name and opening balance');
select is((select name || ' ' || opening_balance from steward.balance_records where id = pg_temp.id('kit_jar')), 'Coin jar 3.00',
  'edit: the new name and opening balance read back');
select is(pg_temp.try_as('Pat', pg_temp.change_sql('kit_wallet', 'Wallet', 20)), 'ok:1', 'edit: a parent changes an under-18 child''s account');
select is((select current_balance from steward.balance_record_totals where balance_record_id = pg_temp.id('kit_wallet')), 30.00::numeric,
  'edit: the current balance moves with the opening balance (20 plus the 10 entry)');
select is((select count(*) from steward.audit_events where table_name = 'balance_records' and row_id = pg_temp.id('kit_wallet')
  and actor_person_id = pg_temp.id('Pat') and (after ->> 'opening_balance')::numeric = 20 and (before ->> 'opening_balance')::numeric = 12.50),
  1::bigint, 'edit: a parent''s change to a child''s account is in the history, before and after');
select is(pg_temp.try_as('Lee', pg_temp.change_sql('lee_card', 'Debit card', 35)), 'ok:1', 'edit: a grown child changes their own account');
select is(pg_temp.try_as('Pat', pg_temp.change_sql('lee_card', 'Card', 900)), 'ok:0', 'edit: a parent can''t change an 18+ child''s account');
select is(pg_temp.try_as('Ada', pg_temp.change_sql('kit_jar', 'Kite', 1)), 'ok:0', 'edit: an other adult can''t change a child''s account');
select is(pg_temp.try_as('Eve', pg_temp.change_sql('kit_jar', 'Kite', 1)), 'ok:0', 'edit: nor someone from another household');
select is(pg_temp.try_as('Kit', pg_temp.change_sql('kit_jar', 'Jar', -1)), '23514', 'edit: an opening balance below 0 is refused');

select * from finish();
rollback;
