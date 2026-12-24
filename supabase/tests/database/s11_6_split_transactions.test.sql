-- S11.6 Split transactions (DIP-S11.6). Invented households only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
-- The add-up rule is checked at commit; the helpers below make it run at the end of each
-- statement under test (set constraints all immediate), the way a request's commit would.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'split transactions tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(60);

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

-- Setup -------------------------------------------------------------------------------
select pg_temp.make_household('Rivera Test', 'Olive');
select pg_temp.add_person('Rivera Test', 'Pat', 'parent');
select pg_temp.add_person('Rivera Test', 'Kit', 'child', (now() - interval '10 years')::date);
select pg_temp.add_person('Rivera Test', 'Ari', 'child', (now() - interval '20 years')::date, true);
select pg_temp.make_household('Other Test', 'Hugo');
select pg_temp.add_category('Rivera Test', 'Groceries');
select pg_temp.add_category('Rivera Test', 'Household');
select pg_temp.add_category('Rivera Test', 'Fun');
select pg_temp.add_category('Rivera Test', 'Old');
update steward.categories set deleted_at = now() where id = pg_temp.id('Old');
select pg_temp.add_category('Other Test', 'Elsewhere');
update steward.households set parent_visibility = true where id = pg_temp.id('Rivera Test');

select pg_temp.make_account('OliveCash', pg_temp.budget_of('Olive'));
select pg_temp.make_account('OliveGoal', pg_temp.budget_of('Olive'), 'goal', 0);
select pg_temp.make_account('KitCash', pg_temp.budget_of('Kit'));
select pg_temp.make_account('AriCash', pg_temp.budget_of('Ari'));
select pg_temp.make_period('OliveNow', pg_temp.budget_of('Olive'), 0);
select pg_temp.make_period('OliveBefore', pg_temp.budget_of('Olive'), -1);
select pg_temp.make_period('KitNow', pg_temp.budget_of('Kit'), 0);

select pg_temp.spend('Costco', 'Olive', 'OliveCash', 'Groceries', 60);
select pg_temp.spend('Bus', 'Olive', 'OliveCash', 'Fun', 5);
select pg_temp.spend('KitSnack', 'Kit', 'KitCash', 'Fun', 8);
select pg_temp.spend('AriBook', 'Ari', 'AriCash', 'Fun', 20);

-- The table --------------------------------------------------------------------------
select has_table('steward', 'transaction_splits', 'split parts have a table');
select ok((select relrowsecurity from pg_class where oid = 'steward.transaction_splits'::regclass), 'row level security is on');
select ok(not has_table_privilege('authenticated', 'steward.transaction_splits', 'update'), 'nobody changes a part in place');
select ok(not has_table_privilege('anon', 'steward.transaction_splits', 'insert')
          and not has_table_privilege('anon', 'steward.transaction_splits', 'delete'), 'anon writes no parts');
select ok(not has_function_privilege('anon', 'steward.save_split_entry(uuid, numeric, text, date, steward.transaction_direction, jsonb, uuid, uuid, uuid)', 'execute'),
          'anon can''t save a split');
select is((select prosecdef from pg_proc where oid = 'steward.save_split_entry(uuid, numeric, text, date, steward.transaction_direction, jsonb, uuid, uuid, uuid)'::regprocedure),
          false, 'save_split_entry runs with the caller''s rights');

-- AC1 (TC-11.6-1): parts that add up save; parts that don't are refused ---------------------
select is(pg_temp.try_as('Olive', pg_temp.split_sql('Costco', 'OliveCash', 60, 'Groceries:45,Household:10')), '23514',
          'parts that come to less than the entry are refused');
select is(pg_temp.part_count('Costco'), 0::bigint, 'nothing was saved');
select is((select category_id from steward.transactions where id = pg_temp.id('Costco')), pg_temp.id('Groceries'),
          'the entry is as it was');
select is(pg_temp.try_as('Olive', pg_temp.split_sql('Costco', 'OliveCash', 60, 'Groceries:45,Household:20')), '23514',
          'parts that come to more than the entry are refused');
select is(pg_temp.try_as('Olive', pg_temp.split_sql('Costco', 'OliveCash', 60, 'Groceries:45,Household:15')), 'ok:1',
          'parts that add up to the entry save');
select is(pg_temp.part_count('Costco'), 2::bigint, 'the entry has two parts');
select is((select category_id from steward.transactions where id = pg_temp.id('Costco')), null::uuid,
          'a split entry has no category of its own (build note 2)');
select is((select string_agg(c.name || ':' || s.position, ',' order by s.position) from steward.transaction_splits s
           join steward.categories c on c.id = s.category_id where s.transaction_id = pg_temp.id('Costco')),
          'Groceries:1,Household:2', 'the parts keep the order they were given');

select is(pg_temp.try_as('Olive', format('update steward.transactions set amount = 70 where id = %L', pg_temp.id('Costco'))),
          '23514', 'changing only the entry''s amount is refused while the parts add up to the old one');
select is((select amount from steward.transactions where id = pg_temp.id('Costco')), 60.00, 'the amount is as it was');
select is(pg_temp.try_as('Olive', format('update steward.transactions set category_id = %L where id = %L', pg_temp.id('Fun'), pg_temp.id('Costco'))),
          '23514', 'giving a split entry its own category is refused');
select is(pg_temp.try_as('Olive', format('update steward.transactions set direction = ''income'' where id = %L', pg_temp.id('Costco'))),
          '23514', 'turning a split entry into money in is refused (build note 4)');
select is(pg_temp.try_as('Olive', format('delete from steward.transaction_splits where transaction_id = %L and position = 2', pg_temp.id('Costco'))),
          '23514', 'removing one part so the rest don''t add up is refused');
select is(pg_temp.try_as('Olive', pg_temp.split_sql('Costco', 'OliveCash', 60, 'Groceries:60')), '22023',
          'one part is not a split');
select is(pg_temp.try_as('Olive', pg_temp.split_sql('Costco', 'OliveCash', 11,
          'Groceries:1,Household:1,Fun:1,A:1,B:1,C:1,D:1,E:1,F:1,G:1,H:1')), '22023', 'eleven parts are refused');
select is(pg_temp.try_as('Olive', pg_temp.split_sql('Costco', 'OliveCash', 60, 'Groceries:30,Groceries:30')), '23505',
          'a category used twice is refused');
select is(pg_temp.try_as('Olive', pg_temp.split_sql('Costco', 'OliveCash', 60, 'Groceries:30,Old:30')), '23503',
          'a deleted category is refused (build note 1)');
select is(pg_temp.try_as('Olive', pg_temp.split_sql('Costco', 'OliveCash', 60, 'Groceries:30,Elsewhere:30')), '23503',
          'another household''s category is refused (build note 1)');
select is(pg_temp.try_as('Olive', pg_temp.split_sql('Costco', 'OliveCash', 60, 'Groceries:30.005,Household:29.995')), '22023',
          'parts are whole cents');
select is(pg_temp.try_as('Olive', pg_temp.split_sql('Costco', 'OliveCash', 60, 'Groceries:45,Household:15', 'income')), '22023',
          'money in can''t be split');
select is(pg_temp.try_as('Olive', format(
            'insert into steward.transaction_splits (household_id, budget_id, transaction_id, category_id, amount, position) '
            'select household_id, budget_id, id, %L, 5, 1 from steward.transactions where id = %L', pg_temp.id('Groceries'), pg_temp.id('Bus'))),
          '23514', 'a part added straight to the table has to add up too');
select is(pg_temp.part_count('Costco'), 2::bigint, 'after all the refusals the entry still has its two parts');

-- A goal move can't be split (B-2).
select is(pg_temp.try_as('Olive', format('select steward.move_goal_money(%L, %L, 20, ''in'')', pg_temp.id('OliveGoal'), pg_temp.id('OliveCash'))),
          'ok:1', 'setup: a goal move');
insert into t_ids select 'Move', id from steward.transactions where balance_record_id = pg_temp.id('OliveCash') and transfer_id is not null;
select is(pg_temp.try_as('Olive', pg_temp.split_sql('Move', 'OliveCash', 20, 'Groceries:10,Household:10')), '42501',
          'a goal move can''t be split');

-- AC2 (TC-11.6-2): each part counts in its category; the whole counts once in the account ------
select is(pg_temp.spending_as('Olive', 'OliveNow'), 'Fun:5.00,Groceries:45.00,Household:15.00',
          'each part counts in its own category and the entry never under another');
select is(pg_temp.balance('OliveCash'), 500 - 60 - 5 - 20.00, 'the account counts the whole entry once (and the goal move)');
select is(pg_temp.count_as('Olive', format(
            'select count(*) from steward.household_totals(%L) t where t.category_id = %L and t.spent = 45',
            pg_temp.month(), pg_temp.id('Groceries'))), 1::bigint, 'household totals count the part');

-- A changed date moves the parts with the entry (build note 5).
select is(pg_temp.try_as('Olive', pg_temp.split_sql('Costco', 'OliveCash', 60, 'Groceries:45,Household:15', 'expense', null, -1)), 'ok:1',
          'the split entry moves to last month');
select is(pg_temp.spending_as('Olive', 'OliveNow'), 'Fun:5.00', 'this month no longer counts its parts');
select is(pg_temp.spending_as('Olive', 'OliveBefore'), 'Groceries:45.00,Household:15.00', 'last month counts them');
select is(pg_temp.try_as('Olive', format('update steward.transactions set occurred_on = %L where id = %L', pg_temp.month() + 2, pg_temp.id('Costco'))),
          'ok:1', 'a date change on its own is fine');

-- A deleted split entry counts nowhere; deleting the row takes its parts.
select is(pg_temp.try_as('Olive', format('update steward.transactions set deleted_at = now() where id = %L', pg_temp.id('Costco'))), 'ok:1',
          'the split entry is deleted');
select is(pg_temp.spending_as('Olive', 'OliveNow'), 'Fun:5.00', 'a deleted split entry counts in no category');
select is(pg_temp.balance('OliveCash'), 500 - 5 - 20.00, 'nor in the account');
select is(pg_temp.try_as('Olive', format('update steward.transactions set deleted_at = null where id = %L', pg_temp.id('Costco'))), 'ok:1',
          'and restored');

-- Back to one category in one step (build note 3).
select is(pg_temp.try_as('Olive', pg_temp.split_sql('Costco', 'OliveCash', 60, '', 'expense', 'Fun')), 'ok:1',
          'an empty list turns the entry back into one category');
select is(pg_temp.part_count('Costco') || '/' || (select c.name from steward.transactions t join steward.categories c on c.id = t.category_id
                                                   where t.id = pg_temp.id('Costco')), '0/Fun', 'no parts, and the category is set');
select is(pg_temp.spending_as('Olive', 'OliveNow'), 'Fun:65.00', 'the whole entry counts in that category again');
select is(pg_temp.try_as('Olive', pg_temp.split_sql('Costco', 'OliveCash', 60, 'Groceries:45,Household:15')), 'ok:1',
          'split again');
select is(pg_temp.state_of(format('delete from steward.transactions where id = %L', pg_temp.id('Costco'))), 'ok',
          'removing the entry row itself');
select is(pg_temp.part_count('Costco'), 0::bigint, 'takes its parts with it');

-- A new split entry in one step.
select ok(pg_temp.try_as('Olive', format(
            'select steward.save_split_entry(%L, 30, ''Pharmacy'', %L, ''expense'', %L::jsonb, p_budget_id => %L)',
            pg_temp.id('OliveCash'), pg_temp.month() + 3, pg_temp.parts('Groceries:12.50,Household:17.50'), pg_temp.budget_of('Olive')))
          = 'ok:1', 'a new entry is added with its parts');
select is((select count(*) from steward.transaction_splits s join steward.transactions t on t.id = s.transaction_id
           where t.description = 'Pharmacy' and t.category_id is null), 2::bigint, 'the new entry has its two parts');

-- AC3 (TC-11.6-3): without edit rights it is refused --------------------------------------
insert into t_ids select 'Pharmacy', id from steward.transactions where description = 'Pharmacy';
select is(pg_temp.count_as('Pat', format('select count(*) from steward.transaction_splits where transaction_id = %L', pg_temp.id('Pharmacy'))),
          2::bigint, 'the other parent, with visibility on, reads the parts');
select is(pg_temp.try_as('Pat', pg_temp.split_sql('Pharmacy', 'OliveCash', 30, 'Groceries:10,Household:20')), '42501',
          'but can''t change them through the function');
select is(pg_temp.try_as('Pat', format('delete from steward.transaction_splits where transaction_id = %L', pg_temp.id('Pharmacy'))), 'ok:0',
          'nor delete them');
select is(pg_temp.try_as('Pat', format(
            'insert into steward.transaction_splits (household_id, budget_id, transaction_id, category_id, amount, position) '
            'values (%L, %L, %L, %L, 1, 3)', pg_temp.id('Rivera Test'), pg_temp.budget_of('Olive'), pg_temp.id('Pharmacy'), pg_temp.id('Fun'))),
          '42501', 'nor add one');
select is(pg_temp.try_as('Olive', pg_temp.split_sql('AriBook', 'AriCash', 20, 'Groceries:10,Fun:10')), '42501',
          'a parent can''t split in an adult child''s budget they can only view');
select is(pg_temp.count_as('Hugo', 'select count(*) from steward.transaction_splits'), 0::bigint, 'another household reads no parts');
select is(pg_temp.count_as('Kit', 'select count(*) from steward.transaction_splits'), 0::bigint, 'a child reads no parts of budgets they can''t see');

-- A child splits in their own budget (B-1); a parent's split there is in the history (D-6).
select is(pg_temp.try_as('Kit', pg_temp.split_sql('KitSnack', 'KitCash', 8, 'Fun:5,Groceries:3')), 'ok:1',
          'a child splits an entry in their own budget');
select is(pg_temp.try_as('Olive', pg_temp.split_sql('KitSnack', 'KitCash', 8, 'Fun:4,Groceries:4')), 'ok:1',
          'a parent changes the split in a child''s budget');
select is((select count(*) from steward.audit_events
           where kind = 'child_budget_edit' and table_name = 'transaction_splits' and actor_person_id = pg_temp.id('Olive')
             and budget_id = pg_temp.budget_of('Kit')), 4::bigint,
          'the history has the two parts removed and the two added, naming the parent');
select is((select string_agg(distinct k, ',' order by k) from steward.audit_events e, jsonb_object_keys(coalesce(e.after, e.before)) k
           where e.table_name = 'transaction_splits'), 'amount,category_id,position,transaction_id',
          'history keeps amounts and category ids only (build note 7)');

select * from finish();
rollback;
