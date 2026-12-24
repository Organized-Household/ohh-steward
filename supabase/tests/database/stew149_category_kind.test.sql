-- STEW-149 Income lines (DIP-STEW-149 Tests). Invented households only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'income lines tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(34);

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

-- A plain entry as the named person.
create function pg_temp.spend(p_name text, p_person text, p_account text, p_category text, p_amount numeric,
                              p_offset int default 0) returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  perform pg_temp.claims_for(p_person);
  insert into steward.transactions (household_id, budget_id, balance_record_id, category_id, direction, amount,
                                   description, occurred_on)
    select r.household_id, r.budget_id, r.id, pg_temp.id(p_category), 'expense', p_amount, 'Test',
           pg_temp.month(p_offset) + 2
    from steward.balance_records r where r.id = pg_temp.id(p_account)
    returning id into v_id;
  perform set_config('request.jwt.claims', '', true);
  insert into t_ids values (p_name, v_id);
  return v_id;
end $$;

-- The parts as a json array: 'Groceries:45,Household:15'.
create function pg_temp.parts(p_spec text) returns text
language sql as $$
  select coalesce(jsonb_agg(jsonb_build_object('category_id', coalesce(pg_temp.id(split_part(x, ':', 1)), gen_random_uuid()),
                                               'amount', split_part(x, ':', 2)::numeric)
                            order by ord), '[]'::jsonb)::text
  from unnest(string_to_array(nullif(p_spec, ''), ',')) with ordinality as u(x, ord)
$$;

-- A save_split_entry call that changes an entry.
create function pg_temp.split_sql(p_entry text, p_account text, p_amount numeric, p_spec text,
                                  p_direction text default 'expense', p_category text default null,
                                  p_offset int default 0) returns text
language sql as $$
  select format(
    'select steward.save_split_entry(%L, %s, %L, %L, %L, %L::jsonb, p_entry_id => %L, p_category_id => %L)',
    pg_temp.id(p_account), p_amount, 'Costco run', pg_temp.month(p_offset) + 2, p_direction, pg_temp.parts(p_spec),
    pg_temp.id(p_entry), pg_temp.id(p_category))
$$;

-- Spent by category in one period, as the named person: 'Groceries:45.00,Household:15.00' (none = '-').
create function pg_temp.spending_as(p_person text, p_period text) returns text
language plpgsql as $$
declare
  v_result text;
begin
  perform pg_temp.claims_for(p_person);
  set local role authenticated;
  select coalesce(string_agg(coalesce(c.name, '-') || ':' || s.spent::numeric(12, 2), ',' order by coalesce(c.name, '-')), '')
    into v_result
  from steward.period_spending s
  left join steward.categories c on c.id = s.category_id
  where s.period_id = pg_temp.id(p_period);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

create function pg_temp.balance(p_account text) returns numeric
language sql as $$
  select current_balance from steward.balance_record_totals where balance_record_id = pg_temp.id(p_account)
$$;

create function pg_temp.part_count(p_entry text) returns bigint
language sql as $$ select count(*) from steward.transaction_splits where transaction_id = pg_temp.id(p_entry) $$;

-- Money in as the named person.
create function pg_temp.earn(p_name text, p_person text, p_account text, p_category text, p_amount numeric,
                             p_offset int default 0) returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  perform pg_temp.claims_for(p_person);
  insert into steward.transactions (household_id, budget_id, balance_record_id, category_id, direction, amount,
                                   description, occurred_on)
    select r.household_id, r.budget_id, r.id, pg_temp.id(p_category), 'income', p_amount, 'Test',
           pg_temp.month(p_offset) + 3
    from steward.balance_records r where r.id = pg_temp.id(p_account)
    returning id into v_id;
  perform set_config('request.jwt.claims', '', true);
  insert into t_ids values (p_name, v_id);
  return v_id;
end $$;

-- Received by category in one period, as the named person: 'Salary:3000.00' (none = '').
create function pg_temp.received_as(p_person text, p_period text) returns text
language plpgsql as $$
declare
  v_result text;
begin
  perform pg_temp.claims_for(p_person);
  set local role authenticated;
  select coalesce(string_agg(coalesce(c.name, '-') || ':' || r.received::numeric(12, 2), ',' order by coalesce(c.name, '-')), '')
    into v_result
  from steward.period_received r
  left join steward.categories c on c.id = r.category_id
  where r.period_id = pg_temp.id(p_period);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

create function pg_temp.kind_of(p_category text) returns text
language sql as $$ select kind::text from steward.categories where id = pg_temp.id(p_category) $$;

-- Setup -------------------------------------------------------------------------------
select pg_temp.make_household('Rivera Test', 'Olive');
select pg_temp.add_person('Rivera Test', 'Pat', 'parent');
select pg_temp.add_person('Rivera Test', 'Kit', 'child', (now() - interval '10 years')::date);
select pg_temp.make_household('Other Test', 'Hugo');
select pg_temp.add_category('Rivera Test', 'Groceries');
select pg_temp.add_category('Rivera Test', 'Household');
select pg_temp.add_category('Rivera Test', 'Salary');
select pg_temp.add_category('Other Test', 'Elsewhere');

select pg_temp.make_account('OliveCash', pg_temp.budget_of('Olive'));
select pg_temp.make_account('OliveGoal', pg_temp.budget_of('Olive'), 'goal', 0);
select pg_temp.make_period('OliveNow', pg_temp.budget_of('Olive'), 0);
select pg_temp.make_period('OliveBefore', pg_temp.budget_of('Olive'), -1);

-- The type (D-1, D-2) -----------------------------------------------------------------
select has_column('steward', 'categories', 'kind', 'categories have a type');
select is(pg_temp.kind_of('Salary'), 'expense', 'a category is Money out unless a parent says otherwise');
select is((select count(*) from steward.categories where kind <> 'expense'), 0::bigint, 'every existing category stays Money out');
select ok(has_column_privilege('authenticated', 'steward.categories', 'kind', 'SELECT'), 'signed-in callers read the type');
select ok(not has_column_privilege('anon', 'steward.categories', 'kind', 'UPDATE')
          and not has_column_privilege('anon', 'steward.categories', 'kind', 'INSERT'), 'anon sets no type');

-- Parents set it; children and other households can't (D-5) ---------------------------
select is(pg_temp.try_as('Kit', format('update steward.categories set kind = ''income'' where id = %L', pg_temp.id('Salary'))),
          'ok:0', 'a child cannot change a category''s type');
select is(pg_temp.kind_of('Salary'), 'expense', 'the type is as it was');
select is(pg_temp.try_as('Hugo', format('update steward.categories set kind = ''income'' where id = %L', pg_temp.id('Salary'))),
          'ok:0', 'a parent of another household cannot change it');
select is(pg_temp.try_as('Pat', format('update steward.categories set kind = ''income'' where id = %L', pg_temp.id('Salary'))),
          'ok:1', 'a parent sets a category to Money in');
select is(pg_temp.kind_of('Salary'), 'income', 'Salary is now Money in');
select is(pg_temp.try_as('Kit', format('insert into steward.categories (household_id, name, kind) values (%L, %L, ''income'')',
          pg_temp.id('Rivera Test'), 'Chores')), '42501', 'a child cannot add a Money in category');
select is(pg_temp.try_as('Olive', format('insert into steward.categories (household_id, name, kind) values (%L, %L, ''income'')',
          pg_temp.id('Rivera Test'), 'Gifts')), 'ok:1', 'a parent adds a Money in category');
select is((select kind::text from steward.categories where name = 'Gifts'), 'income', 'it is saved as Money in');
select is(pg_temp.try_as('Olive', format('insert into steward.categories (household_id, name) values (%L, %L)',
          pg_temp.id('Rivera Test'), 'Transport')), 'ok:1', 'a parent adds a category without a type');
select is((select kind::text from steward.categories where name = 'Transport'), 'expense', 'it is Money out');
select is(pg_temp.try_as('Olive', format('update steward.categories set kind = ''savings'' where id = %L', pg_temp.id('Salary'))),
          '22P02', 'only Money out and Money in are types');

-- Money received per period (D-2, D-3) --------------------------------------------------
select pg_temp.earn('Pay', 'Olive', 'OliveCash', 'Salary', 3000);
select pg_temp.earn('Bonus', 'Olive', 'OliveCash', 'Salary', 250);
select pg_temp.earn('Refund', 'Olive', 'OliveCash', 'Groceries', 12);
select pg_temp.earn('OldPay', 'Olive', 'OliveCash', 'Salary', 2900, -1);
select pg_temp.spend('Fee', 'Olive', 'OliveCash', 'Salary', 15);
select pg_temp.spend('Costco', 'Olive', 'OliveCash', 'Groceries', 60);

select has_view('steward', 'period_received', 'money received has a view');
select ok((select 'security_invoker=true' = any (reloptions) from pg_class where oid = 'steward.period_received'::regclass),
          'the view runs with the caller''s rights');
select ok(not has_table_privilege('anon', 'steward.period_received', 'SELECT'), 'anon cannot read money received');
select ok(has_table_privilege('authenticated', 'steward.period_received', 'SELECT'), 'signed-in callers can');
select ok(not has_table_privilege('authenticated', 'steward.period_received', 'INSERT')
          and not has_table_privilege('authenticated', 'steward.period_received', 'UPDATE'), 'nobody writes to it');

select is(pg_temp.received_as('Olive', 'OliveNow'), 'Groceries:12.00,Salary:3250.00',
          'money in counts per category, in this period only');
select is(pg_temp.received_as('Olive', 'OliveBefore'), 'Salary:2900.00', 'last period has its own');
select is(pg_temp.spending_as('Olive', 'OliveNow'), 'Groceries:60.00,Salary:15.00',
          'money out in a Money in category still counts as spending');

select is(pg_temp.try_as('Olive', pg_temp.split_sql('Costco', 'OliveCash', 60, 'Groceries:40,Salary:20')), 'ok:1',
          'a spending entry is split into a Money in category');
select is(pg_temp.received_as('Olive', 'OliveNow'), 'Groceries:12.00,Salary:3250.00',
          'a split spending part is never money received');
select is(pg_temp.spending_as('Olive', 'OliveNow'), 'Groceries:40.00,Salary:35.00', 'it counts as spending, per part');

select is(pg_temp.try_as('Olive', format('update steward.transactions set deleted_at = now() where id = %L', pg_temp.id('Bonus'))),
          'ok:1', 'a parent deletes a money-in entry');
select is(pg_temp.received_as('Olive', 'OliveNow'), 'Groceries:12.00,Salary:3000.00', 'a deleted entry leaves the total');

-- A goal move is written by move_goal_money(); here the test owner writes one half as Olive.
select pg_temp.claims_for('Olive');
select is(pg_temp.state_of(format(
  'insert into steward.transactions (household_id, budget_id, balance_record_id, category_id, direction, amount, description, occurred_on, transfer_id)
   select household_id, budget_id, id, null, ''income'', 40, ''Move'', %L, gen_random_uuid() from steward.balance_records where id = %L',
  pg_temp.month(0) + 4, pg_temp.id('OliveGoal'))), 'ok', 'a goal move is set up');
select set_config('request.jwt.claims', '', true);
select is(pg_temp.received_as('Olive', 'OliveNow'), 'Groceries:12.00,Salary:3000.00', 'a move between accounts is not money received');

select is(pg_temp.received_as('Hugo', 'OliveNow'), '', 'a parent of another household sees nothing');
select is(pg_temp.received_as('Kit', 'OliveNow'), '', 'a child sees nothing of a parent''s budget');

update steward.budgets set archived_at = now() where id = pg_temp.budget_of('Olive');
select is(pg_temp.received_as('Olive', 'OliveNow'), '', 'an archived budget has nothing received');

select * from finish();
rollback;
