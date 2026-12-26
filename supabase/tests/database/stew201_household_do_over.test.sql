-- STEW-201 Household do-over, one member at a time, owner only (DIP-STEW-201 D-2 to D-4; reviewer's fix: a payday
-- allowance after a reset keeps a step done; only active members count). Builds on STEW-200.
-- Invented names only. Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted
-- database), like the S2.5 access suite. The whole file stops here, which CI reports as a failure.
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'household do-over tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(20);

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

-- STEW-200 helpers ----------------------------------------------------------------------
create function pg_temp.preview_as(p_person text, p_budget text) returns jsonb
language plpgsql as $$
declare
  v_budget uuid := pg_temp.id(p_budget);
  v_result jsonb;
begin
  perform pg_temp.claims_for(p_person);
  set local role authenticated;
  v_result := steward.budget_reset_preview(v_budget);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;
create function pg_temp.reset_sql(p_budget text, p_fingerprint text) returns text
language sql as $$ select format('select steward.reset_budget(%L, %L)', pg_temp.id(p_budget), p_fingerprint) $$;
create function pg_temp.undo_sql(p_budget text) returns text
language sql as $$ select format('select steward.undo_budget_reset(%L)', pg_temp.id(p_budget)) $$;
-- An entry added by the named person, as a client would (ids looked up before the role switch).
create function pg_temp.entry_as(p_name text, p_person text, p_record text, p_amount numeric,
                                 p_direction steward.transaction_direction default 'expense') returns uuid
language plpgsql as $$
declare
  v_id uuid;
  v_sql text := format(
    'insert into steward.transactions (household_id, budget_id, balance_record_id, direction, amount, description, occurred_on)
     select household_id, budget_id, id, %L, %s, %L, %L from steward.balance_records where id = %L returning id',
    p_direction, p_amount, p_name, pg_temp.today(), pg_temp.id(p_record));
begin
  perform pg_temp.claims_for(p_person);
  set local role authenticated;
  execute v_sql into v_id;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  insert into t_ids values (p_name, v_id);
  return v_id;
end $$;
create function pg_temp.live(p_budget text) returns bigint
language sql as $$ select count(*) from steward.transactions where budget_id = pg_temp.id(p_budget) and deleted_at is null $$;
create function pg_temp.budget_total(p_budget text) returns numeric
language sql as $$
  select coalesce(sum(t.current_balance), 0) from steward.balance_record_totals t
  join steward.balance_records r on r.id = t.balance_record_id where r.budget_id = pg_temp.id(p_budget)
$$;
create function pg_temp.notices(p_person text, p_kind steward.notice_kind) returns bigint
language sql as $$ select count(*) from steward.notices where recipient_person_id = pg_temp.id(p_person) and kind = p_kind $$;

create function pg_temp.status_as(p_person text) returns jsonb
language plpgsql as $$
declare
  v_result jsonb;
begin
  perform pg_temp.claims_for(p_person);
  set local role authenticated;
  v_result := steward.household_do_over_status();
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;
create function pg_temp.step_clear(p_budget text) returns boolean
language sql as $$
  select (s ->> 'clear')::boolean from jsonb_array_elements(pg_temp.status_as('Pat') -> 'steps') s
  where s ->> 'budget_id' = pg_temp.id(p_budget)::text
$$;
create function pg_temp.reset_as(p_person text, p_budget text) returns text
language sql as $$ select pg_temp.try_as(p_person, pg_temp.reset_sql(p_budget, pg_temp.preview_as(p_person, p_budget) ->> 'fingerprint')) $$;

-- Setup ------------------------------------------------------------------------------
select pg_temp.make_household('Oaks', 'Pat');
select pg_temp.add_person('Oaks', 'Kit', 'child', (current_date - interval '10 years')::date);
select pg_temp.add_person('Oaks', 'Lee', 'child', (current_date - interval '20 years')::date);
select pg_temp.add_person('Oaks', 'Sam', 'other_adult');
select pg_temp.add_person('Oaks', 'Rex', 'other_adult');
update steward.people set first_signed_in_at = now() where id = pg_temp.id('Lee');
insert into t_ids values ('KitB', pg_temp.budget_of('Kit')), ('LeeB', pg_temp.budget_of('Lee')),
  ('SamB', pg_temp.budget_of('Sam')), ('PatB', pg_temp.budget_of('Pat')), ('RexB', pg_temp.budget_of('Rex')),
  ('HomeB', (select id from steward.budgets where household_id = pg_temp.id('Oaks') and kind = 'household'));
select pg_temp.make_record('KitCash', pg_temp.id('KitB'), 'account', 10, null, true);
select pg_temp.make_record('LeeCash', pg_temp.id('LeeB'), 'account', 0, null, true);
select pg_temp.make_record('SamCash', pg_temp.id('SamB'), 'account', 0, null, true);
select pg_temp.make_record('RexCash', pg_temp.id('RexB'), 'account', 9, null, true);
select pg_temp.make_record('PatCash', pg_temp.id('PatB'), 'account', 5, null, true);
select pg_temp.make_record('HomeCash', pg_temp.id('HomeB'), 'account', 50, null, true);
select pg_temp.entry_as('k1', 'Kit', 'KitCash', 2);
select pg_temp.entry_as('s1', 'Sam', 'SamCash', 3, 'income');
select pg_temp.entry_as('r1', 'Rex', 'RexCash', 1);
select pg_temp.entry_as('h1', 'Pat', 'HomeCash', 4);
-- Rex is removed: a removed member never blocks the Household step (reviewer).
update steward.people set status = 'removed' where id = pg_temp.id('Rex');
select pg_temp.add_person('Oaks', 'Dee', 'parent');
insert into t_ids values ('DeeB', pg_temp.budget_of('Dee'));
select pg_temp.make_record('DeeCash', pg_temp.id('DeeB'), 'account', 0, null, true);
select pg_temp.entry_as('d1', 'Dee', 'DeeCash', 1, 'income');

-- D-4: the steps ---------------------------------------------------------------------------------
select is(pg_temp.try_as('Dee', 'select steward.household_do_over_status()'), '42501',
  'D-4: only the owner reads the do-over steps');
select is((select array_agg(s ->> 'kind' order by n) from jsonb_array_elements(pg_temp.status_as('Pat') -> 'steps') with ordinality x(s, n)),
  array['child', 'adult', 'adult', 'adult', 'household', 'owner'],
  'D-2: children under 18, then the other adults, then the Household budget, then the owner');
select is((select array_agg(coalesce(s ->> 'name', '-') order by n) from jsonb_array_elements(pg_temp.status_as('Pat') -> 'steps') with ordinality x(s, n)),
  array['Kit', 'Dee', 'Lee', 'Sam', '-', 'Pat'],
  'D-2: adults by name; the removed member is left out');
select is((select array_agg(k order by k) from jsonb_object_keys(pg_temp.status_as('Pat') -> 'steps' -> 3) k),
  array['budget_id', 'clear', 'currency', 'kind', 'name'], 'D-4: an adult''s step carries no amounts or counts');
select is((select array_agg((s ->> 'clear')::boolean order by n) from jsonb_array_elements(pg_temp.status_as('Pat') -> 'steps') with ordinality x(s, n)),
  array[false, false, true, false, false, false],
  'D-2: a budget with no entries and openings at 0 is already clear');

-- D-3: the Household budget waits -----------------------------------------------------------------
select is(pg_temp.error_as('Pat', pg_temp.reset_sql('HomeB', pg_temp.preview_as('Pat', 'HomeB') ->> 'fingerprint')),
  'P0001 household_not_ready', 'D-3: the Household budget waits while a member''s budget isn''t clear');
select is(pg_temp.try_as('Dee', pg_temp.reset_sql('HomeB', 'x')), '42501', 'D-3: another parent can''t reset the Household budget');

-- One member at a time ----------------------------------------------------------------------------
select is(pg_temp.reset_as('Pat', 'KitB'), 'ok:1', 'D-2 step 1: the owner resets a child''s budget');
select pg_temp.claims_for('Pat');
insert into steward.transactions (household_id, budget_id, balance_record_id, direction, amount, description, occurred_on, source)
select household_id, budget_id, id, 'income', 2, 'Allowance', pg_temp.today(), 'allowance'
from steward.balance_records where id = pg_temp.id('KitCash');
select set_config('request.jwt.claims', '', true);
select is(pg_temp.step_clear('KitB'), true, 'reviewer: a payday allowance after the reset keeps the child''s step done');
select pg_temp.entry_as('k2', 'Kit', 'KitCash', 1);
select is(pg_temp.step_clear('KitB'), false, 'D-2: an entry the child adds after the reset opens the step again');
select is(pg_temp.reset_as('Pat', 'KitB'), 'ok:1', 'D-2: the owner resets it again');
select is(pg_temp.reset_as('Sam', 'SamB'), 'ok:1', 'D-2 step 2: an other adult resets their own budget');
select is(pg_temp.reset_as('Dee', 'DeeB'), 'ok:1', 'D-2 step 2: the other parent resets their own budget');
select is((pg_temp.status_as('Pat') ->> 'members_clear')::boolean, true,
  'reviewer: every active member is clear; the removed member''s budget doesn''t count');

-- D-3: the Household budget, then the owner ------------------------------------------------------------
select is(pg_temp.reset_as('Pat', 'HomeB'), 'ok:1', 'D-3: the owner resets the Household budget once every member is clear');
select is((select count(*) from steward.notices where recipient_person_id = pg_temp.id('Dee') and kind = 'budget_reset'
           and payload ->> 'budget_kind' = 'household'), 1::bigint, 'D-3: the other parent gets a notice');
select is((select count(*) from steward.notices where kind = 'budget_reset' and payload ->> 'budget_kind' = 'household'
           and recipient_person_id <> pg_temp.id('Dee')), 0::bigint, 'D-3: nobody else gets the Household notice');
select pg_temp.entry_as('k3', 'Kit', 'KitCash', 1);
select is(pg_temp.try_as('Pat', pg_temp.undo_sql('HomeB')), 'ok:1',
  'D-3: the owner can undo the Household reset even after a member adds an entry');
select is(pg_temp.balance('HomeCash'), 46::numeric, 'D-3: the Household budget''s entries and opening balance are back');
select is(pg_temp.reset_as('Pat', 'PatB'), 'ok:1', 'D-2 step 4: the owner resets their own budget last');

select * from finish();
rollback;
