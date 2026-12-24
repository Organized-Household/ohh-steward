-- S5.4 Household categories (DIP-S5.4 Tests). Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted
-- database), like the S2.5 access suite. The whole file stops here, which CI reports as a failure.
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'category tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(27);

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

-- Inserts one category as postgres (setup only) and records its id under p_key.
create function pg_temp.add_category(p_household text, p_name text, p_key text) returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  insert into steward.categories (household_id, name) values (pg_temp.id(p_household), p_name)
    returning id into v_id;
  insert into t_ids values (p_key, v_id);
  return v_id;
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

create function pg_temp.insert_sql(p_household text, variadic p_names text[]) returns text
language sql as $$
  select 'insert into steward.categories (household_id, name) values '
         || string_agg(format('(%L, %L)', pg_temp.id(p_household), n), ', ')
  from unnest(p_names) n
$$;

create function pg_temp.live_count(p_household text) returns bigint
language sql as $$
  select count(*) from steward.categories where household_id = pg_temp.id(p_household) and deleted_at is null
$$;

-- Setup -----------------------------------------------------------------------------
-- Household 1 (Tarawa Test Home): owner, a second parent, a child of 11 and an other adult.
-- Household 2 (Apia Test Home): its owner.
select pg_temp.make_household('Tarawa Test Home', 'Ana Tarawa');
select pg_temp.add_person('Tarawa Test Home', 'Ben Tarawa', 'parent');
select pg_temp.add_person('Tarawa Test Home', 'Cal Tarawa', 'child', date '2015-03-01');
select pg_temp.add_person('Tarawa Test Home', 'Dee Tarawa', 'other_adult');
select pg_temp.make_household('Apia Test Home', 'Eli Apia');

-- AC4 / D-1: the index -----------------------------------------------------------------
select is((select indrelid::regclass::text from pg_index
           where indexrelid = to_regclass('steward.categories_household_name_live_key')),
          'categories', 'categories have the live-name index');
select ok((select indisunique from pg_index where indexrelid = 'steward.categories_household_name_live_key'::regclass),
          'the live-name index is unique');
select is((select pg_get_expr(indpred, indrelid) from pg_index
           where indexrelid = 'steward.categories_household_name_live_key'::regclass),
          '(deleted_at IS NULL)', 'the index covers live categories only');

-- AC4: duplicates refused (setup level, so the index alone is tested) --------------------
select pg_temp.add_category('Tarawa Test Home', 'Fun', 'fun');
select is(pg_temp.state_of(pg_temp.insert_sql('Tarawa Test Home', 'Fun')), '23505',
          'the same name again is refused');
select is(pg_temp.state_of(pg_temp.insert_sql('Tarawa Test Home', 'FUN')), '23505',
          'the same name in other case is refused');
select is(pg_temp.state_of(pg_temp.insert_sql('Tarawa Test Home', '  fun  ')), '23505',
          'the same name with outer spaces is refused');
select is(pg_temp.state_of(pg_temp.insert_sql('Apia Test Home', 'Fun')), 'ok',
          'another household may use the same name');
select pg_temp.add_category('Tarawa Test Home', 'Books', 'books');
select is(pg_temp.state_of(format('update steward.categories set name = %L where id = %L', 'fun', pg_temp.id('books'))),
          '23505', 'renaming into a live name is refused');
select is(pg_temp.state_of(format('update steward.categories set name = %L where id = %L', 'FUN', pg_temp.id('fun'))),
          'ok', 'a category may be renamed to a new case of its own name');

-- Starter list (B-1 a): one insert, all or nothing --------------------------------------
select is(pg_temp.try_as('Ben Tarawa', pg_temp.insert_sql('Tarawa Test Home', 'Groceries', 'Bills', 'fun')), '23505',
          'a multi-row insert holding one live name is refused');
select is((select count(*) from steward.categories where household_id = pg_temp.id('Tarawa Test Home')
           and name in ('Groceries', 'Bills')), 0::bigint, 'and none of its rows were saved');
-- Two parents add the starter list at the same time: the second insert saves nothing.
select is(pg_temp.try_as('Eli Apia', pg_temp.insert_sql('Apia Test Home', 'Groceries', 'Eating out', 'Transport')), 'ok:3',
          'the first parent''s starter list is saved');
select is(pg_temp.try_as('Eli Apia', pg_temp.insert_sql('Apia Test Home', 'Groceries', 'Eating out', 'Transport')), '23505',
          'a second starter list right after it is refused');
select is(pg_temp.live_count('Apia Test Home'), 4::bigint, 'the second starter list saved nothing (Fun plus three)');

-- D-2: who can write -------------------------------------------------------------------
select is(pg_temp.try_as('Ana Tarawa', pg_temp.insert_sql('Tarawa Test Home', 'Garden')), 'ok:1',
          'the owner can add a category');
select is(pg_temp.try_as('Ben Tarawa', format('update steward.categories set name = %L where id = %L', 'Reading', pg_temp.id('books'))),
          'ok:1', 'the second parent can rename a category');
select is(pg_temp.try_as('Cal Tarawa', pg_temp.insert_sql('Tarawa Test Home', 'Games')), '42501',
          'a child cannot add a category');
select is(pg_temp.try_as('Dee Tarawa', pg_temp.insert_sql('Tarawa Test Home', 'Tools')), '42501',
          'an other adult cannot add a category');
select is(pg_temp.try_as('Cal Tarawa', format('update steward.categories set name = %L where id = %L', 'Mine', pg_temp.id('fun'))),
          'ok:0', 'a child''s rename changes nothing');
select is(pg_temp.try_as('Dee Tarawa', format('update steward.categories set deleted_at = now() where id = %L', pg_temp.id('fun'))),
          'ok:0', 'an other adult''s delete changes nothing');
select is((select name || '/' || (deleted_at is null) from steward.categories where id = pg_temp.id('fun')),
          'FUN/true', 'the category is unchanged after those tries');
select ok(not has_table_privilege('authenticated', 'steward.categories', 'DELETE'),
          'nobody signed in can hard-delete a category');

-- Soft delete keeps labels -------------------------------------------------------------
create temporary table t_tx as
  select b.id as budget_id, br.id as account_id
  from steward.budgets b
  cross join lateral (select gen_random_uuid() as id) br
  where b.household_id = pg_temp.id('Tarawa Test Home') and b.kind = 'household';
insert into steward.balance_records (id, household_id, budget_id, kind, name, currency)
  select t.account_id, pg_temp.id('Tarawa Test Home'), t.budget_id, 'account', 'Test account', b.currency
  from t_tx t join steward.budgets b on b.id = t.budget_id;
select pg_temp.claims_for('Ana Tarawa');
insert into steward.transactions (household_id, budget_id, balance_record_id, category_id, amount, description, occurred_on)
  select pg_temp.id('Tarawa Test Home'), budget_id, account_id, pg_temp.id('fun'), 12, 'Cinema', date '2026-12-12'
  from t_tx;
select set_config('request.jwt.claims', '', true);

select is(pg_temp.try_as('Ana Tarawa', format('update steward.categories set deleted_at = now() where id = %L', pg_temp.id('fun'))),
          'ok:1', 'a parent can delete a category (soft delete)');
select is((select category_id from steward.transactions where description = 'Cinema'), pg_temp.id('fun'),
          'past spending keeps its category after the delete');
select is(pg_temp.count_as('Cal Tarawa', format('select count(*) from steward.categories where id = %L and name = %L',
                                                pg_temp.id('fun'), 'FUN')),
          1::bigint, 'the deleted category''s name is still readable for labels');
select is(pg_temp.try_as('Ana Tarawa', pg_temp.insert_sql('Tarawa Test Home', 'Fun')), 'ok:1',
          'a deleted category''s name can be used again');

-- Another household -------------------------------------------------------------------
select is(pg_temp.count_as('Eli Apia', format('select count(*) from steward.categories where household_id = %L',
                                              pg_temp.id('Tarawa Test Home'))),
          0::bigint, 'another household reads none of these categories');

select * from finish();
rollback;
