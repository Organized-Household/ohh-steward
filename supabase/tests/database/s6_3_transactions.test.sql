-- S6.3 Add and edit transactions: who may write, who is recorded, limits and plain text
-- (DIP-S6.3 D-7, D-8; TC-6.3-1 to TC-6.3-5). Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted
-- database), like the S2.5 access suite. The whole file stops here, which CI reports as a failure.
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'transaction tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(46);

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


-- The insert statement for one transaction, with every id written in (built before any role switch).
create function pg_temp.ins_sql(p_household uuid, p_budget uuid, p_account uuid, p_category uuid,
                                p_amount text, p_description text,
                                p_direction text default 'expense', p_extra text default '') returns text
language sql as $$
  select format(
    'insert into steward.transactions (household_id, budget_id, balance_record_id, category_id, direction, amount, description, occurred_on%s) values (%L, %L, %L, %L, %L, %s, %L, current_date%s)',
    case when p_extra = '' then '' else ', ' || split_part(p_extra, '=', 1) end,
    p_household, p_budget, p_account, p_category, p_direction, p_amount, p_description,
    case when p_extra = '' then '' else ', ' || split_part(p_extra, '=', 2) end)
$$;

create function pg_temp.account_of(p_budget uuid) returns uuid
language sql as $$ select id from steward.balance_records where budget_id = p_budget order by created_at limit 1 $$;

-- Setup ------------------------------------------------------------------------------
select pg_temp.make_household('Oaks', 'Pat');
select pg_temp.add_person('Oaks', 'Sam', 'parent');
select pg_temp.add_person('Oaks', 'Kit', 'child', (current_date - interval '10 years')::date);
select pg_temp.add_person('Oaks', 'Ada', 'other_adult');
select pg_temp.make_household('Elms', 'Eve');
insert into steward.categories (household_id, name) values (pg_temp.id('Oaks'), 'Food'), (pg_temp.id('Elms'), 'Toys');
insert into t_ids select name, id from steward.categories;
select pg_temp.make_account(pg_temp.budget_of('Pat'));
select pg_temp.make_account(pg_temp.budget_of('Kit'));
select pg_temp.make_account(pg_temp.budget_of('Ada'));
select pg_temp.make_account(pg_temp.budget_of('Eve'));
select pg_temp.make_account(pg_temp.household_budget('Oaks'));
insert into t_ids values
  ('PatB', pg_temp.budget_of('Pat')), ('KitB', pg_temp.budget_of('Kit')), ('AdaB', pg_temp.budget_of('Ada')),
  ('EveB', pg_temp.budget_of('Eve')), ('HomeB', pg_temp.household_budget('Oaks'));
insert into t_ids select n || 'A', pg_temp.account_of(pg_temp.id(n || 'B')) from unnest(array['Pat','Kit','Ada','Eve','Home']) n;

-- 1. Added by and changed by (AC1, TC-6.3-1) -------------------------------------------------
select is(pg_temp.try_as('Pat', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('PatB'), pg_temp.id('PatA'),
  pg_temp.id('Food'), '12.50', 'Groceries')), 'ok:1', 'AC1: an adult adds an expense to their own budget');
select is(pg_temp.try_as('Pat', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('PatB'), pg_temp.id('PatA'),
  null, '40', 'Refund', 'income')), 'ok:1', 'AC1: and money in, with no category');
select is((select count(*) from steward.transactions where budget_id = pg_temp.id('PatB')
           and created_by = pg_temp.id('Pat') and updated_by = pg_temp.id('Pat')), 2::bigint,
  'AC1: both are added by and changed by the person who saved them');
select is(pg_temp.try_as('Kit', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('KitB'), pg_temp.id('KitA'),
  pg_temp.id('Food'), '3', 'Candy')), 'ok:1', 'AC1: a child adds to their own budget');
insert into t_ids select 'KitT', id from steward.transactions where budget_id = pg_temp.id('KitB');
select is(pg_temp.try_as('Pat', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('PatB'), pg_temp.id('PatA'),
  null, '1', 'Forged', 'expense', 'created_by=' || quote_literal(pg_temp.id('Sam')))), '42501',
  'AC1: the phone can''t set who added an entry');
select is(pg_temp.try_as('Pat', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('PatB'), pg_temp.id('PatA'),
  null, '1', 'Forged', 'expense', 'updated_by=' || quote_literal(pg_temp.id('Sam')))), '42501',
  'AC1: or who changed it');
select is(pg_temp.try_as('Pat', format('update steward.transactions set updated_by = %L where budget_id = %L',
  pg_temp.id('Sam'), pg_temp.id('PatB'))), '42501', 'AC1: nor change either later');

-- 2. A parent edits a child's entry (AC2, TC-6.3-2) ---------------------------------------
select is(pg_temp.try_as('Pat', format('update steward.transactions set amount = 4, description = %L where id = %L',
  'Candy and gum', pg_temp.id('KitT'))), 'ok:1', 'AC2: a parent changes an entry in a child''s budget');
select is((select array[created_by, updated_by] from steward.transactions where id = pg_temp.id('KitT')),
  array[pg_temp.id('Kit'), pg_temp.id('Pat')], 'AC2: added by stays the child, changed by is the parent');
select is((select count(*) from steward.audit_events where kind = 'child_budget_edit' and table_name = 'transactions'
           and row_id = pg_temp.id('KitT') and actor_person_id = pg_temp.id('Pat')
           and budget_id = pg_temp.id('KitB') and (after ->> 'amount')::numeric = 4), 1::bigint,
  'AC2: one history row names the parent, the entry and the new amount');
select is(pg_temp.count_as('Kit', format('select count(*) from steward.transactions where id = %L and updated_by = %L',
  pg_temp.id('KitT'), pg_temp.id('Pat'))), 1::bigint, 'AC2: the child reads the entry as changed by the parent');
select is(pg_temp.try_as('Sam', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('KitB'), pg_temp.id('KitA'),
  null, '2', 'Bus')), 'ok:1', 'AC2: the other parent can add to the child''s budget too');
select is(pg_temp.try_as('Sam', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('HomeB'), pg_temp.id('HomeA'),
  null, '80', 'Hydro')), 'ok:1', 'a parent adds to the household budget');

-- 3. Refused by any route (AC3, TC-6.3-3) --------------------------------------------------
select is(pg_temp.try_as('Ada', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('PatB'), pg_temp.id('PatA'),
  null, '5', 'Lunch')), '42501', 'AC3: an other adult can''t add to a parent''s budget');
select is(pg_temp.try_as('Ada', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('KitB'), pg_temp.id('KitA'),
  null, '5', 'Lunch')), '42501', 'AC3: nor to a child''s budget');
select is(pg_temp.try_as('Kit', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('PatB'), pg_temp.id('PatA'),
  null, '5', 'Lunch')), '42501', 'AC3: a child can''t add to a parent''s budget');
select is(pg_temp.try_as('Kit', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('HomeB'), pg_temp.id('HomeA'),
  null, '5', 'Lunch')), '42501', 'AC3: nor to the household budget');
select is(pg_temp.try_as('Sam', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('PatB'), pg_temp.id('PatA'),
  null, '5', 'Lunch')), '42501', 'AC3: a parent can''t add to the other parent''s budget, even while seeing it');
select is(pg_temp.try_as('Sam', format('update steward.transactions set amount = 99 where budget_id = %L',
  pg_temp.id('PatB'))), 'ok:0', 'AC3: nor change its entries (nothing changes)');
select is(pg_temp.try_as('Kit', format('update steward.transactions set amount = 99 where budget_id = %L',
  pg_temp.id('PatB'))), 'ok:0', 'AC3: a child changes nothing in a parent''s budget');
select is(pg_temp.try_as('Eve', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('PatB'), pg_temp.id('PatA'),
  null, '5', 'Lunch')), 'P0001', 'AC3: someone from another household is refused (they have no person there)');
select is(pg_temp.try_as('Pat', format('update steward.transactions set budget_id = %L where id = %L',
  pg_temp.id('PatB'), pg_temp.id('KitT'))), '42501', 'AC3: an entry can''t be moved to another budget');
select is(pg_temp.try_as('Pat', format('update steward.transactions set household_id = %L where id = %L',
  pg_temp.id('Elms'), pg_temp.id('KitT'))), '42501', 'AC3: nor to another household');
select is(pg_temp.try_as('Pat', format('update steward.transactions set created_by = %L where id = %L',
  pg_temp.id('Pat'), pg_temp.id('KitT'))), '42501', 'AC3: nor have who added it changed');
select ok(not has_table_privilege('anon', 'steward.transactions', 'insert')
          and not has_table_privilege('anon', 'steward.transactions', 'update')
          and not has_any_column_privilege('anon', 'steward.transactions', 'insert')
          and not has_any_column_privilege('anon', 'steward.transactions', 'update'),
  'AC3: anon can''t add or change entries');

-- 4. Another household's account or category, or an account from another budget (review note)
select is(pg_temp.try_as('Pat', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('PatB'), pg_temp.id('EveA'),
  null, '5', 'Lunch')), '23503', 'an entry can''t name another household''s account');
select is(pg_temp.try_as('Pat', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('PatB'), pg_temp.id('PatA'),
  pg_temp.id('Toys'), '5', 'Lunch')), '23503', 'nor another household''s category');
select is(pg_temp.try_as('Pat', pg_temp.ins_sql(pg_temp.id('Elms'), pg_temp.id('PatB'), pg_temp.id('PatA'),
  null, '5', 'Lunch')), 'P0001', 'nor be filed under another household (the caller has no person there)');
select is(pg_temp.try_as('Kit', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('KitB'), pg_temp.id('PatA'),
  null, '5', 'Lunch')), '23503', 'nor an account from a budget the caller can''t edit');
select is(pg_temp.try_as('Kit', format('update steward.transactions set balance_record_id = %L where id = %L',
  pg_temp.id('PatA'), pg_temp.id('KitT'))), '23503', 'nor be changed to one');
select is(pg_temp.try_as('Kit', format('update steward.transactions set category_id = %L where id = %L',
  pg_temp.id('Toys'), pg_temp.id('KitT'))), '23503', 'nor to another household''s category');

-- 5. Amount and description limits (AC4, TC-6.3-4) ----------------------------------------
select is(pg_temp.try_as('Pat', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('PatB'), pg_temp.id('PatA'),
  null, '0', 'Zero')), '23514', 'AC4: an amount of zero is refused');
select is(pg_temp.try_as('Pat', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('PatB'), pg_temp.id('PatA'),
  null, '-1', 'Negative')), '23514', 'AC4: a negative amount is refused');
select is(pg_temp.try_as('Pat', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('PatB'), pg_temp.id('PatA'),
  null, '1000000.01', 'Too big')), '23514', 'AC4: above 1,000,000.00 is refused');
select is(pg_temp.try_as('Pat', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('PatB'), pg_temp.id('PatA'),
  null, '1000000.00', 'Limit')), 'ok:1', 'AC4: exactly 1,000,000.00 is accepted');
select is(pg_temp.try_as('Pat', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('PatB'), pg_temp.id('PatA'),
  null, quote_literal('twelve'), 'Words')), '22P02', 'AC4: an amount that isn''t a number is refused');
select is(pg_temp.try_as('Pat', format('update steward.transactions set amount = 0 where id = %L', pg_temp.id('KitT'))),
  '23514', 'AC4: an edit to zero is refused too');
select is(pg_temp.try_as('Pat', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('PatB'), pg_temp.id('PatA'),
  null, '5', '   ')), '23514', 'AC4: a blank description is refused');
select is(pg_temp.try_as('Pat', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('PatB'), pg_temp.id('PatA'),
  null, '5', repeat('x', 201))), '23514', 'AC4: a description over 200 characters is refused');

-- 6. Plain text (AC5, TC-6.3-5) ---------------------------------------------------------------
select is(pg_temp.try_as('Pat', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('PatB'), pg_temp.id('PatA'),
  null, '7', $t$<script>alert(1)</script>'); drop table steward.transactions;--$t$)), 'ok:1',
  'AC5: a description with HTML and SQL characters is saved');
select is(pg_temp.count_as('Pat', format('select count(*) from steward.transactions where description = %L',
  $t$<script>alert(1)</script>'); drop table steward.transactions;--$t$)), 1::bigint,
  'AC5: and reads back exactly as written');
select has_table('steward', 'transactions', 'AC5: and the table is still there');

-- 7. When the parent may no longer edit (AC3, TC-6.3-3) --------------------------------------
update steward.people set birth_month = date_trunc('month', current_date - interval '20 years')::date, first_signed_in_at = now()
  where id = pg_temp.id('Kit');
select is(pg_temp.try_as('Pat', format('update steward.transactions set amount = 9 where id = %L', pg_temp.id('KitT'))),
  'ok:0', 'AC3: at 18+ after first sign-in, a parent changes nothing in the child''s budget');
select is(pg_temp.try_as('Pat', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('KitB'), pg_temp.id('KitA'),
  null, '5', 'Lunch')), '42501', 'AC3: nor adds to it');
select is(pg_temp.try_as('Kit', format('update steward.transactions set amount = 9 where id = %L', pg_temp.id('KitT'))),
  'ok:1', 'the grown child still changes their own entry');
update steward.budgets set archived_at = now() where id = pg_temp.id('AdaB');
select is(pg_temp.try_as('Ada', pg_temp.ins_sql(pg_temp.id('Oaks'), pg_temp.id('AdaB'), pg_temp.id('AdaA'),
  null, '5', 'Lunch')), '42501', 'AC3: nobody adds to an archived budget');

select * from finish();
rollback;
