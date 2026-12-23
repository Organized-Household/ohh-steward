-- STEW-168 Holding accounts and Move money between any two accounts (DIP-STEW-168 D-1 to D-7;
-- reviewer addition: spending paid from a Holding account still counts toward a child's daily limit).
-- Invented names only. Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted
-- database), like the S2.5 access suite. The whole file stops here, which CI reports as a failure.
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'move money tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(50);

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

create function pg_temp.budget_of(p_person text) returns uuid
language sql as $$ select id from steward.budgets where owner_person_id = pg_temp.id(p_person) $$;
create function pg_temp.today() returns date
language sql as $$ select (now() at time zone 'America/Toronto')::date $$;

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

-- Makes a move as the named person with move_goal_money and keeps its transfer id by name.
create function pg_temp.move_as(p_name text, p_person text, p_goal text, p_account text, p_amount numeric,
                                p_direction text) returns uuid
language plpgsql as $$
declare
  v_id uuid;
  v_sql text := format('select steward.move_goal_money(%L, %L, %s, %L)', pg_temp.id(p_goal), pg_temp.id(p_account),
                       p_amount, p_direction);
begin
  perform pg_temp.claims_for(p_person);
  set local role authenticated;
  execute v_sql into v_id;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  insert into t_ids values (p_name, v_id);
  return v_id;
end $$;

create function pg_temp.change_sql(p_move text, p_amount numeric, p_day date, p_note text) returns text
language sql as $$
  select format('select steward.change_goal_move(%L, %L, %L, %L)', pg_temp.id(p_move), p_amount, p_day, p_note)
$$;
create function pg_temp.del_sql(p_move text, p_deleted boolean) returns text
language sql as $$
  select format('select steward.set_goal_move_deleted(%L, %L)', pg_temp.id(p_move), p_deleted)
$$;
create function pg_temp.balance(p_record text) returns numeric
language sql as $$
  select current_balance from steward.balance_record_totals where balance_record_id = pg_temp.id(p_record)
$$;
create function pg_temp.halves(p_move text, p_where text default 'true') returns bigint
language plpgsql as $$
declare
  v_count bigint;
begin
  execute format('select count(*) from steward.transactions where transfer_id = %L and (%s)', pg_temp.id(p_move), p_where)
    into v_count;
  return v_count;
end $$;
-- Both halves of every goal move share one amount and one date (reviewer condition).
create function pg_temp.mismatched_moves() returns bigint
language sql as $$
  select count(*) from (
    select transfer_id from steward.transactions where transfer_id is not null
    group by transfer_id
    having count(distinct amount) > 1 or count(distinct occurred_on) > 1 or count(distinct (deleted_at is null)) > 1
  ) bad
$$;

create function pg_temp.money_as(p_name text, p_person text, p_from text, p_to text, p_amount numeric) returns uuid
language plpgsql as $$
declare
  v_id uuid;
  v_sql text := format('select steward.move_money(%L, %L, %s)', pg_temp.id(p_from), pg_temp.id(p_to), p_amount);
begin
  perform pg_temp.claims_for(p_person);
  set local role authenticated;
  execute v_sql into v_id;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  insert into t_ids values (p_name, v_id);
  return v_id;
end $$;
create function pg_temp.money_sql(p_from text, p_to text, p_amount numeric) returns text
language sql as $$ select format('select steward.move_money(%L, %L, %s)', pg_temp.id(p_from), pg_temp.id(p_to), p_amount) $$;
create function pg_temp.text_of(p_move text, p_record text) returns text
language sql as $$
  select description from steward.transactions where transfer_id = pg_temp.id(p_move) and balance_record_id = pg_temp.id(p_record)
$$;
create function pg_temp.spend_sql(p_record text, p_amount numeric, p_description text) returns text
language sql as $$
  select format('insert into steward.transactions (household_id, budget_id, balance_record_id, direction, amount, description, occurred_on)
                 values (%L, %L, %L, %L, %s, %L, %L)',
                pg_temp.id('Oaks'), pg_temp.id('KitB'), pg_temp.id(p_record), 'expense', p_amount, p_description, pg_temp.today())
$$;

-- Setup ------------------------------------------------------------------------------
select pg_temp.make_household('Oaks', 'Pat');
select pg_temp.add_person('Oaks', 'Kit', 'child', (current_date - interval '10 years')::date);
select pg_temp.add_person('Oaks', 'Lee', 'child', (current_date - interval '20 years')::date);
select pg_temp.add_person('Oaks', 'Ada', 'other_adult');
select pg_temp.make_household('Elms', 'Eve');
update steward.people set first_signed_in_at = now() where id = pg_temp.id('Lee');
insert into t_ids values ('KitB', pg_temp.budget_of('Kit')), ('LeeB', pg_temp.budget_of('Lee')), ('EveB', pg_temp.budget_of('Eve'));
select pg_temp.make_record('KitCash', pg_temp.id('KitB'), 'account', 100, null, true);
select pg_temp.make_record('KitWardrobe', pg_temp.id('KitB'), 'savings', 0);
select pg_temp.make_record('KitGifts', pg_temp.id('KitB'), 'savings', 0);
select pg_temp.make_record('KitBike', pg_temp.id('KitB'), 'goal', 0, 150);
select pg_temp.make_record('LeeCash', pg_temp.id('LeeB'), 'account', 50, null, true);
select pg_temp.make_record('LeeHold', pg_temp.id('LeeB'), 'savings', 0);
select pg_temp.make_record('EveCash', pg_temp.id('EveB'), 'account', 50, null, true);
insert into steward.daily_limits (household_id, child_person_id, amount) values (pg_temp.id('Oaks'), pg_temp.id('Kit'), 12);

-- 1. Moves between Spending and Holding (D-2, D-4) ---------------------------------------------
select is(pg_temp.try_as('Kit', pg_temp.money_sql('KitCash', 'KitWardrobe', 40)), 'ok:1', 'a child moves money from Spending into Holding');
select pg_temp.money_as('M1', 'Kit', 'KitCash', 'KitWardrobe', 30);
select is(pg_temp.balance('KitWardrobe'), 70::numeric, 'the holding account goes up by both moves');
select is(pg_temp.balance('KitCash'), 30::numeric, 'and the spending account down');
select is(pg_temp.text_of('M1', 'KitCash'), 'Moved to KitWardrobe', 'the half that leaves says where it went');
select is(pg_temp.text_of('M1', 'KitWardrobe'), 'Moved from KitCash', 'the half that arrives says where it came from');
select is(pg_temp.halves('M1', format('occurred_on = %L and amount = 30', pg_temp.today())), 2::bigint, 'both halves: today, one amount');
select pg_temp.money_as('M2', 'Kit', 'KitWardrobe', 'KitGifts', 10);
select is(pg_temp.balance('KitGifts'), 10::numeric, 'money moves between two holding accounts');
select pg_temp.money_as('M3', 'Kit', 'KitWardrobe', 'KitCash', 5);
select is(pg_temp.balance('KitWardrobe'), 55::numeric, 'and back to Spending');
select is(pg_temp.try_as('Kit', pg_temp.money_sql('KitGifts', 'KitCash', 500)), 'ok:1',
  'B-1 (a): a move out of Spending or Holding isn''t checked against its balance');
select is(pg_temp.balance('KitGifts'), -490::numeric, 'so a holding account can go below zero, as with spending');
select is(pg_temp.try_as('Kit', pg_temp.money_sql('KitCash', 'KitGifts', 500)), 'ok:1', 'putting it back');

-- 2. Goals (D-3) ------------------------------------------------------------------------------------
select pg_temp.money_as('G1', 'Kit', 'KitWardrobe', 'KitBike', 20);
select is(pg_temp.text_of('G1', 'KitWardrobe'), 'Put into KitBike', 'a move into a goal reads as a Put in');
select is(pg_temp.text_of('G1', 'KitBike'), 'Put in from KitWardrobe', 'on both halves');
select matches(pg_temp.error_as('Kit', pg_temp.money_sql('KitBike', 'KitCash', 21)), '^P0001 goal_balance_too_low',
  'a goal can''t give more than it holds');
select is(pg_temp.try_as('Kit', pg_temp.money_sql('KitBike', 'KitCash', 20)), 'ok:1', 'but can give all of it');
select is(pg_temp.balance('KitBike'), 0::numeric, 'and holds nothing after');

-- 3. Refusals (D-2) ---------------------------------------------------------------------------------
select matches(pg_temp.error_as('Kit', pg_temp.money_sql('KitCash', 'KitCash', 1)), '^P0001 move_same_account', 'not to the same account');
select matches(pg_temp.error_as('Kit', pg_temp.money_sql('KitCash', 'LeeCash', 1)), '^P0001 account_unavailable', 'not into another budget');
select matches(pg_temp.error_as('Kit', pg_temp.money_sql('KitCash', 'EveCash', 1)), '^P0001 account_unavailable', 'not into another household');
select matches(pg_temp.error_as('Kit', pg_temp.money_sql('KitCash', 'KitGifts', 0)), '^P0001 amount_invalid', 'an amount of 0 is refused');
select matches(pg_temp.error_as('Kit', pg_temp.money_sql('KitCash', 'KitGifts', 1.234)), '^P0001 amount_invalid', 'more than 2 decimals is refused');
update steward.balance_records set archived_at = now() where id = pg_temp.id('KitGifts');
select matches(pg_temp.error_as('Kit', pg_temp.money_sql('KitCash', 'KitGifts', 1)), '^P0001 account_unavailable', 'not into an archived account');
update steward.balance_records set archived_at = null where id = pg_temp.id('KitGifts');

-- 4. Who may (D-2) ------------------------------------------------------------------------------------
select is(pg_temp.try_as('Pat', pg_temp.money_sql('KitCash', 'KitWardrobe', 1)), 'ok:1', 'a parent moves money in an under-18 child''s budget');
select is((select count(*) from steward.audit_events where kind = 'child_budget_edit' and actor_person_id = pg_temp.id('Pat')
  and table_name = 'transactions'), 2::bigint, 'D-7: History has a row for each half');
select pg_temp.money_as('L1', 'Lee', 'LeeCash', 'LeeHold', 5);
select is(pg_temp.balance('LeeHold'), 5::numeric, 'a grown child moves their own money');
select is(pg_temp.try_as('Pat', pg_temp.money_sql('LeeCash', 'LeeHold', 5)), '42501', 'a parent can''t in an 18+ child''s budget');
select is(pg_temp.try_as('Ada', pg_temp.money_sql('KitCash', 'KitWardrobe', 1)), '42501', 'nor an other adult');
select is(pg_temp.try_as('Eve', pg_temp.money_sql('KitCash', 'KitWardrobe', 1)), '42501', 'nor another household');
select is(pg_temp.try_as('Kit', format('select steward.move_money(%L, %L, 1)', gen_random_uuid(), pg_temp.id('KitCash'))), '42501',
  'an unknown account reads as not allowed');

-- 5. Not spending, and the daily limit still holds (D-4; reviewer addition) -----------------------------
select is((select count(*) from steward.transactions where budget_id = pg_temp.id('KitB') and transfer_id is not null
  and approval_status <> 'not_needed'), 0::bigint, 'no half of a move is marked against the daily limit');
select is(pg_temp.try_as('Kit', pg_temp.spend_sql('KitWardrobe', 8, 'Socks')), 'ok:1', 'the child pays 8 from Wardrobe');
select is((select approval_status::text from steward.transactions where description = 'Socks'), 'not_needed',
  'within the 12 daily limit');
select is(pg_temp.try_as('Kit', pg_temp.spend_sql('KitWardrobe', 9, 'Hat')), 'ok:1', 'then pays 9 more from Wardrobe');
select is((select approval_status::text from steward.transactions where description = 'Hat'), 'not_approved',
  'spending from a Holding account counts toward the daily limit (8 + 9 > 12)');

-- 6. Change and delete an account move (D-5, B-3 (a)) -----------------------------------------------------
select is(pg_temp.try_as('Kit', pg_temp.change_sql('M1', 25, pg_temp.today(), 'Winter coat')), 'ok:1', 'a child changes their move');
select is(pg_temp.halves('M1', 'amount = 25 and description = ''Winter coat'''), 2::bigint, 'both halves change together');
select is(pg_temp.try_as('Kit', pg_temp.change_sql('M1', 25, pg_temp.today(), '')), 'ok:1', 'an empty note');
select is(pg_temp.text_of('M1', 'KitCash'), 'Moved to KitWardrobe', 'puts back the automatic text');
select is(pg_temp.try_as('Kit', pg_temp.del_sql('M2', true)), 'ok:1', 'a child deletes a move between holding accounts');
select is(pg_temp.halves('M2', 'deleted_at is not null'), 2::bigint, 'both halves go');
select is(pg_temp.try_as('Kit', pg_temp.del_sql('M2', false)), 'ok:1', 'and Undo brings both back');
select matches(pg_temp.error_as('Kit', pg_temp.del_sql('G1', true)), '^P0001 goal_balance_too_low',
  'deleting a put-in the goal has already given back is refused');
select is(pg_temp.try_as('Pat', pg_temp.change_sql('M3', 6, pg_temp.today(), null)), 'ok:1', 'a parent changes an under-18 child''s move');
select is(pg_temp.try_as('Pat', pg_temp.change_sql('L1', 6, pg_temp.today(), null)), '42501', 'not an 18+ child''s');
select is(pg_temp.try_as('Kit', format('update steward.transactions set amount = 1 where transfer_id = %L', pg_temp.id('M1'))), 'P0001',
  'a client still can''t change a half directly (transfer_locked)');

-- 7. Every move's halves match; grants ------------------------------------------------------------------
select is(pg_temp.mismatched_moves(), 0::bigint, 'every move''s halves share one amount, one date and one deleted state');
select ok(not has_function_privilege('anon', 'steward.move_money(uuid, uuid, numeric)', 'execute'), 'grants: anon can''t move money');
select ok(has_function_privilege('authenticated', 'steward.move_money(uuid, uuid, numeric)', 'execute'), 'grants: signed-in people can');
select ok(not has_function_privilege('authenticated', 'private.lock_move(uuid)', 'execute'), 'grants: the lock helper is private');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('steward', 'private') and p.proname in ('move_money', 'lock_move', 'check_move_goals', 'change_goal_move', 'set_goal_move_deleted')
  and p.prosecdef and p.proconfig @> array['search_path=""']), 5::bigint, 'all run as owner with an empty search_path');

select * from finish();
rollback;
