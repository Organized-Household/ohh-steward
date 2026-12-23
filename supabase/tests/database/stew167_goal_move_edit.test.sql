-- STEW-167 Edit or delete money put into or taken out of a goal (DIP-STEW-167 D-1 to D-9;
-- reviewer conditions: both halves locked and always one amount and date, Undo refused when a half is gone).
-- Invented names only. Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted
-- database), like the S2.5 access suite. The whole file stops here, which CI reports as a failure.
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'goal move edit tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(65);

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

-- Setup ------------------------------------------------------------------------------
select pg_temp.make_household('Oaks', 'Pat');
select pg_temp.add_person('Oaks', 'Kit', 'child', (current_date - interval '10 years')::date);
select pg_temp.add_person('Oaks', 'Lee', 'child', (current_date - interval '20 years')::date);
select pg_temp.add_person('Oaks', 'Ada', 'other_adult');
select pg_temp.make_household('Elms', 'Eve');
update steward.people set first_signed_in_at = now() where id = pg_temp.id('Lee');
insert into t_ids values ('KitB', pg_temp.budget_of('Kit')), ('LeeB', pg_temp.budget_of('Lee'));
select pg_temp.make_record('KitCash', pg_temp.id('KitB'), 'account', 100, null, true);
select pg_temp.make_record('KitBike', pg_temp.id('KitB'), 'goal', 0, 150);
select pg_temp.make_record('LeeCash', pg_temp.id('LeeB'), 'account', 50, null, true);
select pg_temp.make_record('LeeCar', pg_temp.id('LeeB'), 'goal', 0, 5000);
-- The bike goal was made a month ago, so earlier days can be picked.
update steward.balance_records set created_at = now() - interval '30 days' where id = pg_temp.id('KitBike');

select pg_temp.move_as('A', 'Kit', 'KitBike', 'KitCash', 30, 'in');
select pg_temp.move_as('B', 'Kit', 'KitBike', 'KitCash', 20, 'in');
select pg_temp.move_as('C', 'Kit', 'KitBike', 'KitCash', 10, 'out');
select pg_temp.move_as('L', 'Lee', 'LeeCar', 'LeeCash', 10, 'in');

-- A leftover move into the bike goal, made the way move_leftover makes one (B-2).
select pg_temp.claims_for('Kit');
insert into steward.periods (household_id, budget_id, start_date, end_date)
  values (pg_temp.id('Oaks'), pg_temp.id('KitB'), date '2026-01-01', date '2026-01-31');
insert into t_ids values ('LeftT', gen_random_uuid());
insert into steward.leftover_moves (household_id, budget_id, period_id, transfer_id, amount)
  select pg_temp.id('Oaks'), pg_temp.id('KitB'), p.id, pg_temp.id('LeftT'), 5
  from steward.periods p where p.budget_id = pg_temp.id('KitB');
insert into steward.transactions (household_id, budget_id, balance_record_id, direction, amount, description, occurred_on, transfer_id)
  values (pg_temp.id('Oaks'), pg_temp.id('KitB'), pg_temp.id('KitCash'), 'expense', 5, 'Leftover from January to KitBike', pg_temp.today(), pg_temp.id('LeftT')),
         (pg_temp.id('Oaks'), pg_temp.id('KitB'), pg_temp.id('KitBike'), 'income', 5, 'Leftover from January', pg_temp.today(), pg_temp.id('LeftT'));
select set_config('request.jwt.claims', '', true);

select is(pg_temp.balance('KitBike'), 45::numeric, 'setup: the bike goal holds 30 + 20 - 10 + 5');

-- 1. Changing a move (D-4, D-5) ---------------------------------------------------------------
select is(pg_temp.try_as('Kit', pg_temp.change_sql('A', 25, pg_temp.today() - 3, 'Birthday money')), 'ok:1',
  'change: a child changes the amount, date and note of their own put-in');
select is(pg_temp.halves('A', format('amount = 25 and occurred_on = %L and description = %L', pg_temp.today() - 3, 'Birthday money')),
  2::bigint, 'change: both halves carry the new amount, date and note');
select is(pg_temp.balance('KitBike'), 40::numeric, 'change: the goal goes down by 5');
select is(pg_temp.balance('KitCash'), 60::numeric, 'change: the account goes up by 5 (100 - 25 - 20 + 10 - 5)');
select is(pg_temp.try_as('Kit', pg_temp.change_sql('A', 26, pg_temp.today() - 3, null)), 'ok:1', 'change: no note keeps the descriptions');
select is(pg_temp.halves('A', 'amount = 26 and description = ''Birthday money'''), 2::bigint, 'change: the note stays on both halves');
select is(pg_temp.try_as('Kit', pg_temp.change_sql('A', 26, pg_temp.today() - 3, '  ')), 'ok:1', 'change: an empty note');
select is(pg_temp.halves('A', format('(balance_record_id = %L and description = ''Put in from KitCash'') or
   (balance_record_id = %L and description = ''Put into KitBike'')', pg_temp.id('KitBike'), pg_temp.id('KitCash'))),
  2::bigint, 'change: an empty note puts back the automatic descriptions');
select is(pg_temp.try_as('Kit', pg_temp.change_sql('C', 12, pg_temp.today(), '')), 'ok:1', 'change: a take-out can change too');
select is(pg_temp.halves('C', format('(balance_record_id = %L and description = ''Taken out to KitCash'') or
   (balance_record_id = %L and description = ''Taken out of KitBike'')', pg_temp.id('KitBike'), pg_temp.id('KitCash'))),
  2::bigint, 'change: a take-out gets its own automatic descriptions back');
select is(pg_temp.balance('KitBike'), 39::numeric, 'change: the goal now holds 26 + 20 - 12 + 5');

-- 2. Refusals on a change (D-4, D-6) ---------------------------------------------------------------
select matches(pg_temp.error_as('Kit', pg_temp.change_sql('A', 0, pg_temp.today(), null)), '^P0001 amount_invalid', 'change: an amount of 0 is refused');
select matches(pg_temp.error_as('Kit', pg_temp.change_sql('A', 1.234, pg_temp.today(), null)), '^P0001 amount_invalid', 'change: more than 2 decimals is refused');
select matches(pg_temp.error_as('Kit', pg_temp.change_sql('A', 26, pg_temp.today() + 1, null)), '^P0001 date_invalid', 'change: a day after today is refused');
select matches(pg_temp.error_as('Kit', pg_temp.change_sql('A', 26, pg_temp.today() - 40, null)), '^P0001 date_invalid', 'change: a day before the goal was made is refused');
select matches(pg_temp.error_as('Kit', pg_temp.change_sql('A', 26, null, null)), '^P0001 date_invalid', 'change: no date is refused');
select matches(pg_temp.error_as('Kit', pg_temp.change_sql('A', 26, pg_temp.today(), repeat('x', 121))), '^P0001 note_invalid', 'change: a note over 120 characters is refused');
select matches(pg_temp.error_as('Kit', pg_temp.change_sql('C', 52, pg_temp.today(), null)), '^P0001 goal_balance_too_low',
  'change: a take-out can''t grow past what the goal holds');
select is(pg_temp.try_as('Kit', pg_temp.change_sql('C', 40, pg_temp.today(), null)), 'ok:1',
  'change: a take-out can grow up to what the goal holds (26 + 20 - 40 + 5 = 11)');
select matches(pg_temp.error_as('Kit', pg_temp.change_sql('B', 1, pg_temp.today(), null)), '^P0001 goal_balance_too_low',
  'change: a put-in can''t shrink below what was taken out since (26 + 1 - 40 + 5 < 0)');
select is(pg_temp.halves('B', 'amount = 20'), 2::bigint, 'change: a refused change leaves both halves as they were');

-- 3. Delete and Undo (D-1, D-6; reviewer conditions) -------------------------------------------
-- The goal holds 26 + 20 - 40 + 5 = 11.
select matches(pg_temp.error_as('Kit', pg_temp.del_sql('A', true)), '^P0001 goal_balance_too_low',
  'delete: a put-in can''t go when the goal would fall below zero');
select is(pg_temp.try_as('Kit', pg_temp.del_sql('C', true)), 'ok:1', 'delete: a child deletes their take-out');
select is(pg_temp.halves('C', 'deleted_at is not null'), 2::bigint, 'delete: both halves are deleted together');
select is(pg_temp.balance('KitBike'), 51::numeric, 'delete: deleted halves are left out of the goal''s balance');
select is(pg_temp.balance('KitCash'), 49::numeric, 'delete: and out of the account''s (100 - 26 - 20 - 5)');
select matches(pg_temp.error_as('Kit', pg_temp.del_sql('C', true)), '^P0001 move_unavailable', 'delete: a deleted move can''t be deleted again');
select matches(pg_temp.error_as('Kit', pg_temp.change_sql('C', 5, pg_temp.today(), null)), '^P0001 move_unavailable', 'change: a deleted move can''t be changed');
select is(pg_temp.try_as('Kit', pg_temp.del_sql('A', true)), 'ok:1', 'delete: with the take-out gone, the put-in can go');
select is(pg_temp.balance('KitBike'), 25::numeric, 'delete: the goal holds 20 + 5');
select matches(pg_temp.error_as('Kit', pg_temp.del_sql('C', false)), '^P0001 goal_balance_too_low',
  'undo: a take-out can''t come back when the goal no longer holds it');
select is(pg_temp.try_as('Kit', pg_temp.del_sql('A', false)), 'ok:1', 'undo: the put-in comes back');
select is(pg_temp.halves('A', 'deleted_at is null'), 2::bigint, 'undo: both halves come back together');
select is(pg_temp.try_as('Kit', pg_temp.del_sql('C', false)), 'ok:1', 'undo: then the take-out can come back');
select is(pg_temp.balance('KitBike'), 11::numeric, 'undo: the goal is back to 26 + 20 - 40 + 5');
select matches(pg_temp.error_as('Kit', pg_temp.del_sql('B', false)), '^P0001 move_unavailable', 'undo: a live move has nothing to bring back');
-- A move with one half gone can't come back (reviewer condition).
select pg_temp.move_as('D', 'Kit', 'KitBike', 'KitCash', 3, 'in');
select is(pg_temp.try_as('Kit', pg_temp.del_sql('D', true)), 'ok:1', 'delete: a fourth move');
delete from steward.transactions where transfer_id = pg_temp.id('D') and balance_record_id = pg_temp.id('KitCash');
select matches(pg_temp.error_as('Kit', pg_temp.del_sql('D', false)), '^P0001 move_unavailable', 'undo: refused when one half is gone');
select is(pg_temp.halves('D', 'deleted_at is not null'), 1::bigint, 'undo: the half that is left stays deleted');
delete from steward.transactions where transfer_id = pg_temp.id('D');

-- 4. Who may (D-3, D-7) ------------------------------------------------------------------------------
select is(pg_temp.try_as('Pat', pg_temp.change_sql('C', 39, pg_temp.today(), null)), 'ok:1', 'who: a parent changes an under-18 child''s move');
select is((select count(*) from steward.audit_events where kind = 'child_budget_edit' and table_name = 'transactions'
  and actor_person_id = pg_temp.id('Pat') and row_id in (select id from steward.transactions where transfer_id = pg_temp.id('C'))
  and (before ->> 'amount')::numeric = 40 and (after ->> 'amount')::numeric = 39), 2::bigint,
  'who: History has a row for each half, with the old and new amount');
select is(pg_temp.try_as('Pat', pg_temp.del_sql('C', true)), 'ok:1', 'who: a parent deletes an under-18 child''s move');
select is((select count(*) from steward.audit_events where kind = 'child_budget_edit' and table_name = 'transactions'
  and actor_person_id = pg_temp.id('Pat') and row_id in (select id from steward.transactions where transfer_id = pg_temp.id('C'))
  and before ->> 'deleted_at' is null and after ->> 'deleted_at' is not null), 2::bigint, 'who: and History shows both halves deleted');
select is(pg_temp.try_as('Pat', pg_temp.del_sql('C', false)), 'ok:1', 'who: and brings it back');
select is(pg_temp.try_as('Lee', pg_temp.change_sql('L', 12, pg_temp.today(), null)), 'ok:1', 'who: a grown child changes their own move');
select is(pg_temp.try_as('Pat', pg_temp.change_sql('L', 15, pg_temp.today(), null)), '42501', 'who: a parent can''t change an 18+ child''s move');
select is(pg_temp.try_as('Pat', pg_temp.del_sql('L', true)), '42501', 'who: nor delete it');
select is(pg_temp.try_as('Ada', pg_temp.change_sql('B', 22, pg_temp.today(), null)), '42501', 'who: an other adult can''t change a child''s move');
select is(pg_temp.try_as('Eve', pg_temp.change_sql('B', 22, pg_temp.today(), null)), '42501', 'who: nor someone from another household');
select is(pg_temp.try_as('Eve', pg_temp.del_sql('B', true)), '42501', 'who: nor delete it');
select is(pg_temp.halves('L', 'amount = 12'), 2::bigint, 'who: refused calls change nothing');

-- 5. Which moves (D-2, B-2) ----------------------------------------------------------------------------
select matches(pg_temp.error_as('Kit', pg_temp.change_sql('LeftT', 4, pg_temp.today(), null)), '^P0001 move_unavailable', 'which: a leftover move stays fixed');
select matches(pg_temp.error_as('Kit', pg_temp.del_sql('LeftT', true)), '^P0001 move_unavailable', 'which: and can''t be deleted');
select matches(pg_temp.error_as('Kit', format('select steward.change_goal_move(%L, 5, %L, null)', gen_random_uuid(), pg_temp.today())),
  '^42501 not_allowed', 'which: an unknown move reads as not allowed');
select is(pg_temp.try_as('Kit', format('update steward.transactions set amount = 1 where transfer_id = %L', pg_temp.id('B'))), 'P0001',
  'which: a client still can''t change a half directly (transfer_locked)');
select pg_temp.move_as('P', 'Kit', 'KitBike', 'KitCash', 1, 'in');
update steward.balance_records set archived_at = now() where id = pg_temp.id('KitBike');
select matches(pg_temp.error_as('Kit', pg_temp.change_sql('P', 2, pg_temp.today(), null)), '^P0001 goal_unavailable', 'which: a goal put away can''t have its moves changed');
update steward.balance_records set archived_at = null where id = pg_temp.id('KitBike');

-- 6. Both halves always match, and grants (reviewer conditions) -------------------------------------
select is(pg_temp.mismatched_moves(), 0::bigint, 'every goal move''s halves share one amount, one date and one deleted state');
select ok(not has_function_privilege('anon', 'steward.change_goal_move(uuid, numeric, date, text)', 'execute'), 'grants: anon can''t change a move');
select ok(not has_function_privilege('anon', 'steward.set_goal_move_deleted(uuid, boolean)', 'execute'), 'grants: anon can''t delete a move');
select ok(has_function_privilege('authenticated', 'steward.change_goal_move(uuid, numeric, date, text)', 'execute'), 'grants: signed-in people can call change');
select ok(has_function_privilege('authenticated', 'steward.set_goal_move_deleted(uuid, boolean)', 'execute'), 'grants: and delete');
select ok(not has_function_privilege('authenticated', 'private.lock_move(uuid)', 'execute'), 'grants: the lock helper is private (lock_move since STEW-168)');
select ok(not has_function_privilege('authenticated', 'private.goal_balance_after(uuid, numeric, numeric)', 'execute'), 'grants: and the balance helper');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('steward', 'private') and p.proname in ('change_goal_move', 'set_goal_move_deleted', 'lock_move', 'goal_balance_after')
  and p.prosecdef and p.proconfig @> array['search_path=""']), 4::bigint, 'all four run as owner with an empty search_path');

select * from finish();
rollback;
