-- STEW-200 Reset one member's budget, with Undo (DIP-STEW-200 D-1 to D-5; reviewer's conditions: a pair that spans two
-- budgets, undo ends on a later account or goal change, undo brings back only what the reset archived).
-- Invented names only. Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted
-- database), like the S2.5 access suite. The whole file stops here, which CI reports as a failure.
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'budget reset tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(32);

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

-- Setup ------------------------------------------------------------------------------
select pg_temp.make_household('Oaks', 'Pat');
select pg_temp.add_person('Oaks', 'Kit', 'child', (current_date - interval '10 years')::date);
select pg_temp.add_person('Oaks', 'Lee', 'child', (current_date - interval '20 years')::date);
select pg_temp.add_person('Oaks', 'Sam', 'other_adult');
select pg_temp.make_household('Elms', 'Eve');
update steward.people set first_signed_in_at = now() where id = pg_temp.id('Lee');
insert into t_ids values ('KitB', pg_temp.budget_of('Kit')), ('LeeB', pg_temp.budget_of('Lee')),
  ('SamB', pg_temp.budget_of('Sam')), ('PatB', pg_temp.budget_of('Pat')),
  ('HomeB', (select id from steward.budgets where household_id = pg_temp.id('Oaks') and kind = 'household'));
select pg_temp.make_record('KitCash', pg_temp.id('KitB'), 'account', 100, null, true);
select pg_temp.make_record('KitSave', pg_temp.id('KitB'), 'savings', 20);
select pg_temp.make_record('KitGoal', pg_temp.id('KitB'), 'goal', 0, 50);
select pg_temp.make_record('PatCash', pg_temp.id('PatB'), 'account', 30, null, true);
select pg_temp.make_record('LeeCash', pg_temp.id('LeeB'), 'account', 40, null, true);

select pg_temp.entry_as('e1', 'Kit', 'KitCash', 5);
select pg_temp.entry_as('e2', 'Pat', 'KitCash', 7, 'income');
select pg_temp.money_as('m1', 'Kit', 'KitCash', 'KitGoal', 10);
select pg_temp.entry_as('eDel', 'Kit', 'KitCash', 3);
select pg_temp.try_as('Kit', format('update steward.transactions set deleted_at = now() where id = %L', pg_temp.id('eDel'))) = 'ok:1' as done;
select pg_temp.entry_as('l1', 'Lee', 'LeeCash', 6);

-- A pair that spans two budgets (none are made today; reviewer's condition 1), made by hand.
select pg_temp.claims_for('Pat');
insert into steward.transactions (household_id, budget_id, balance_record_id, direction, amount, description, occurred_on, transfer_id)
select r.household_id, r.budget_id, r.id, d.dir, 4, 'Pair', pg_temp.today(), '0e0e0e0e-0000-4000-8000-00000000000e'
from (values ('KitCash', 'income'::steward.transaction_direction), ('PatCash', 'expense')) d(rec, dir)
join steward.balance_records r on r.id = pg_temp.id(d.rec);
select set_config('request.jwt.claims', '', true);

-- D-1, D-5: who may reset, and what the warning counts -----------------------------------
select is((pg_temp.preview_as('Kit', 'KitB') ->> 'can_reset')::boolean, false,
  'B-1 (a): a child under 18 can''t reset their own budget');
select is(pg_temp.preview_as('Pat', 'KitB') - 'fingerprint' - 'budget_id' - 'last_reset',
  jsonb_build_object('can_reset', true, 'own', false, 'owner_name', 'Kit', 'notifies_owner', true, 'can_undo', false,
                     'entries', 5, 'moves', 2, 'records', 3, 'balance', 126.00),
  'D-5: a parent sees the child''s counts: 5 live entries, 2 moves, 3 accounts and goals worth 126');
select is(pg_temp.error_as('Pat', pg_temp.reset_sql('KitB', 'stale')), 'P0001 budget_changed',
  'D-2: a reset whose warning no longer matches is refused');
select is(pg_temp.try_as('Kit', pg_temp.reset_sql('KitB', pg_temp.preview_as('Pat', 'KitB') ->> 'fingerprint')), '42501',
  'B-1 (a): a child under 18 can''t reset their own budget');
select is(pg_temp.try_as('Eve', pg_temp.reset_sql('KitB', pg_temp.preview_as('Pat', 'KitB') ->> 'fingerprint')), '42501',
  'someone from another household can''t reset it');
select is(pg_temp.try_as('Pat', pg_temp.reset_sql('LeeB', 'x')), '42501',
  'D-1: a parent can''t reset a member who is 18 or older');
select is(pg_temp.try_as('Pat', pg_temp.reset_sql('SamB', 'x')), '42501',
  'D-1: a parent can''t reset another adult''s budget');
select is(pg_temp.error_as('Pat', pg_temp.reset_sql('HomeB', 'x')), 'P0001 household_not_ready',
  'D-1, STEW-201 D-3: the household budget waits until every member''s budget is clear');

-- D-2: the reset --------------------------------------------------------------------------
create temporary table t_edits as select count(*) as n from steward.audit_events where kind = 'child_budget_edit';
select is(pg_temp.try_as('Pat', pg_temp.reset_sql('KitB', pg_temp.preview_as('Pat', 'KitB') ->> 'fingerprint')), 'ok:1',
  'D-2: a parent resets a child''s budget');
select is(pg_temp.live('KitB'), 0::bigint, 'D-2: every live entry of the budget is archived');
select is((select count(*) from steward.transactions where budget_id = pg_temp.id('KitB') and reset_id is not null), 5::bigint,
  'D-2: the five entries carry the reset');
select is((select reset_id from steward.transactions where id = pg_temp.id('eDel')), null,
  'D-2: an entry deleted before the reset is left as it was');
select is(pg_temp.budget_total('KitB'), 0::numeric, 'D-2: every account and goal of the budget is at 0');
select is((select count(*) from steward.balance_records where budget_id = pg_temp.id('KitB') and deleted_at is null), 3::bigint,
  'D-2: the accounts and goals stay');
select is(pg_temp.balance('PatCash'), 26::numeric,
  'condition 1: the other budget''s half of a pair stays, and its balance doesn''t move');
select is(pg_temp.notices('Kit', 'budget_reset'), 1::bigint, 'D-2: the child gets a notice');
select is((select actor_person_id from steward.audit_events where kind = 'budget_reset' and budget_id = pg_temp.id('KitB')),
  pg_temp.id('Pat'), 'D-2: one history event names who reset it');
select ok((select count(*) from steward.audit_events where kind = 'child_budget_edit') - (select n from t_edits) >= 5,
  'B-3 (a): the per-row history for a parent''s change is kept');
select is(pg_temp.error_as('Kit', format('update steward.transactions set deleted_at = null where id = %L', pg_temp.id('e1'))),
  'P0001 reset_entry', 'D-4: an entry a reset archived can''t be restored on its own');

-- D-3: undo -------------------------------------------------------------------------------
select pg_temp.claims_for('Pat');
insert into steward.transactions (household_id, budget_id, balance_record_id, direction, amount, description, occurred_on, source)
select household_id, budget_id, id, 'income', 2, 'Allowance', pg_temp.today(), 'allowance'
from steward.balance_records where id = pg_temp.id('KitSave');
select set_config('request.jwt.claims', '', true);
select is((pg_temp.preview_as('Pat', 'KitB') ->> 'can_undo')::boolean, true,
  'B-2 (a): an automatic entry after the reset doesn''t end undo');
select is(pg_temp.try_as('Kit', pg_temp.undo_sql('KitB')), '42501', 'D-3: a child under 18 can''t undo it');
select is(pg_temp.try_as('Pat', pg_temp.undo_sql('KitB')), 'ok:1', 'D-3: the parent undoes the reset');
select is(array[pg_temp.balance('KitCash'), pg_temp.balance('KitSave'), pg_temp.balance('KitGoal')], array[96, 22, 10]::numeric[],
  'D-3: entries and opening balances are back; the allowance added since stays');
select is((select deleted_at is not null and reset_id is null from steward.transactions where id = pg_temp.id('eDel')), true,
  'condition 3: an entry deleted before the reset stays deleted');
select is(pg_temp.balance('PatCash'), 26::numeric, 'condition 1: undo doesn''t touch the other budget');
select is(pg_temp.notices('Kit', 'budget_reset_undone'), 1::bigint, 'D-3: the child gets a notice of the undo');
select is(pg_temp.error_as('Pat', pg_temp.undo_sql('KitB')), 'P0001 nothing_to_undo', 'D-3: a reset is undone once');

-- When undo ends -----------------------------------------------------------------------------
select pg_temp.try_as('Pat', pg_temp.reset_sql('KitB', pg_temp.preview_as('Pat', 'KitB') ->> 'fingerprint')) = 'ok:1' as done;
select pg_temp.entry_as('e3', 'Kit', 'KitCash', 1);
select is(pg_temp.error_as('Pat', pg_temp.undo_sql('KitB')), 'P0001 undo_ended',
  'B-2 (a): undo ends once someone adds an entry to the budget');
select is(pg_temp.try_as('Lee', pg_temp.reset_sql('LeeB', pg_temp.preview_as('Lee', 'LeeB') ->> 'fingerprint')), 'ok:1',
  'D-1: an adult resets their own budget');
select is(pg_temp.notices('Lee', 'budget_reset'), 0::bigint, 'D-2: nobody gets a notice for their own reset');
select pg_temp.try_as('Lee', format('update steward.balance_records set opening_balance = 5 where id = %L', pg_temp.id('LeeCash'))) = 'ok:1' as done;
select is(pg_temp.error_as('Lee', pg_temp.undo_sql('LeeB')), 'P0001 undo_ended',
  'condition 2: undo ends once an opening balance changes after the reset');
select is(pg_temp.error_as('Sam', pg_temp.reset_sql('SamB', pg_temp.preview_as('Sam', 'SamB') ->> 'fingerprint')),
  'P0001 budget_empty', 'D-2: an empty budget has nothing to reset');

select * from finish();
rollback;
