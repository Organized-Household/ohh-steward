-- STEW-140 CSV import review list (DIP-STEW-140 Tests). Invented households only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'import review tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(56);

-- Helpers ---------------------------------------------------------------------------
create temporary table t_ids (name text primary key, id uuid);
grant select on t_ids to authenticated;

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
  set constraints all deferred;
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

-- Runs a statement as the named person under `authenticated`, then runs the commit-time checks:
-- 'ok:<rows>' or the SQLSTATE (the statement is undone on any error).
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
    set constraints all immediate;
    set constraints all deferred;
    v_result := 'ok:' || v_rows;
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

-- The same as the test owner (no role switch), for setup-level statements.
create function pg_temp.state_of(p_sql text) returns text
language plpgsql as $$
begin
  execute p_sql;
  set constraints all immediate;
  set constraints all deferred;
  return 'ok';
exception when others then
  return sqlstate;
end $$;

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

create function pg_temp.budget_of(p_person text) returns uuid
language sql as $$ select id from steward.budgets where owner_person_id = pg_temp.id(p_person) $$;

create function pg_temp.month(p_offset int default 0) returns date
language sql as $$
  select (date_trunc('month', (now() at time zone 'America/Toronto')) + make_interval(months => p_offset))::date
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

create function pg_temp.make_account(p_name text, p_budget uuid, p_kind steward.balance_record_kind default 'account',
                                     p_opening numeric default 500) returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  insert into steward.balance_records (household_id, budget_id, kind, name, currency, opening_balance, target_amount)
    select household_id, id, p_kind, p_name, currency, p_opening, case when p_kind = 'goal' then 100 end
    from steward.budgets where id = p_budget
    returning id into v_id;
  insert into t_ids values (p_name, v_id);
  return v_id;
end $$;

create function pg_temp.make_period(p_name text, p_budget uuid, p_offset int) returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  insert into steward.periods (household_id, budget_id, start_date, end_date)
    select household_id, id, pg_temp.month(p_offset), (pg_temp.month(p_offset) + interval '1 month' - interval '1 day')::date
    from steward.budgets where id = p_budget
    returning id into v_id;
  insert into t_ids values (p_name, v_id);
  return v_id;
end $$;

-- Adds a row to the review list as the named person: 'ok:1' or the SQLSTATE.
create function pg_temp.stage(p_person text, p_account text, p_description text, p_amount numeric,
                              p_day int default 2, p_direction text default 'expense', p_category text default null)
returns text
language sql as $$
  -- The account's household and budget are looked up as the test owner, so a caller who can't
  -- see the account still sends a real row and is refused by the rules, not by an empty select.
  select pg_temp.try_as(p_person, format(
    'insert into steward.import_rows (household_id, budget_id, balance_record_id, occurred_on, description, amount, direction, category_id)
     values (%L, %L, %L, %L, %L, %s, %L, %L)',
    a.household_id, a.budget_id, a.id, pg_temp.month(0) + p_day, p_description, p_amount, p_direction, pg_temp.id(p_category)))
  from steward.balance_records a where a.id = pg_temp.id(p_account)
$$;

-- The newest review row with this description.
create function pg_temp.row_id(p_description text) returns uuid
language sql as $$
  select id from steward.import_rows where description = p_description order by created_at desc, id desc limit 1
$$;

create function pg_temp.approve_sql(variadic p_descriptions text[]) returns text
language sql as $$
  select format('select steward.approve_import_rows(%L::uuid[])',
                (select array_agg(pg_temp.row_id(d)) from unnest(p_descriptions) d))
$$;

create function pg_temp.category_of_row(p_description text) returns text
language sql as $$
  select coalesce(c.name, '-') from steward.import_rows r left join steward.categories c on c.id = r.category_id
  where r.id = pg_temp.row_id(p_description)
$$;

create function pg_temp.memory() returns text
language sql as $$
  select coalesce(string_agg(m.direction || ':' || m.match_key || '=' || c.name, ',' order by m.direction, m.match_key), '')
  from steward.category_memory m join steward.categories c on c.id = m.category_id
$$;

-- Setup -------------------------------------------------------------------------------
select pg_temp.make_household('Rivera Test', 'Olive');
select pg_temp.add_person('Rivera Test', 'Pat', 'parent');
select pg_temp.add_person('Rivera Test', 'Kit', 'child', (now() - interval '10 years')::date);
select pg_temp.make_household('Other Test', 'Hugo');
select pg_temp.add_category('Rivera Test', 'Groceries');
select pg_temp.add_category('Rivera Test', 'Household');
select pg_temp.add_category('Rivera Test', 'Old');
select pg_temp.add_category('Other Test', 'Elsewhere');
update steward.categories set deleted_at = now() where id = pg_temp.id('Old');

select pg_temp.make_account('OliveCash', pg_temp.budget_of('Olive'));
select pg_temp.make_account('OliveClosed', pg_temp.budget_of('Olive'));
update steward.balance_records set archived_at = now() where id = pg_temp.id('OliveClosed');
select pg_temp.make_account('HugoCash', pg_temp.budget_of('Hugo'));

-- The tables and their access (D-2) -----------------------------------------------------
select has_table('steward', 'import_rows', 'the review list is a table');
select has_table('steward', 'category_memory', 'remembered categories are a table');
select has_view('steward', 'import_review', 'the review list has a view');
select ok((select 'security_invoker=true' = any (reloptions) from pg_class where oid = 'steward.import_review'::regclass),
          'the view runs with the caller''s rights');
select ok(not has_table_privilege('anon', 'steward.import_rows', 'SELECT')
          and not has_table_privilege('anon', 'steward.import_review', 'SELECT')
          and not has_table_privilege('anon', 'steward.category_memory', 'SELECT'), 'anon reads none of it');
select ok(not has_table_privilege('authenticated', 'steward.category_memory', 'INSERT')
          and not has_table_privilege('authenticated', 'steward.category_memory', 'UPDATE')
          and not has_table_privilege('authenticated', 'steward.category_memory', 'DELETE'),
          'nobody writes remembered categories from the phone');
select ok(not has_column_privilege('authenticated', 'steward.import_rows', 'created_by', 'INSERT')
          and not has_column_privilege('authenticated', 'steward.import_rows', 'description', 'UPDATE'),
          'the phone sets neither who added a row nor changes its text');
select ok(not has_function_privilege('anon', 'steward.approve_import_rows(uuid[])', 'EXECUTE')
          and not has_function_privilege('authenticated', 'private.remember_import_categories()', 'EXECUTE')
          and not has_function_privilege('authenticated', 'private.import_match_key(text)', 'EXECUTE'),
          'anon approves nothing, and nobody runs the private steps directly');

-- The match key (B-2 (a)) ------------------------------------------------------------------
select is(private.import_match_key('COSTCO WHOLESALE #1234'), 'costco wholesale', 'capitals, digits and # are ignored');
select is(private.import_match_key('  Costco   Wholesale #567 '), 'costco wholesale', 'extra spaces are ignored');

-- Adding rows (D-3) -----------------------------------------------------------------------------
select is(pg_temp.stage('Kit', 'OliveCash', 'Snacks', 5), '42501', 'a child cannot add rows to the list');
select is(pg_temp.stage('Hugo', 'OliveCash', 'Snacks', 5), '42501', 'a parent of another household cannot add rows here');
select is(pg_temp.stage('Olive', 'OliveClosed', 'Snacks', 5), '23503', 'a row cannot go to an archived account');
select is(pg_temp.stage('Olive', 'OliveCash', 'Snacks', 5, 2, 'expense', 'Old'), '23503', 'a row cannot have a deleted category');
select is(pg_temp.stage('Olive', 'OliveCash', 'Snacks', 5, 2, 'expense', 'Elsewhere'), '23503',
          'a row cannot have another household''s category');
select is(pg_temp.stage('Olive', 'OliveCash', 'COSTCO WHOLESALE #1234', 54.20), 'ok:1', 'a parent adds a row');
select is((select created_by from steward.import_rows where id = pg_temp.row_id('COSTCO WHOLESALE #1234')), pg_temp.id('Olive'),
          'the row records who added it');
select is(pg_temp.category_of_row('COSTCO WHOLESALE #1234'), '-', 'nothing is remembered yet');
select is(pg_temp.stage('Olive', 'OliveCash', 'Corner Store', 12), 'ok:1', 'a second row');
select is(pg_temp.stage('Olive', 'OliveCash', 'Costco Wholesale #99', 54.20), 'ok:1', 'a third row like the first');

select is(pg_temp.count_as('Pat', 'select count(*) from steward.import_rows'), 3::bigint, 'another parent sees the same list');
select is(pg_temp.count_as('Kit', 'select count(*) from steward.import_rows'), 0::bigint, 'a child sees none of it');
select is(pg_temp.count_as('Hugo', 'select count(*) from steward.import_review'), 0::bigint,
          'a parent of another household sees none of it');

-- Copies (B-3 (a)) -----------------------------------------------------------------------------
select is(pg_temp.count_as('Olive', 'select count(*) from steward.import_review where looks_like_copy'), 1::bigint,
          'of two rows alike, one looks like a copy of the other');
select is(pg_temp.count_as('Olive', format('select count(*) from steward.import_review where looks_like_copy and id = %L',
          pg_temp.row_id('Corner Store'))), 0::bigint, 'a row unlike any other does not');

-- Picking categories -----------------------------------------------------------------------------
select is(pg_temp.try_as('Kit', format('update steward.import_rows set category_id = %L where id = %L',
          pg_temp.id('Groceries'), pg_temp.row_id('COSTCO WHOLESALE #1234'))), 'ok:0', 'a child cannot pick a category');
select is(pg_temp.try_as('Pat', format('update steward.import_rows set category_id = %L where id = %L',
          pg_temp.id('Groceries'), pg_temp.row_id('COSTCO WHOLESALE #1234'))), 'ok:1', 'another parent picks a category');
select is(pg_temp.try_as('Pat', format('update steward.import_rows set category_id = %L where id = %L',
          pg_temp.id('Old'), pg_temp.row_id('Corner Store'))), '23503', 'a deleted category cannot be picked');

-- Who may approve and remember -------------------------------------------------------------------
select is(pg_temp.try_as('Kit', pg_temp.approve_sql('COSTCO WHOLESALE #1234')), '42501', 'a child cannot approve');
select is(pg_temp.try_as('Hugo', pg_temp.approve_sql('COSTCO WHOLESALE #1234')), '23503',
          'a parent of another household cannot approve this household''s rows');
select ok(pg_temp.try_as('Kit', 'select private.remember_import_categories()') in ('42501', '0A000'),
          'a child cannot run the remember step');
select is(pg_temp.try_as('Hugo', format(
          'select set_config(''app.approving_import'', ''on'', true); delete from steward.import_rows where id = %L',
          pg_temp.row_id('COSTCO WHOLESALE #1234'))), 'ok:0', 'a parent of another household cannot remove or remember these rows');
select is((select count(*) from steward.import_rows where description = 'COSTCO WHOLESALE #1234'), 1::bigint,
          'the row is still in the list');
select is(pg_temp.memory(), '', 'nothing has been remembered');

-- Approving (D-2) ---------------------------------------------------------------------------------
select is(pg_temp.try_as('Olive', format('select steward.approve_import_rows(array[%L, %L]::uuid[])',
          pg_temp.row_id('Corner Store'), gen_random_uuid())), '23503', 'a row that is gone stops the whole approval');
select is((select count(*) from steward.transactions where description = 'Corner Store'), 0::bigint, 'and nothing is added');

select is(pg_temp.try_as('Olive', pg_temp.approve_sql('COSTCO WHOLESALE #1234', 'Corner Store')), 'ok:1',
          'a parent approves two rows');
select is((select count(*) from steward.transactions t
           where t.description = 'COSTCO WHOLESALE #1234' and t.amount = 54.20 and t.category_id = pg_temp.id('Groceries')
             and t.created_by = pg_temp.id('Olive') and t.balance_record_id = pg_temp.id('OliveCash')),
          1::bigint, 'the row is now an entry with its category, added by the approver');
select is((select count(*) from steward.transactions where description = 'Corner Store' and category_id is null),
          1::bigint, 'a row with no category is added with none');
select is((select count(*) from steward.import_rows), 1::bigint, 'the approved rows leave the list');
select is(pg_temp.memory(), 'expense:costco wholesale=Groceries', 'the picked category is remembered, a row with none is not');
select is(pg_temp.count_as('Olive', format('select count(*) from steward.import_review where looks_like_copy and id = %L',
          pg_temp.row_id('Costco Wholesale #99'))), 1::bigint, 'the row left over now matches an entry');

-- Remembered next time (D-2) ---------------------------------------------------------------------
select is(pg_temp.stage('Olive', 'OliveCash', 'Costco Wholesale #77', 30, 5), 'ok:1', 'a new Costco row');
select is(pg_temp.category_of_row('Costco Wholesale #77'), 'Groceries', 'it comes with the remembered category');
select is(pg_temp.stage('Olive', 'OliveCash', 'Costco Wholesale', 10, 5, 'income'), 'ok:1', 'money in from Costco');
select is(pg_temp.category_of_row('Costco Wholesale'), '-', 'money in is remembered separately');
select is(pg_temp.try_as('Olive', format('update steward.import_rows set category_id = %L where id = %L',
          pg_temp.id('Household'), pg_temp.row_id('Costco Wholesale #77'))), 'ok:1', 'a parent picks another category');
select is(pg_temp.try_as('Olive', pg_temp.approve_sql('Costco Wholesale #77')), 'ok:1', 'and approves it');
select is(pg_temp.memory(), 'expense:costco wholesale=Household', 'the latest pick wins');

update steward.categories set deleted_at = now() where id = pg_temp.id('Household');
select is(pg_temp.stage('Olive', 'OliveCash', 'COSTCO WHOLESALE #5', 8, 6), 'ok:1', 'another Costco row');
select is(pg_temp.category_of_row('COSTCO WHOLESALE #5'), '-', 'a deleted category is never offered');

-- Removing -----------------------------------------------------------------------------------------
select is(pg_temp.try_as('Kit', format('delete from steward.import_rows where id = %L', pg_temp.row_id('COSTCO WHOLESALE #5'))),
          'ok:0', 'a child cannot remove a row');
select is(pg_temp.try_as('Pat', format('delete from steward.import_rows where id = %L', pg_temp.row_id('COSTCO WHOLESALE #5'))),
          'ok:1', 'a parent removes a row');

-- At most 500 rows (D-2) ----------------------------------------------------------------------------
select pg_temp.claims_for('Olive');
insert into steward.import_rows (household_id, budget_id, balance_record_id, occurred_on, description, amount)
  select household_id, budget_id, id, pg_temp.month(0) + 1, 'Filler ' || g, 1
  from steward.balance_records, generate_series(1, 500 - (select count(*) from steward.import_rows)::int) g
  where id = pg_temp.id('OliveCash');
select set_config('request.jwt.claims', '', true);
select is((select count(*) from steward.import_rows where household_id = pg_temp.id('Rivera Test')), 500::bigint, 'the list is full');
select is(pg_temp.stage('Olive', 'OliveCash', 'One more', 1), '23514', 'a 501st row is refused');
select is(pg_temp.stage('Hugo', 'HugoCash', 'Elsewhere row', 1), 'ok:1', 'another household has its own list');

select * from finish();
rollback;
