-- STEW-199 Members can delete a savings goal and choose where its money goes (DIP-STEW-199 D-1 to D-4; reviewer's
-- conditions: no account to move to, a notice to the child, amounts that changed since the preview).
-- Invented names only. Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted
-- database), like the S2.5 access suite. The whole file stops here, which CI reports as a failure.
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'goal delete tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(25);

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

create function pg_temp.balance(p_record text) returns numeric
language sql as $$
  select current_balance from steward.balance_record_totals where balance_record_id = pg_temp.id(p_record)
$$;

-- STEW-199 helpers ----------------------------------------------------------------------
-- The preview as the named person (ids looked up before the role switch).
create function pg_temp.preview_as(p_person text, p_goal text) returns jsonb
language plpgsql as $$
declare
  v_goal uuid := pg_temp.id(p_goal);
  v_result jsonb;
begin
  perform pg_temp.claims_for(p_person);
  set local role authenticated;
  v_result := steward.goal_delete_preview(v_goal);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;
create function pg_temp.delete_sql(p_goal text, p_mode text, p_to text, p_fingerprint text) returns text
language sql as $$
  select format('select steward.delete_goal(%L, %L, %L, %L)', pg_temp.id(p_goal), p_mode,
                case when p_to is null then null else pg_temp.id(p_to) end, p_fingerprint)
$$;
create function pg_temp.notices(p_person text) returns bigint
language sql as $$ select count(*) from steward.notices where recipient_person_id = pg_temp.id(p_person) and kind = 'goal_deleted' $$;

-- Setup ------------------------------------------------------------------------------
select pg_temp.make_household('Oaks', 'Pat');
select pg_temp.add_person('Oaks', 'Kit', 'child', (current_date - interval '10 years')::date);
select pg_temp.add_person('Oaks', 'Lee', 'child', (current_date - interval '20 years')::date);
select pg_temp.add_person('Oaks', 'Ivy', 'child', (current_date - interval '8 years')::date);
select pg_temp.make_household('Elms', 'Eve');
update steward.people set first_signed_in_at = now() where id = pg_temp.id('Lee');
insert into t_ids values ('KitB', pg_temp.budget_of('Kit')), ('LeeB', pg_temp.budget_of('Lee')), ('IvyB', pg_temp.budget_of('Ivy'));
select pg_temp.make_record('KitCash', pg_temp.id('KitB'), 'account', 100, null, true);
select pg_temp.make_record('KitWardrobe', pg_temp.id('KitB'), 'savings', 20);
select pg_temp.make_record('KitOld', pg_temp.id('KitB'), 'account', 10);
select pg_temp.make_record('KitBike', pg_temp.id('KitB'), 'goal', 0, 150);
select pg_temp.make_record('KitTrip', pg_temp.id('KitB'), 'goal', 4, 100);
select pg_temp.make_record('KitCar', pg_temp.id('KitB'), 'goal', 0, 100);
select pg_temp.make_record('LeeCash', pg_temp.id('LeeB'), 'account', 50, null, true);
select pg_temp.make_record('LeeGoal', pg_temp.id('LeeB'), 'goal', 0, 10);
select pg_temp.make_record('IvyCash', pg_temp.id('IvyB'), 'account', 5, null, true);
select pg_temp.make_record('IvyGoal', pg_temp.id('IvyB'), 'goal', 3, 10);
update steward.balance_records set archived_at = now() where id = pg_temp.id('IvyCash');

select pg_temp.money_as('m1', 'Kit', 'KitCash', 'KitBike', 10);
select pg_temp.money_as('m2', 'Kit', 'KitWardrobe', 'KitBike', 5);
select pg_temp.money_as('m3', 'Kit', 'KitBike', 'KitCash', 2);
select pg_temp.money_as('m4', 'Kit', 'KitCash', 'KitTrip', 6);
select pg_temp.money_as('m5', 'Kit', 'KitOld', 'KitTrip', 3);
update steward.balance_records set archived_at = now() where id = pg_temp.id('KitOld');
select pg_temp.money_as('m6', 'Kit', 'KitCash', 'KitCar', 7);

-- The preview (D-2) -----------------------------------------------------------------------
select is((pg_temp.preview_as('Kit', 'KitBike') ->> 'balance')::numeric, 13.00, 'Bike holds 13');
select is((select (e ->> 'amount')::numeric from jsonb_array_elements(pg_temp.preview_as('Kit', 'KitBike') -> 'sources') e
           where e ->> 'name' = 'KitCash'), 8.00, 'net from Cash: 10 in, 2 back');
select is((pg_temp.preview_as('Kit', 'KitBike') ->> 'rest')::numeric, 0.00, 'all of Bike came from live accounts');
select is((pg_temp.preview_as('Kit', 'KitTrip') ->> 'rest')::numeric, 7.00, 'Trip''s opening 4 and the 3 from an archived account are the rest');

-- Back where it came from, by a parent: moves, delete, and a notice to the child --------------------
select is(pg_temp.try_as('Pat', pg_temp.delete_sql('KitBike', 'sources', null, pg_temp.preview_as('Pat', 'KitBike') ->> 'fingerprint')),
  'ok:1', 'a parent deletes a child''s goal, money back where it came from');
select is(pg_temp.balance('KitCash'), 100 - 10 + 2 - 6 - 7 + 8.00, 'Cash got its 8 back');
select is(pg_temp.balance('KitWardrobe'), 20.00, 'Wardrobe got its 5 back');
select ok((select deleted_at is not null from steward.balance_records where id = pg_temp.id('KitBike')), 'Bike is soft-deleted');
select is(pg_temp.balance('KitBike'), 0.00, 'Bike is empty');
select is(pg_temp.notices('Kit'), 1::bigint, 'Kit gets a notice');
select is((select payload ->> 'deleted_by_name' from steward.notices where recipient_person_id = pg_temp.id('Kit') and kind = 'goal_deleted'),
  'Pat', 'the notice names the parent');
select is(pg_temp.try_as('Kit', pg_temp.money_sql('KitCash', 'KitBike', 1)), 'P0001', 'nothing moves into a deleted goal');

-- Refusals --------------------------------------------------------------------------------
select matches(pg_temp.error_as('Kit', pg_temp.delete_sql('KitTrip', 'sources', null, pg_temp.preview_as('Kit', 'KitTrip') ->> 'fingerprint')),
  'rest_needs_account', 'the rest needs an account');
select matches(pg_temp.error_as('Kit', pg_temp.delete_sql('KitTrip', 'sources', 'KitCash', 'not-the-fingerprint')),
  'goal_changed', 'amounts that changed since the preview are refused');
select matches(pg_temp.error_as('Kit', pg_temp.delete_sql('KitTrip', 'sources', 'KitCar', pg_temp.preview_as('Kit', 'KitTrip') ->> 'fingerprint')),
  'account_unavailable', 'a goal can''t take the rest');
select matches(pg_temp.error_as('Kit', pg_temp.delete_sql('KitTrip', 'all', 'KitCash', pg_temp.preview_as('Kit', 'KitTrip') ->> 'fingerprint')),
  'mode_invalid', 'an unknown mode is refused');

-- The child deletes their own goal: the rest goes to the account picked, no notice ------------------
select is(pg_temp.try_as('Kit', pg_temp.delete_sql('KitTrip', 'sources', 'KitWardrobe', pg_temp.preview_as('Kit', 'KitTrip') ->> 'fingerprint')),
  'ok:1', 'a child deletes their own goal');
select is(pg_temp.balance('KitWardrobe'), 27.00, 'the rest of 7 went to Wardrobe');
select is(pg_temp.notices('Kit'), 1::bigint, 'no notice for deleting your own goal');

-- All into one account --------------------------------------------------------------------
select is(pg_temp.try_as('Kit', pg_temp.delete_sql('KitCar', 'one', 'KitWardrobe', pg_temp.preview_as('Kit', 'KitCar') ->> 'fingerprint')),
  'ok:1', 'all of Car into one account');
select is(pg_temp.balance('KitWardrobe'), 34.00, 'Wardrobe got Car''s 7');

-- Who may (D-1) ---------------------------------------------------------------------------
select is(pg_temp.try_as('Pat', format('select steward.goal_delete_preview(%L)', pg_temp.id('LeeGoal'))), '42501',
  'a parent can''t delete an 18+ member''s goal');
select is(pg_temp.try_as('Eve', format('select steward.goal_delete_preview(%L)', pg_temp.id('KitCash'))), '42501',
  'another household can''t');

-- No live account to move to (reviewer's condition 1) ------------------------------------------
select is((pg_temp.preview_as('Pat', 'IvyGoal') ->> 'has_account')::boolean, false, 'Ivy''s budget has no live account');
select matches(pg_temp.error_as('Pat', pg_temp.delete_sql('IvyGoal', 'one', 'IvyCash', pg_temp.preview_as('Pat', 'IvyGoal') ->> 'fingerprint')),
  'account_unavailable', 'an archived account can''t take the money');

select * from finish();
rollback;
