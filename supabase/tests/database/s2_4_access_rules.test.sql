-- S2.4 Row level security for the visibility rules (DIP-S2.4 §6).
-- TC-2.4-1 to TC-2.4-5 and the negative security criterion. Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
-- Rows are set up as the test owner (row level security does not apply); each check then
-- runs as a test person under the `authenticated` role, or as `anon`.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

select plan(123);

-- Helpers ---------------------------------------------------------------------------
create temporary table t_ids (name text primary key, id uuid);

create function pg_temp.id(p_name text) returns uuid
language sql as $$ select id from t_ids where name = p_name $$;

create function pg_temp.today(p_household uuid) returns date
language sql as $$ select (now() at time zone time_zone)::date from steward.households where id = p_household $$;

create function pg_temp.make_household(p_name text, p_owner_name text, p_time_zone text) returns uuid
language plpgsql as $$
declare
  v_household uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
begin
  set constraints all deferred;
  insert into steward.households (id, name, owner_person_id, time_zone)
    values (v_household, p_name, v_owner, p_time_zone);
  insert into steward.people (id, household_id, display_name, role, sign_in_type)
    values (v_owner, v_household, p_owner_name, 'parent', 'email');
  set constraints all immediate;
  return v_household;
end $$;

create function pg_temp.add_person(p_household uuid, p_name text, p_role steward.person_role,
                                   p_birth date default null,
                                   p_status steward.person_status default 'active') returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into steward.people (id, household_id, display_name, role, sign_in_type, status, birth_month)
    values (v_id, p_household, p_name, p_role, 'none', p_status, date_trunc('month', p_birth)::date);
  return v_id;
end $$;

create function pg_temp.budget(p_person uuid) returns uuid
language sql as $$ select id from steward.budgets where owner_person_id = p_person and kind = 'personal' $$;

create function pg_temp.household_budget(p_household uuid) returns uuid
language sql as $$ select id from steward.budgets where household_id = p_household and kind = 'household' $$;

-- Gives the person an auth user (never signed in) and makes them the caller.
create function pg_temp.sign_in_as(p_person uuid) returns void
language plpgsql as $$
declare
  v_user uuid;
begin
  select auth_user_id into v_user from steward.people where id = p_person;
  if v_user is null then
    v_user := gen_random_uuid();
    insert into auth.users (id, aud, role, email)
      values (v_user, 'authenticated', 'authenticated', v_user::text || '@example.invalid');
    update steward.people set auth_user_id = v_user where id = p_person;
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
end $$;

create function pg_temp.sign_out() returns void
language sql as $$ select set_config('request.jwt.claims', '', true) $$;

-- Runs a count query as the named person (null: nobody signed in) under p_role.
create function pg_temp.count_as(p_person text, p_sql text, p_role text default 'authenticated') returns bigint
language plpgsql as $$
declare
  v_count bigint;
begin
  if p_person is null then
    perform pg_temp.sign_out();
  else
    perform pg_temp.sign_in_as(pg_temp.id(p_person));
  end if;
  if p_role = 'anon' then
    set local role anon;
  else
    set local role authenticated;
  end if;
  execute p_sql into v_count;
  reset role;
  perform pg_temp.sign_out();
  return v_count;
end $$;

-- Runs a statement as the named person; returns 'ok' or the SQLSTATE it raised.
create function pg_temp.try_as(p_person text, p_sql text) returns text
language plpgsql as $$
begin
  perform pg_temp.sign_in_as(pg_temp.id(p_person));
  begin
    set local role authenticated;
    execute p_sql;
    reset role;
  exception when others then
    perform pg_temp.sign_out();
    return sqlstate;
  end;
  perform pg_temp.sign_out();
  return 'ok';
end $$;

-- Rows the person sees in a table: 'own/foreign' by household.
create function pg_temp.split_as(p_person text, p_table text, p_household text) returns text
language plpgsql as $$
declare
  v_column text := case when p_table = 'households' then 'id' else 'household_id' end;
begin
  return pg_temp.count_as(p_person, format('select count(*) from steward.%I where %I = %L', p_table, v_column, pg_temp.id(p_household)))
         || '/'
         || pg_temp.count_as(p_person, format('select count(*) from steward.%I where %I <> %L', p_table, v_column, pg_temp.id(p_household)));
end $$;

-- Every row of every app table and the totals view, for "sees nothing" checks.
create function pg_temp.all_rows_sql() returns text
language sql as $$
  select 'select (select count(*) from steward.households) + (select count(*) from steward.people)'
      || ' + (select count(*) from steward.budgets) + (select count(*) from steward.categories)'
      || ' + (select count(*) from steward.periods) + (select count(*) from steward.budget_lines)'
      || ' + (select count(*) from steward.balance_records) + (select count(*) from steward.transactions)'
      || ' + (select count(*) from steward.allowance_schedules) + (select count(*) from steward.allowance_entries)'
      || ' + (select count(*) from steward.daily_limits) + (select count(*) from steward.purchase_requests)'
      || ' + (select count(*) from steward.notices) + (select count(*) from steward.balance_record_totals)'
$$;

create function pg_temp.add_account(p_budget uuid, p_name text, p_main boolean default false) returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into steward.balance_records (id, household_id, budget_id, kind, name, currency, opening_balance, is_main_spending)
    select v_id, b.household_id, b.id, 'account', p_name, b.currency, 10, p_main
    from steward.budgets b where b.id = p_budget;
  return v_id;
end $$;

-- A transaction written by the given person (as the test owner, past row level security).
create function pg_temp.add_tx(p_by text, p_account text) returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  perform pg_temp.sign_in_as(pg_temp.id(p_by));
  insert into steward.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on)
    select br.household_id, br.budget_id, br.id, 1, 'Seed row', date '2026-12-01'
    from steward.balance_records br where br.id = pg_temp.id(p_account)
    returning id into v_id;
  perform pg_temp.sign_out();
  return v_id;
end $$;

-- SQL text for an insert of one transaction into an account, by whoever runs it.
create function pg_temp.tx_sql(p_account text, p_amount numeric default 2) returns text
language sql as $$
  select format('insert into steward.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on) values (%L, %L, %L, %s, %L, date %L)',
                br.household_id, br.budget_id, br.id, p_amount, 'Test entry', '2026-12-02')
  from steward.balance_records br where br.id = pg_temp.id(p_account)
$$;

set constraints all immediate;

-- Setup -------------------------------------------------------------------------------
-- Household 1 (Kiritimati): owner and a second parent, a child of 17, a child exactly 18
-- who has never signed in, an other adult, and a removed child of 15.
-- Household 2 (Pago Pago): its owner and a child.
insert into t_ids values
  ('h1', pg_temp.make_household('Okafor Test Home', 'Ngozi Okafor', 'Pacific/Kiritimati')),
  ('h2', pg_temp.make_household('Berg Test Home', 'Ingrid Berg', 'Pacific/Pago_Pago'));
insert into t_ids select 'owner', owner_person_id from steward.households where id = pg_temp.id('h1');
insert into t_ids select 'owner2', owner_person_id from steward.households where id = pg_temp.id('h2');
insert into t_ids values
  ('p2', pg_temp.add_person(pg_temp.id('h1'), 'Emeka Okafor', 'parent')),
  ('kid', pg_temp.add_person(pg_temp.id('h1'), 'Ada Okafor', 'child',
                             (pg_temp.today(pg_temp.id('h1')) - interval '17 years')::date)),
  ('grad', pg_temp.add_person(pg_temp.id('h1'), 'Obi Okafor', 'child',
                              (pg_temp.today(pg_temp.id('h1')) - interval '18 years 1 month')::date)),
  ('aunt', pg_temp.add_person(pg_temp.id('h1'), 'Chioma Okafor', 'other_adult')),
  ('gone', pg_temp.add_person(pg_temp.id('h1'), 'Uche Okafor', 'child',
                              (pg_temp.today(pg_temp.id('h1')) - interval '15 years')::date, 'removed')),
  ('kid2', pg_temp.add_person(pg_temp.id('h2'), 'Liv Berg', 'child',
                              (pg_temp.today(pg_temp.id('h2')) - interval '12 years')::date)),
  ('pin_grad', gen_random_uuid());
-- A child of 18 with a username and PIN who has never signed in.
insert into steward.people (id, household_id, display_name, role, sign_in_type, username, birth_month)
  values (pg_temp.id('pin_grad'), pg_temp.id('h2'), 'Nils Berg', 'child', 'username_pin', 'nils_b',
          date_trunc('month', pg_temp.today(pg_temp.id('h2')) - interval '19 years')::date);

insert into t_ids values
  ('owner_acct', pg_temp.add_account(pg_temp.budget(pg_temp.id('owner')), 'Owner chequing')),
  ('p2_acct', pg_temp.add_account(pg_temp.budget(pg_temp.id('p2')), 'Second parent chequing')),
  ('kid_acct', pg_temp.add_account(pg_temp.budget(pg_temp.id('kid')), 'Kid wallet', true)),
  ('grad_acct', pg_temp.add_account(pg_temp.budget(pg_temp.id('grad')), 'Grad wallet')),
  ('aunt_acct', pg_temp.add_account(pg_temp.budget(pg_temp.id('aunt')), 'Aunt chequing')),
  ('hh_acct', pg_temp.add_account(pg_temp.household_budget(pg_temp.id('h1')), 'Shared chequing')),
  ('owner2_acct', pg_temp.add_account(pg_temp.budget(pg_temp.id('owner2')), 'Owner two chequing')),
  ('kid2_acct', pg_temp.add_account(pg_temp.budget(pg_temp.id('kid2')), 'Kid two wallet', true)),
  ('pin_grad_acct', pg_temp.add_account(pg_temp.budget(pg_temp.id('pin_grad')), 'Nils wallet'));

-- One row of each kind in both households.
insert into steward.categories (household_id, name) values (pg_temp.id('h1'), 'Food'), (pg_temp.id('h2'), 'Food');
insert into steward.periods (household_id, budget_id, start_date, end_date) values
  (pg_temp.id('h1'), pg_temp.budget(pg_temp.id('owner')), date '2026-12-01', date '2026-12-31'),
  (pg_temp.id('h1'), pg_temp.household_budget(pg_temp.id('h1')), date '2026-12-01', date '2026-12-31'),
  (pg_temp.id('h2'), pg_temp.budget(pg_temp.id('owner2')), date '2026-12-01', date '2026-12-31');
insert into steward.budget_lines (household_id, period_id, category_id, planned_amount)
  select p.household_id, p.id, c.id, 100
  from steward.periods p join steward.categories c on c.household_id = p.household_id;
do $$ begin
  perform pg_temp.add_tx(b, a) from (values ('owner', 'owner_acct'), ('p2', 'p2_acct'), ('kid', 'kid_acct'), ('grad', 'grad_acct'),
                                           ('aunt', 'aunt_acct'), ('owner', 'hh_acct'), ('owner2', 'owner2_acct'), ('kid2', 'kid2_acct')) v(b, a);
end $$;
insert into steward.allowance_schedules (household_id, budget_id, child_person_id, amount, frequency, day, start_date, destination_record_id)
  values (pg_temp.id('h1'), pg_temp.budget(pg_temp.id('kid')), pg_temp.id('kid'), 5, 'weekly', 6, date '2026-12-01', pg_temp.id('kid_acct')),
         (pg_temp.id('h2'), pg_temp.budget(pg_temp.id('kid2')), pg_temp.id('kid2'), 5, 'weekly', 6, date '2026-12-01', pg_temp.id('kid2_acct'));
insert into steward.allowance_entries (household_id, budget_id, schedule_id, due_date, amount)
  select household_id, budget_id, id, date '2026-12-05', amount from steward.allowance_schedules;
insert into steward.daily_limits (household_id, child_person_id, amount)
  values (pg_temp.id('h1'), pg_temp.id('kid'), 10), (pg_temp.id('h2'), pg_temp.id('kid2'), 10);
insert into steward.purchase_requests (household_id, budget_id, child_person_id, amount, description)
  values (pg_temp.id('h1'), pg_temp.budget(pg_temp.id('kid')), pg_temp.id('kid'), 3, 'Book'),
         (pg_temp.id('h2'), pg_temp.budget(pg_temp.id('kid2')), pg_temp.id('kid2'), 3, 'Book');
insert into steward.notices (household_id, recipient_person_id, kind, payload) values
  (pg_temp.id('h1'), pg_temp.id('owner'), 'visibility_changed', '{"changed_by": null, "old": true, "new": false}'),
  (pg_temp.id('h1'), pg_temp.id('p2'), 'visibility_changed', '{"changed_by": null, "old": true, "new": false}'),
  (pg_temp.id('h2'), pg_temp.id('owner2'), 'visibility_changed', '{"changed_by": null, "old": true, "new": false}');

-- Everyone who will sign in gets an auth user now, before any role switch.
do $$ begin
  perform pg_temp.sign_in_as(pg_temp.id(n)) from (values ('owner'), ('owner2'), ('p2'), ('kid'), ('grad'), ('aunt'), ('gone'), ('kid2')) v(n);
  perform pg_temp.sign_out();
end $$;

-- Negative security criterion (structure) ---------------------------------------------
select is((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'steward' and c.relkind = 'r' and not c.relrowsecurity),
          0::bigint, 'row level security is on for every table in public');
select is((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'steward' and c.relkind = 'r'
             and not exists (select 1 from pg_policies p where p.schemaname = 'steward' and p.tablename = c.relname)),
          0::bigint, 'every table in public has a policy');
select is((select count(*) from pg_policies where schemaname = 'steward' and roles <> '{authenticated}'::name[]),
          0::bigint, 'every policy is for signed-in callers only');
select is((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'steward' and c.relkind in ('r', 'v')
             and (has_table_privilege('anon', c.oid, 'insert') or has_table_privilege('anon', c.oid, 'update')
                  or has_table_privilege('anon', c.oid, 'delete') or has_table_privilege('anon', c.oid, 'truncate')
                  or has_table_privilege('authenticated', c.oid, 'truncate')
                  or has_table_privilege('authenticated', c.oid, 'references')
                  or has_table_privilege('authenticated', c.oid, 'trigger'))),
          0::bigint, 'anon cannot write any table; nobody signed in can truncate, reference or add triggers');
select is((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'steward' and c.relname in ('people', 'allowance_entries', 'budgets')
             and (has_table_privilege('authenticated', c.oid, 'insert') or has_table_privilege('authenticated', c.oid, 'delete'))),
          0::bigint, 'nobody signed in can insert or delete people, budgets or allowance entries');
select ok(not has_column_privilege('authenticated', 'steward.people', 'role', 'update')
          and not has_column_privilege('authenticated', 'steward.households', 'owner_person_id', 'update')
          and not has_column_privilege('authenticated', 'steward.households', 'subscription_status', 'update')
          and not has_column_privilege('authenticated', 'steward.transactions', 'created_by', 'insert')
          and not has_column_privilege('authenticated', 'steward.transactions', 'approval_status', 'insert')
          and not has_column_privilege('authenticated', 'steward.transactions', 'source', 'insert')
          and not has_column_privilege('authenticated', 'steward.purchase_requests', 'status', 'insert'),
          'clients cannot write roles, the owner, the subscription, the changer, the approval mark, the source or a request''s status');
select ok(not has_column_privilege('authenticated', 'steward.people', 'birth_month', 'select')
          and not has_column_privilege('authenticated', 'steward.people', 'auth_user_id', 'select')
          and has_column_privilege('authenticated', 'steward.people', 'display_name', 'select'),
          'signed-in callers read display fields of people only');
select is((select array_agg(p.proname::text order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private' and has_function_privilege('authenticated', p.oid, 'execute')),
          array['can_edit_budget', 'can_view_budget', 'current_person'],
          'signed-in callers can run only the three policy helpers');
select ok(not has_schema_privilege('anon', 'private', 'usage')
          and not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                          where n.nspname = 'private' and has_function_privilege('anon', p.oid, 'execute')),
          'anon cannot use the private schema or run any private function');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private'
             and p.proname in ('current_person', 'parent_can_edit_child', 'can_view_budget', 'can_edit_budget')
             and p.prosecdef and p.provolatile = 's' and p.proconfig @> array['search_path=""']),
          4::bigint, 'each helper is a stable definer function with an empty search path');

-- AC1 (TC-2.4-1): own household only; nobody signed in sees nothing ----------------------
select is(pg_temp.split_as('owner', t, 'h1'), '1/0', 'owner sees only their own household in ' || t)
  from (values ('households')) v(t);
select is(pg_temp.split_as('owner', 'people', 'h1'), '6/0', 'owner sees only their own household''s people');
-- DIP-UX1 D-4: children see Home too, and its banner reads the household's name.
select is(pg_temp.split_as('kid', 'households', 'h1'), '1/0', 'a child sees only their own household row');
select is(pg_temp.count_as('kid', 'select count(*) from steward.households where length(btrim(name)) between 1 and 60'),
          1::bigint, 'a child reads their household''s name');
select ok(split_part(pg_temp.split_as('owner', t, 'h1'), '/', 1)::int > 0
          and split_part(pg_temp.split_as('owner', t, 'h1'), '/', 2) = '0',
          'owner sees rows of their own household only in ' || t)
  from (values ('budgets'), ('categories'), ('periods'), ('budget_lines'), ('balance_records'), ('transactions'),
               ('allowance_schedules'), ('allowance_entries'), ('daily_limits'), ('purchase_requests'), ('notices'),
               ('balance_record_totals')) v(t);
select ok(split_part(pg_temp.split_as('owner2', t, 'h2'), '/', 1)::int > 0
          and split_part(pg_temp.split_as('owner2', t, 'h2'), '/', 2) = '0',
          'the second household''s owner sees rows of their own household only in ' || t)
  from (values ('households'), ('people'), ('budgets'), ('categories'), ('periods'), ('budget_lines'), ('balance_records'),
               ('transactions'), ('allowance_schedules'), ('allowance_entries'), ('daily_limits'), ('purchase_requests'),
               ('notices'), ('balance_record_totals')) v(t);
select is(pg_temp.count_as(null, pg_temp.all_rows_sql()), 0::bigint, 'a signed-in role with no person sees no rows');
select is(pg_temp.count_as(null, pg_temp.all_rows_sql(), 'anon'), 0::bigint, 'anon sees no rows');
select is(pg_temp.count_as('gone', pg_temp.all_rows_sql()), 0::bigint, 'a removed person sees no rows');
select ok(pg_temp.count_as('kid', 'select count(*) from steward.currency') > 100, 'a signed-in person reads the currency list');
select is(pg_temp.count_as(null, 'select count(*) from steward.currency', 'anon'), 0::bigint, 'anon reads no currencies');
-- The "added by" trigger runs before the policy and finds no person of that household.
select is(pg_temp.try_as('owner', pg_temp.tx_sql('owner2_acct')), 'P0001', 'a person cannot write into another household''s budget');
select is((select count(*) from steward.transactions where balance_record_id = pg_temp.id('owner2_acct')), 1::bigint, 'nothing was written there');

-- AC2 (TC-2.4-2): parent visibility ----------------------------------------------------
select is(pg_temp.count_as('p2', format('select count(*) from steward.budgets where id = %L', pg_temp.budget(pg_temp.id('owner')))),
          1::bigint, 'visibility on: the second parent reads the owner''s budget');
select is(pg_temp.count_as('p2', format('select count(*) from steward.transactions where budget_id = %L', pg_temp.budget(pg_temp.id('owner')))),
          1::bigint, 'visibility on: the second parent reads the owner''s transactions');
update steward.households set parent_visibility = false where id = pg_temp.id('h1');
select is(pg_temp.count_as('p2', format(
            'select (select count(*) from steward.budgets where id = %1$L) + (select count(*) from steward.periods where budget_id = %1$L)'
            ' + (select count(*) from steward.budget_lines bl join steward.periods p on p.id = bl.period_id where p.budget_id = %1$L)'
            ' + (select count(*) from steward.balance_records where budget_id = %1$L) + (select count(*) from steward.transactions where budget_id = %1$L)'
            ' + (select count(*) from steward.balance_record_totals where budget_id = %1$L)', pg_temp.budget(pg_temp.id('owner')))),
          0::bigint, 'visibility off: nothing of the owner''s budget reaches the second parent');
select is(pg_temp.count_as('owner', format('select count(*) from steward.transactions where budget_id = %L', pg_temp.budget(pg_temp.id('p2')))),
          0::bigint, 'visibility off: the owner does not read the second parent''s transactions');
select is(pg_temp.count_as('p2', format('select count(*) from steward.budgets where id = %L', pg_temp.household_budget(pg_temp.id('h1')))),
          1::bigint, 'visibility off: the second parent still reads the household budget');
select is(pg_temp.count_as('owner', format('select count(*) from steward.transactions where budget_id = %L', pg_temp.household_budget(pg_temp.id('h1')))),
          1::bigint, 'visibility off: the owner still reads the household budget''s transactions');
select is(pg_temp.try_as('p2', pg_temp.tx_sql('hh_acct')), 'ok', 'visibility off: the second parent still writes in the household budget');
select is(pg_temp.try_as('p2', pg_temp.tx_sql('owner_acct')), '42501', 'a parent never writes in the other parent''s budget');
update steward.households set parent_visibility = true where id = pg_temp.id('h1');
select is(pg_temp.count_as('p2', format('select count(*) from steward.balance_record_totals where budget_id = %L', pg_temp.budget(pg_temp.id('owner')))),
          1::bigint, 'visibility back on: the owner''s budget is returned again');

-- AC3 (TC-2.4-3): parents in a child's budget ------------------------------------------
select is(pg_temp.try_as('p2', pg_temp.tx_sql('kid_acct', 4)), 'ok', 'a parent writes in the budget of a child under 18');
select is((select created_by::text || '/' || updated_by::text from steward.transactions where balance_record_id = pg_temp.id('kid_acct') and amount = 4),
          pg_temp.id('p2')::text || '/' || pg_temp.id('p2')::text, 'the parent is recorded as the one who added it');
select is(pg_temp.try_as('owner', format('update steward.transactions set amount = 5 where balance_record_id = %L and amount = 4', pg_temp.id('kid_acct'))),
          'ok', 'another parent edits it');
select is((select created_by::text || '/' || updated_by::text from steward.transactions where balance_record_id = pg_temp.id('kid_acct') and amount = 5),
          pg_temp.id('p2')::text || '/' || pg_temp.id('owner')::text, 'the editing parent is recorded as the changer');
select is(pg_temp.try_as('p2', pg_temp.tx_sql('grad_acct', 6)), 'ok', 'a child of 18 who has never signed in: a parent still writes');
select is(pg_temp.try_as('owner2', pg_temp.tx_sql('pin_grad_acct', 6)), 'ok',
          'a child of 18 with a username and PIN who has never signed in: a parent still writes');
select is(pg_temp.try_as('p2', format('insert into steward.balance_records (household_id, budget_id, kind, name, currency) values (%L, %L, %L, %L, %L)',
                                       pg_temp.id('h1'), pg_temp.budget(pg_temp.id('grad')), 'savings', 'Grad savings', 'CAD')),
          'ok', 'a child of 18 who has never signed in: a parent still adds an account');
update auth.users set last_sign_in_at = now()
  where id = (select auth_user_id from steward.people where id = pg_temp.id('grad'));
select isnt((select first_signed_in_at from steward.people where id = pg_temp.id('grad')), null, 'the child''s first sign-in is recorded');
select is(pg_temp.try_as('p2', pg_temp.tx_sql('grad_acct', 7)), '42501', 'after the first sign-in a parent''s write is refused');
select is(pg_temp.try_as('owner', pg_temp.tx_sql('grad_acct', 7)), '42501', 'after the first sign-in the owner''s write is refused too');
select is(pg_temp.try_as('p2', format('update steward.transactions set amount = 8 where balance_record_id = %L and amount = 6', pg_temp.id('grad_acct'))),
          'ok', 'a parent''s edit runs but changes nothing');
select is((select count(*) from steward.transactions where balance_record_id = pg_temp.id('grad_acct') and amount = 6),
          1::bigint, 'the child''s entry is unchanged');
select is(pg_temp.count_as('p2', format('select count(*) from steward.transactions where budget_id = %L', pg_temp.budget(pg_temp.id('grad')))),
          2::bigint, 'the parent still reads the adult child''s budget');
select is(pg_temp.try_as('grad', pg_temp.tx_sql('grad_acct', 9)), 'ok', 'the adult child writes in their own budget');
select is(pg_temp.try_as('p2', format('insert into steward.allowance_schedules (household_id, budget_id, child_person_id, amount, frequency, day, start_date, destination_record_id) values (%L, %L, %L, 2, %L, 1, date %L, %L)',
                                       pg_temp.id('h1'), pg_temp.budget(pg_temp.id('kid')), pg_temp.id('kid'), 'monthly', '2026-12-01', pg_temp.id('kid_acct'))),
          'ok', 'a parent sets up a child''s allowance');
select is(pg_temp.try_as('kid', format('insert into steward.allowance_schedules (household_id, budget_id, child_person_id, amount, frequency, day, start_date, destination_record_id) values (%L, %L, %L, 2, %L, 2, date %L, %L)',
                                        pg_temp.id('h1'), pg_temp.budget(pg_temp.id('kid')), pg_temp.id('kid'), 'monthly', '2026-12-01', pg_temp.id('kid_acct'))),
          '42501', 'a child cannot set up their own allowance');
select is(pg_temp.try_as('p2', format('insert into steward.daily_limits (household_id, child_person_id, amount) values (%L, %L, 5)', pg_temp.id('h2'), pg_temp.id('kid2'))),
          '42501', 'a parent cannot set a limit in another household');
select is(pg_temp.try_as('owner2', format('delete from steward.daily_limits where child_person_id = %L', pg_temp.id('kid2'))),
          'ok', 'a parent removes a child''s daily limit');
select is(pg_temp.try_as('kid2', format('insert into steward.daily_limits (household_id, child_person_id, amount) values (%L, %L, 50)', pg_temp.id('h2'), pg_temp.id('kid2'))),
          '42501', 'a child cannot set their own daily limit');
select is(pg_temp.try_as('owner2', format('insert into steward.daily_limits (household_id, child_person_id, amount) values (%L, %L, 10)', pg_temp.id('h2'), pg_temp.id('kid2'))),
          'ok', 'a parent sets a daily limit for a child in their household');
select is(pg_temp.try_as('owner', format('update steward.daily_limits set amount = 7 where child_person_id = %L', pg_temp.id('kid'))),
          'ok', 'a parent changes a child''s daily limit');
select is((select amount from steward.daily_limits where child_person_id = pg_temp.id('kid')), 7.00::numeric(12,2), 'the new limit is saved');
select is(pg_temp.try_as('owner', format('insert into steward.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on) values (%L, %L, %L, 1, %L, date %L)',
                                          pg_temp.id('h1'), pg_temp.budget(pg_temp.id('gone')), pg_temp.add_account(pg_temp.budget(pg_temp.id('gone')), 'Old account'), 'Archived', '2026-12-02')),
          '42501', 'a parent cannot write in a removed child''s archived budget');

-- AC4 (TC-2.4-4): other adults and children ----------------------------------------------
select is(pg_temp.count_as(r, format('select (select count(*) from steward.budgets where id = %1$L) + (select count(*) from steward.balance_records where budget_id = %1$L) + (select count(*) from steward.transactions where budget_id = %1$L)',
                                     pg_temp.budget(pg_temp.id('aunt')))),
          0::bigint, 'the other adult''s budget is hidden from ' || r)
  from (values ('owner'), ('p2'), ('kid'), ('grad')) v(r);
select is(pg_temp.count_as('aunt', 'select count(*) from steward.budgets'), 1::bigint, 'the other adult reads only their own budget');
select is(pg_temp.count_as('aunt', 'select (select count(*) from steward.daily_limits) + (select count(*) from steward.purchase_requests) + (select count(*) from steward.allowance_schedules) + (select count(*) from steward.allowance_entries)'),
          0::bigint, 'the other adult sees no child''s limit, request or allowance');
select is(pg_temp.try_as('aunt', pg_temp.tx_sql('hh_acct')), '42501', 'the other adult cannot write in the household budget');
select is(pg_temp.count_as('kid', 'select count(*) from steward.budgets'), 1::bigint, 'a child reads only their own budget');
select is(pg_temp.count_as('kid', format('select count(*) from steward.transactions where budget_id <> %L', pg_temp.budget(pg_temp.id('kid')))),
          0::bigint, 'a child reads no transaction outside their own budget');
select is(pg_temp.count_as('kid', format('select count(*) from steward.budgets where id in (%L, %L)', pg_temp.household_budget(pg_temp.id('h1')), pg_temp.budget(pg_temp.id('grad')))),
          0::bigint, 'a child reads neither the household budget nor another child''s');
select is(pg_temp.try_as('kid', pg_temp.tx_sql('owner_acct')), '42501', 'a child cannot write in a parent''s budget');
select is(pg_temp.try_as('kid', pg_temp.tx_sql('kid_acct')), 'ok', 'a child writes in their own budget');
select is(pg_temp.count_as('kid', 'select (select count(*) from steward.daily_limits) + (select count(*) from steward.purchase_requests)'),
          2::bigint, 'a child reads their own limit and requests');
select is(pg_temp.count_as('kid', 'select count(*) from steward.categories'), 1::bigint, 'a child reads the household''s categories');
select is(pg_temp.try_as('kid', format('insert into steward.categories (household_id, name) values (%L, %L)', pg_temp.id('h1'), 'Games')),
          '42501', 'a child cannot add a category');
select is(pg_temp.try_as('p2', format('insert into steward.categories (household_id, name) values (%L, %L)', pg_temp.id('h1'), 'Transport')),
          'ok', 'a parent adds a category');

-- AC5 (TC-2.4-5): only the owner changes visibility; nobody changes roles or the owner here
select is(pg_temp.try_as('p2', format('update steward.households set parent_visibility = false where id = %L', pg_temp.id('h1'))),
          '42501', 'a parent who is not the owner cannot change parent visibility');
select is(pg_temp.try_as('kid', format('update steward.households set parent_visibility = false where id = %L', pg_temp.id('h1'))),
          '42501', 'a child cannot change parent visibility');
select is(pg_temp.try_as('owner2', format('update steward.households set parent_visibility = false where id = %L', pg_temp.id('h1'))),
          'ok', 'another household''s owner reaches no row');
select is((select parent_visibility from steward.households where id = pg_temp.id('h1')), true, 'parent visibility is unchanged');
select is(pg_temp.try_as('owner', format('update steward.households set parent_visibility = false where id = %L', pg_temp.id('h1'))),
          'ok', 'the owner changes parent visibility');
select is((select parent_visibility from steward.households where id = pg_temp.id('h1')), false, 'the change is saved');
select is(pg_temp.count_as('p2', format('select count(*) from steward.notices where payload ->> %L = %L', 'changed_by', pg_temp.id('owner'))),
          1::bigint, 'the other parent can read the notice about it');
select is(pg_temp.try_as('p2', format('update steward.people set role = %L where id = %L', 'parent', pg_temp.id('aunt'))),
          '42501', 'a parent who is not the owner cannot change a role');
select is(pg_temp.try_as('owner', format('update steward.people set role = %L where id = %L', 'parent', pg_temp.id('aunt'))),
          '42501', 'roles cannot be changed directly at all (S5.5 adds the owner''s function)');
select is(pg_temp.try_as('p2', format('update steward.households set owner_person_id = %L where id = %L', pg_temp.id('p2'), pg_temp.id('h1'))),
          '42501', 'a parent who is not the owner cannot take the owner role');
select is(pg_temp.try_as('owner', format('update steward.households set owner_person_id = %L where id = %L', pg_temp.id('p2'), pg_temp.id('h1'))),
          '42501', 'the owner flag cannot be changed directly at all (S5.5 adds the hand-off)');
select is(pg_temp.try_as('owner', format('update steward.households set subscription_status = %L where id = %L', 'active', pg_temp.id('h1'))),
          '42501', 'nobody signed in changes the subscription status');
select is(pg_temp.try_as('owner', format('update steward.households set login_code = %L where id = %L', 'ABCDEF', pg_temp.id('h1'))),
          '42501', 'nobody signed in changes the household login code');
select is(pg_temp.try_as('kid', format('update steward.people set first_signed_in_at = now() where id = %L', pg_temp.id('kid'))),
          '42501', 'nobody signed in sets a first sign-in time, not even their own');

-- Writes left to later stories' functions, and the notice reader ------------------------
select is(pg_temp.try_as('kid', format('insert into steward.purchase_requests (household_id, budget_id, child_person_id, amount, description) values (%L, %L, %L, 2, %L)',
                                        pg_temp.id('h1'), pg_temp.budget(pg_temp.id('kid')), pg_temp.id('kid'), 'Stickers')),
          'ok', 'a child asks to buy for themself');
select is((select status::text from steward.purchase_requests where description = 'Stickers'), 'pending', 'the request is pending');
select is(pg_temp.try_as('p2', format('insert into steward.purchase_requests (household_id, budget_id, child_person_id, amount, description) values (%L, %L, %L, 2, %L)',
                                       pg_temp.id('h1'), pg_temp.budget(pg_temp.id('kid')), pg_temp.id('kid'), 'For the child')),
          '42501', 'a parent cannot ask on a child''s behalf');
select is(pg_temp.try_as('kid', format('insert into steward.purchase_requests (household_id, budget_id, child_person_id, amount, description, status) values (%L, %L, %L, 2, %L, %L)',
                                        pg_temp.id('h1'), pg_temp.budget(pg_temp.id('kid')), pg_temp.id('kid'), 'Self approved', 'approved')),
          '42501', 'a child cannot file a request as approved');
select is(pg_temp.try_as('owner', format('update steward.purchase_requests set status = %L where description = %L', 'approved', 'Stickers')),
          '42501', 'request decisions are not direct updates (S7.5 adds the functions)');
select is(pg_temp.try_as('kid', format('update steward.allowance_entries set status = %L', 'received')),
          '42501', 'allowance entries are not written directly (S7.2 adds the function)');
select is(pg_temp.try_as('kid', format('insert into steward.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on, source) values (%L, %L, %L, 1, %L, date %L, %L)',
                                        pg_temp.id('h1'), pg_temp.budget(pg_temp.id('kid')), pg_temp.id('kid_acct'), 'Labelled', '2026-12-02', 'allowance')),
          '42501', 'a client cannot choose a transaction''s source');
select is(pg_temp.count_as('p2', format('select count(*) from steward.notices where recipient_person_id <> %L', pg_temp.id('p2'))),
          0::bigint, 'a parent reads only notices addressed to them');
select is(pg_temp.try_as('p2', format('update steward.notices set read_at = now() where recipient_person_id = %L', pg_temp.id('p2'))),
          'ok', 'the recipient marks their notices read');
select is((select count(*) from steward.notices where recipient_person_id = pg_temp.id('p2') and read_at is null), 0::bigint, 'they are marked read');
select is(pg_temp.try_as('p2', format('update steward.notices set read_at = now() where recipient_person_id = %L', pg_temp.id('owner'))),
          'ok', 'marking someone else''s notice reaches no row');
select is((select count(*) from steward.notices where recipient_person_id = pg_temp.id('owner') and read_at is not null), 0::bigint, 'the owner''s notices stay unread');
select is(pg_temp.try_as('p2', format('update steward.notices set payload = %L where recipient_person_id = %L', '{}', pg_temp.id('p2'))),
          '42501', 'a notice''s content cannot be changed');
select is(pg_temp.try_as('kid', format('delete from steward.transactions where balance_record_id = %L', pg_temp.id('kid_acct'))),
          '42501', 'transactions are soft deleted only');

select finish();
rollback;
