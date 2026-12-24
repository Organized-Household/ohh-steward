-- STEW-160 Favourites (DIP-STEW-160 Tests). Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'favourites tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(43);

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
                                   p_birth date default null, p_signed_in boolean default false) returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email)
    values (v_user, 'authenticated', 'authenticated', v_user::text || '@example.invalid');
  insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type, birth_month,
                             first_signed_in_at)
    values (v_id, pg_temp.id(p_household), v_user, p_name, p_role, 'email', date_trunc('month', p_birth)::date,
            case when p_signed_in then now() end);
  insert into t_ids values (p_name, v_id);
  return v_id;
end $$;

create function pg_temp.claims_for(p_person text) returns void
language plpgsql as $$
declare
  v_user uuid;
begin
  select auth_user_id into v_user from steward.people where id = pg_temp.id(p_person);
  perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
end $$;

create function pg_temp.budget_of(p_person text) returns uuid
language sql as $$ select id from steward.budgets where owner_person_id = pg_temp.id(p_person) $$;

create function pg_temp.household_budget(p_household text) returns uuid
language sql as $$
  select id from steward.budgets where household_id = pg_temp.id(p_household) and kind = 'household'
$$;

create function pg_temp.add_category(p_household text, p_name text) returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  insert into steward.categories (household_id, name) values (pg_temp.id(p_household), p_name) returning id into v_id;
  insert into t_ids values (p_name, v_id);
  return v_id;
end $$;

create function pg_temp.make_account(p_name text, p_budget uuid) returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  insert into steward.balance_records (household_id, budget_id, kind, name, currency, opening_balance)
    select household_id, id, 'account', p_name, currency, 500 from steward.budgets where id = p_budget
    returning id into v_id;
  insert into t_ids values (p_name, v_id);
  return v_id;
end $$;

-- An entry made by the named person in the account's budget; the category by name or null.
create function pg_temp.spend(p_name text, p_person text, p_account text, p_description text,
                              p_category text, p_amount numeric) returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  perform pg_temp.claims_for(p_person);
  insert into steward.transactions (household_id, budget_id, balance_record_id, category_id, direction, amount,
                                   description, occurred_on)
    select r.household_id, r.budget_id, r.id, pg_temp.id(p_category), 'expense', p_amount, p_description,
           (now() at time zone 'America/Toronto')::date
    from steward.balance_records r where r.id = pg_temp.id(p_account)
    returning id into v_id;
  perform set_config('request.jwt.claims', '', true);
  insert into t_ids values (p_name, v_id);
  return v_id;
end $$;

-- save_favourite as the named caller under `authenticated`: 'created', 'updated' or
-- '<SQLSTATE> <message>'.
create function pg_temp.save_as(p_caller text, p_entry uuid) returns text
language plpgsql as $$
declare
  v_result jsonb;
  v_text text;
begin
  perform pg_temp.claims_for(p_caller);
  begin
    set local role authenticated;
    v_result := steward.save_favourite(p_entry);
    reset role;
    v_text := case when (v_result ->> 'created')::boolean then 'created' else 'updated' end;
  exception when others then
    reset role;
    v_text := sqlstate || ' ' || sqlerrm;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_text;
end $$;

-- One statement as the named caller under `authenticated`: 'ok:<rows>' or the SQLSTATE.
create function pg_temp.try_as(p_caller text, p_sql text) returns text
language plpgsql as $$
declare
  v_rows bigint;
  v_result text;
begin
  perform pg_temp.claims_for(p_caller);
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

-- How many favourites the named caller can see.
create function pg_temp.seen_by(p_caller text) returns bigint
language plpgsql as $$
declare
  v_count bigint;
begin
  perform pg_temp.claims_for(p_caller);
  set local role authenticated;
  select count(*) into v_count from steward.favourites;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v_count;
end $$;

-- A person's favourites as the test owner sees them.
create function pg_temp.owned(p_person text) returns bigint
language sql as $$ select count(*) from steward.favourites where person_id = pg_temp.id(p_person) $$;

-- Invented households: Oaks (owner Pat, second parent Blake, Kit 11, Lee 20 and signed in) and Elms
-- (owner Eve).
do $$
begin
  perform pg_temp.make_household('Oaks', 'Pat');
  perform pg_temp.add_person('Oaks', 'Blake', 'parent');
  perform pg_temp.add_person('Oaks', 'Kit', 'child', (current_date - interval '11 years')::date);
  perform pg_temp.add_person('Oaks', 'Lee', 'child', (current_date - interval '20 years')::date, true);
  perform pg_temp.make_household('Elms', 'Eve');
  perform pg_temp.add_category('Oaks', 'Transport');
  perform pg_temp.add_category('Oaks', 'Food');
  perform pg_temp.add_category('Oaks', 'Fun');
  perform pg_temp.make_account('KitCash', pg_temp.budget_of('Kit'));
  perform pg_temp.make_account('PatCard', pg_temp.budget_of('Pat'));
  perform pg_temp.make_account('BlakeCard', pg_temp.budget_of('Blake'));
  perform pg_temp.make_account('HomeCard', pg_temp.household_budget('Oaks'));
  perform pg_temp.make_account('LeeCard', pg_temp.budget_of('Lee'));
  perform pg_temp.make_account('LeeJar', pg_temp.budget_of('Lee'));
  perform pg_temp.spend('kit_bus', 'Kit', 'KitCash', 'Bus pass', 'Transport', 45);
  perform pg_temp.spend('kit_bus2', 'Kit', 'KitCash', 'Bus pass', 'Transport', 50);
  perform pg_temp.spend('kit_bus3', 'Kit', 'KitCash', '  bus PASS ', 'Transport', 52);
  perform pg_temp.spend('kit_bus_food', 'Kit', 'KitCash', 'Bus pass', 'Food', 5);
  perform pg_temp.spend('pat_coffee', 'Pat', 'PatCard', 'Coffee', 'Food', 4);
  perform pg_temp.spend('home_milk', 'Pat', 'HomeCard', 'Milk', 'Food', 6);
  perform pg_temp.spend('blake_lunch', 'Blake', 'BlakeCard', 'Lunch', 'Food', 12);
  perform pg_temp.spend('lee_gas', 'Lee', 'LeeCard', 'Gas', 'Transport', 40);
  perform pg_temp.spend('lee_snack', 'Lee', 'LeeJar', 'Snack', 'Food', 3);
  perform pg_temp.spend('pat_gone', 'Pat', 'PatCard', 'Old thing', 'Fun', 9);
  perform pg_temp.claims_for('Pat');
  update steward.transactions set deleted_at = now() where id = pg_temp.id('pat_gone');
  perform pg_temp.spend('pat_move', 'Pat', 'PatCard', 'To savings', null, 20);
  perform pg_temp.claims_for('Pat');
  update steward.transactions set transfer_id = gen_random_uuid() where id = pg_temp.id('pat_move');
  perform set_config('request.jwt.claims', '', true);
  -- A split entry: no category of its own, two parts adding up (checked at commit, never reached).
  perform pg_temp.spend('pat_split', 'Pat', 'PatCard', 'Groceries', null, 30);
  perform pg_temp.claims_for('Pat');
  insert into steward.transaction_splits (household_id, budget_id, transaction_id, category_id, amount, position)
    select t.household_id, t.budget_id, t.id, pg_temp.id('Food'), 20, 1 from steward.transactions t where t.id = pg_temp.id('pat_split')
    union all
    select t.household_id, t.budget_id, t.id, pg_temp.id('Fun'), 10, 2 from steward.transactions t where t.id = pg_temp.id('pat_split');
  perform set_config('request.jwt.claims', '', true);
end $$;

-- Shape, grants and access rules (D-1, D-3, D-4) --------------------------------------------
select has_table('steward', 'favourites', 'the favourites table exists');
select is_definer('steward', 'save_favourite', array['uuid'], 'save_favourite is security definer');
select ok((select proconfig from pg_proc where oid = 'steward.save_favourite(uuid)'::regprocedure)
          @> array['search_path=""'], 'save_favourite pins an empty search_path');
select ok(not has_function_privilege('anon', 'steward.save_favourite(uuid)', 'EXECUTE'), 'anon cannot run save_favourite');
select ok(not has_function_privilege('public', 'steward.save_favourite(uuid)', 'EXECUTE'), 'public cannot run save_favourite');
select ok(has_function_privilege('authenticated', 'steward.save_favourite(uuid)', 'EXECUTE'), 'authenticated can run save_favourite');
select ok((select relrowsecurity from pg_class where oid = 'steward.favourites'::regclass), 'row level security is on');
select ok(not has_table_privilege('authenticated', 'steward.favourites', 'INSERT')
          and not has_table_privilege('authenticated', 'steward.favourites', 'UPDATE'),
  'clients have no insert or update right on favourites');
select ok(not has_table_privilege('anon', 'steward.favourites', 'SELECT'), 'anon cannot read favourites');
select is(pg_temp.try_as('Kit', format(
  'insert into steward.favourites (household_id, person_id, budget_id, direction, amount, description) values (%L, %L, %L, ''expense'', 1, ''Sneaky'')',
  pg_temp.id('Oaks'), pg_temp.id('Kit'), pg_temp.budget_of('Kit'))), '42501', 'a direct insert is refused');

-- A child under 18 in their own budget; same name and category is one favourite ------------
select is(pg_temp.save_as('Kit', pg_temp.id('kit_bus')), 'created', 'a child makes their own entry a favourite');
select is(pg_temp.save_as('Kit', pg_temp.id('kit_bus2')), 'updated', 'the same name and category updates it');
select is((select amount || '|' || use_count from steward.favourites where person_id = pg_temp.id('Kit')),
  '50.00|2', 'one favourite, the newest amount, used twice');
select is(pg_temp.save_as('Kit', pg_temp.id('kit_bus3')), 'updated', 'case and outer spaces don''t make a new favourite');
select is(pg_temp.owned('Kit'), 1::bigint, 'still one favourite');
select is(pg_temp.save_as('Kit', pg_temp.id('kit_bus_food')), 'created', 'a different category is a second favourite');
select is((select person_id from steward.favourites where category_id = pg_temp.id('Food') and description = 'Bus pass'), pg_temp.id('Kit'),
  'the database sets whose favourite it is');

-- At most 8 per person ---------------------------------------------------------------------
do $$
begin
  for i in 1..6 loop
    perform pg_temp.spend('kit_more_' || i, 'Kit', 'KitCash', 'Thing ' || i, 'Fun', i);
    perform pg_temp.save_as('Kit', pg_temp.id('kit_more_' || i));
  end loop;
  perform pg_temp.spend('kit_ninth', 'Kit', 'KitCash', 'Ninth', 'Fun', 9);
end $$;
select is(pg_temp.owned('Kit'), 8::bigint, 'a child can keep 8 favourites');
select is(pg_temp.save_as('Kit', pg_temp.id('kit_ninth')), 'P0001 favourites_full', 'a ninth is refused');
select is(pg_temp.owned('Kit'), 8::bigint, 'still 8 after the refusal');
select is(pg_temp.save_as('Kit', pg_temp.id('kit_bus')), 'updated', 'at 8, an existing favourite can still be updated');

-- Parents: own and household budgets only ---------------------------------------------------
select is(pg_temp.save_as('Pat', pg_temp.id('pat_coffee')), 'created', 'a parent makes their own entry a favourite');
select is(pg_temp.save_as('Pat', pg_temp.id('home_milk')), 'created', 'a parent makes a household entry a favourite');
select is(pg_temp.save_as('Pat', pg_temp.id('kit_bus')), '42501 favourite_not_allowed',
  'a parent cannot save a favourite from a child''s entry');
select is(pg_temp.save_as('Kit', pg_temp.id('home_milk')), '42501 favourite_not_allowed',
  'a child cannot save a favourite from the household budget');
select is(pg_temp.save_as('Blake', pg_temp.id('pat_coffee')), '42501 favourite_not_allowed',
  'a parent cannot use the other parent''s entry');
select is(pg_temp.save_as('Eve', pg_temp.id('kit_bus')), '42501 favourite_not_allowed',
  'another household is refused');
select is(pg_temp.save_as('Pat', pg_temp.id('pat_gone')), '42501 favourite_not_allowed', 'a deleted entry is refused');
select is(pg_temp.save_as('Pat', pg_temp.id('pat_move')), '42501 favourite_not_allowed', 'a goal move is refused');
select is(pg_temp.save_as('Pat', gen_random_uuid()), '42501 favourite_not_allowed', 'an unknown entry is refused');
select is(pg_temp.save_as('Pat', pg_temp.id('pat_split')), 'P0001 favourite_split', 'a split entry is refused (B-2 (b))');

-- A grown child in their own budget ---------------------------------------------------------
select is(pg_temp.save_as('Lee', pg_temp.id('lee_gas')), 'created', 'a grown child makes their own entry a favourite');
select is(pg_temp.save_as('Pat', pg_temp.id('lee_gas')), '42501 favourite_not_allowed', 'a parent cannot use a grown child''s entry');

-- Reading and removing: each person only their own ------------------------------------------
select is(pg_temp.seen_by('Kit'), 8::bigint, 'a child sees only their own favourites');
select is(pg_temp.seen_by('Pat'), 2::bigint, 'a parent sees only their own, none of the child''s');
select is(pg_temp.seen_by('Blake'), 0::bigint, 'the other parent sees none');
select is(pg_temp.seen_by('Eve'), 0::bigint, 'another household sees none');
select is(pg_temp.try_as('Pat', format('delete from steward.favourites where person_id = %L', pg_temp.id('Kit'))),
  'ok:0', 'a parent cannot remove a child''s favourite');
select is(pg_temp.try_as('Kit', format('delete from steward.favourites where person_id = %L and category_id = %L and description = ''Bus pass''',
                                        pg_temp.id('Kit'), pg_temp.id('Food'))),
  'ok:1', 'a child removes their own favourite');
select is(pg_temp.owned('Kit'), 7::bigint, 'seven left');

-- A favourite is a snapshot -----------------------------------------------------------------
do $$
begin
  perform pg_temp.claims_for('Kit');
  update steward.transactions set deleted_at = now() where id = pg_temp.id('kit_bus');
  perform set_config('request.jwt.claims', '', true);
end $$;
select is((select count(*) from steward.favourites where person_id = pg_temp.id('Kit') and match_key like 'bus pass|%'),
  1::bigint, 'deleting the entry later leaves the favourite');
select is(pg_temp.save_as('Lee', pg_temp.id('lee_snack')), 'created', 'setup: a favourite on a second account');
do $$
begin
  perform pg_temp.claims_for('Lee');
  delete from steward.balance_records where id = pg_temp.id('LeeJar');
  perform set_config('request.jwt.claims', '', true);
end $$;
select is((select coalesce(balance_record_id::text, 'none') from steward.favourites where description = 'Snack'),
  'none', 'removing the account keeps the favourite without an account');

select * from finish();
rollback;
