-- S6.6 Household totals (DIP-S6.6). Invented households only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted database).
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'household totals tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(37);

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



create function pg_temp.add_category(p_household text, p_name text) returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  insert into steward.categories (household_id, name) values (pg_temp.id(p_household), p_name) returning id into v_id;
  insert into t_ids values (p_name, v_id);
  return v_id;
end $$;

-- What household_totals gives the named person for a month: 'spent/planned/rows', or the SQLSTATE.
create function pg_temp.totals_as(p_person text, p_offset int default 0) returns text
language plpgsql as $$
declare
  v_result text;
begin
  perform pg_temp.claims_for(p_person);
  begin
    set local role authenticated;
    select coalesce(sum(t.spent), 0)::numeric(12, 2) || '/' || coalesce(sum(t.planned), 0)::numeric(12, 2) || '/' || count(*)
      into v_result
    from steward.household_totals(pg_temp.month(p_offset)) t;
    reset role;
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

-- One category's spent total across budgets, as the named person (null category = none).
create function pg_temp.category_as(p_person text, p_category text) returns numeric
language plpgsql as $$
declare
  v_category uuid := case when p_category is null then null else pg_temp.id(p_category) end;
  v_spent numeric;
begin
  perform pg_temp.claims_for(p_person);
  set local role authenticated;
  select sum(t.spent) into v_spent
  from steward.household_totals(pg_temp.month()) t
  where t.category_id is not distinct from v_category;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v_spent;
end $$;

-- The budgets household_totals counts for the named person, by owner (or 'Household').
create function pg_temp.budgets_as(p_person text) returns text
language plpgsql as $$
declare
  v_result text;
begin
  perform pg_temp.claims_for(p_person);
  set local role authenticated;
  select string_agg(distinct coalesce(o.display_name, 'Household'), ',') into v_result
  from steward.household_totals(pg_temp.month()) t
  join steward.budgets b on b.id = t.budget_id
  left join steward.people o on o.id = b.owner_person_id;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return coalesce(v_result, '');
end $$;

-- The left-out list as the named person: 'name:reason,...' ('' for none), or the SQLSTATE.
create function pg_temp.left_out_as(p_person text) returns text
language plpgsql as $$
declare
  v_result text;
begin
  perform pg_temp.claims_for(p_person);
  begin
    set local role authenticated;
    select coalesce(string_agg(l.owner_display_name || ':' || l.reason, ',' order by l.owner_display_name), '')
      into v_result
    from steward.household_budgets_left_out() l;
    reset role;
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

-- Reviewer note 2: per budget, household_totals against the existing per-budget reads
-- (period_spending and budget_lines) for the same month, as the named person. Rows that differ.
create function pg_temp.mismatches_as(p_person text) returns bigint
language plpgsql as $$
declare
  v_count bigint;
begin
  perform pg_temp.claims_for(p_person);
  set local role authenticated;
  with fn as (
    select t.budget_id, sum(t.spent) as spent, sum(t.planned) as planned
    from steward.household_totals(pg_temp.month()) t group by t.budget_id
  ),
  views as (
    select p.budget_id,
           coalesce((select sum(s.spent) from steward.period_spending s where s.period_id = p.id), 0) as spent,
           coalesce((select sum(l.planned_amount) from steward.budget_lines l where l.period_id = p.id), 0) as planned
    from steward.periods p
    join steward.budgets b on b.id = p.budget_id and b.archived_at is null and b.deleted_at is null
    where p.start_date = pg_temp.month()
  )
  select count(*) into v_count
  from fn full join views v on v.budget_id = fn.budget_id
  where fn.budget_id is null or v.budget_id is null
     or fn.spent <> v.spent or fn.planned <> v.planned;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v_count;
end $$;

-- Setup (invented households only) --------------------------------------------------------
-- Pines: Pat (owner), Sam (parent), Kit (child, 10), Ada (other adult). Elms: Eve (owner).
select pg_temp.make_household('Pines', 'Pat');
select pg_temp.add_person('Pines', 'Sam', 'parent');
select pg_temp.add_person('Pines', 'Kit', 'child', (current_date - interval '10 years')::date);
select pg_temp.add_person('Pines', 'Ada', 'other_adult');
select pg_temp.make_household('Elms', 'Eve');
select pg_temp.add_category('Pines', 'Groceries');
select pg_temp.add_category('Pines', 'Fun');
select pg_temp.add_category('Pines', 'Home');
select pg_temp.add_category('Elms', 'Elm food');

select pg_temp.make_account(b) from (values (pg_temp.budget_of('Pat')), (pg_temp.budget_of('Sam')),
  (pg_temp.budget_of('Kit')), (pg_temp.budget_of('Ada')), (pg_temp.household_budget('Pines')),
  (pg_temp.budget_of('Eve'))) v(b);

select pg_temp.make_period(pg_temp.budget_of('Pat'), 0, '{"Groceries": 300, "Fun": 50}');
select pg_temp.make_period(pg_temp.budget_of('Pat'), -1, '{"Groceries": 100}');
select pg_temp.make_period(pg_temp.budget_of('Sam'), 0, '{"Groceries": 200}');
select pg_temp.make_period(pg_temp.household_budget('Pines'), 0, '{"Home": 900}');
select pg_temp.make_period(pg_temp.budget_of('Kit'), 0, '{"Fun": 20}');
select pg_temp.make_period(pg_temp.budget_of('Ada'), 0, '{"Fun": 100}');
select pg_temp.make_period(pg_temp.budget_of('Eve'), 0, '{"Elm food": 500}');

select pg_temp.spend('Pat', pg_temp.budget_of('Pat'), 'Groceries', 120, 0);
select pg_temp.spend('Pat', pg_temp.budget_of('Pat'), 'Fun', 10, 0);
select pg_temp.spend('Pat', pg_temp.budget_of('Pat'), null, 5, 0);
select pg_temp.spend('Pat', pg_temp.budget_of('Pat'), 'Groceries', 1000, 0, 6, 'income');
select pg_temp.spend('Pat', pg_temp.budget_of('Pat'), 'Groceries', 40, -1);
insert into t_ids select 'gone', pg_temp.spend('Pat', pg_temp.budget_of('Pat'), 'Groceries', 77, 0);
select pg_temp.claims_for('Pat');
update steward.transactions set deleted_at = now() where id = pg_temp.id('gone');
select set_config('request.jwt.claims', '', true);
select pg_temp.spend('Sam', pg_temp.budget_of('Sam'), 'Groceries', 80, 0);
select pg_temp.spend('Sam', pg_temp.budget_of('Sam'), 'Home', 30, 0);
select pg_temp.spend('Pat', pg_temp.household_budget('Pines'), 'Home', 400, 0);
select pg_temp.spend('Kit', pg_temp.budget_of('Kit'), 'Fun', 7, 0);
select pg_temp.spend('Ada', pg_temp.budget_of('Ada'), 'Fun', 60, 0);
select pg_temp.spend('Eve', pg_temp.budget_of('Eve'), 'Elm food', 999, 0);

-- AC1 (TC-6.6-1): sharing between parents on (the default) --------------------------------
select is(pg_temp.totals_as('Pat'), '652.00/1470.00/7',
  'the owner''s totals add up their own, Sam''s, the household''s and Kit''s budgets (income, deleted and Ada''s left out)');
select is(pg_temp.budgets_as('Pat'), 'Household,Kit,Pat,Sam', 'the budgets counted are exactly the ones the owner can view');
select is(pg_temp.category_as('Pat', 'Groceries'), 200.00, 'Groceries adds Pat''s 120 and Sam''s 80');
select is(pg_temp.category_as('Pat', 'Home'), 430.00, 'Home adds the household''s 400 and Sam''s spend-only 30');
select is(pg_temp.category_as('Pat', 'Fun'), 17.00, 'Fun adds Pat''s 10 and Kit''s 7, not Ada''s 60');
select is(pg_temp.category_as('Pat', null), 5.00, 'spending with no category is its own row');
select is(pg_temp.totals_as('Pat', -1), '40.00/100.00/1', 'last month gives last month''s figures only');
select is(pg_temp.totals_as('Pat', 1), '0.00/0.00/0', 'a month with no periods gives nothing');
select is(pg_temp.totals_as('Sam'), '652.00/1470.00/7', 'the second parent sees the same totals while sharing is on');
select is(pg_temp.mismatches_as('Pat'), 0::bigint, 'per budget, the totals equal the existing per-budget reads for the month (owner)');
select is(pg_temp.mismatches_as('Sam'), 0::bigint, 'and for the second parent');
select is(pg_temp.totals_as('Eve'), '999.00/500.00/1', 'another household''s parent sees only their own household');

-- AC2 (TC-6.6-2): the left-out list ------------------------------------------------------------
select is(pg_temp.left_out_as('Pat'), 'Ada:other_adult', 'with sharing on, only the other adult''s budget is left out (B-1 a)');
select is(pg_temp.left_out_as('Eve'), '', 'another household''s parent hears nothing about this household');
select is(pg_get_function_result('steward.household_budgets_left_out()'::regprocedure),
  'TABLE(owner_display_name text, reason text)', 'the left-out list has exactly two columns: a name and a reason, no amount');
select is((select prosecdef from pg_proc where oid = 'steward.household_budgets_left_out()'::regprocedure), true,
  'the left-out list is security definer (it must see budgets the caller can''t)');
select is((select prosecdef from pg_proc where oid = 'steward.household_totals(date)'::regprocedure), false,
  'household_totals runs with the caller''s rights');

-- Reviewer note 3: the S5.3 switch changes both at once -------------------------------------
select is(pg_temp.try_as('Pat', format('update steward.households set parent_visibility = false where id = %L', pg_temp.id('Pines'))),
  'ok:1', 'the owner turns sharing between parents off (S5.3''s update)');
select is(pg_temp.totals_as('Pat'), '542.00/1270.00/5', 'Sam''s budget leaves the owner''s totals at once');
select is(pg_temp.budgets_as('Pat'), 'Household,Kit,Pat', 'and is no longer counted');
select is(pg_temp.left_out_as('Pat'), 'Ada:other_adult,Sam:privacy_between_parents', 'the note now names Sam, with the reason');
select is(pg_temp.totals_as('Sam'), '517.00/1120.00/4', 'the second parent''s totals lose Pat''s budget');
select is(pg_temp.left_out_as('Sam'), 'Ada:other_adult,Pat:privacy_between_parents', 'and their note names Pat');
select is(pg_temp.mismatches_as('Pat'), 0::bigint, 'the totals still equal the per-budget reads with sharing off');
select is(pg_temp.try_as('Pat', format('update steward.households set parent_visibility = true where id = %L', pg_temp.id('Pines'))),
  'ok:1', 'the owner turns sharing back on');
select is(pg_temp.totals_as('Pat'), '652.00/1470.00/7', 'Sam''s budget is counted again at once');
select is(pg_temp.left_out_as('Pat'), 'Ada:other_adult', 'and Sam leaves the note');

-- AC3 (TC-6.6-3): everyone else is refused -------------------------------------------------------
select is(pg_temp.totals_as('Kit'), '42501', 'a child is refused household totals');
select is(pg_temp.totals_as('Ada'), '42501', 'an other adult is refused household totals');
select is(pg_temp.left_out_as('Kit'), '', 'a child gets no rows from the left-out list');
select is(pg_temp.left_out_as('Ada'), '', 'an other adult gets no rows from the left-out list');
select is(pg_temp.try_as('Pat', format('select * from steward.household_totals(%L)', pg_temp.month() + 1)), '22023',
  'a day that isn''t the first of a month is refused');
select is(pg_temp.state_of('set local role anon; select * from steward.household_totals(current_date); reset role'), '42501',
  'a caller who isn''t signed in can''t run it at all');
reset role;

-- Archived budgets and removed people ------------------------------------------------------------
update steward.budgets set archived_at = now() where id = pg_temp.budget_of('Kit');
select is(pg_temp.totals_as('Pat'), '645.00/1450.00/6', 'an archived budget is left out of the totals');
update steward.people set status = 'removed' where id = pg_temp.id('Ada');
select is(pg_temp.left_out_as('Pat'), '', 'a removed person''s budget is not in the note');
update steward.people set status = 'removed' where id = pg_temp.id('Sam');
select is(pg_temp.totals_as('Sam'), '42501', 'a removed parent is refused');
select is(pg_temp.left_out_as('Sam'), '', 'and gets no rows from the left-out list');

select * from finish();
rollback;
