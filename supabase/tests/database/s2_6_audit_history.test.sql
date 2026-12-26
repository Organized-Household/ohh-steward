-- S2.6 Audit history (DIP-S2.6 §6).
-- TC-2.6-1 to TC-2.6-4 and the negative security criterion. Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
-- Rows are set up as the test owner (row level security does not apply); reads and client
-- writes run as a test person under the `authenticated` role, or as `anon`.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

select plan(100);

-- Helpers ---------------------------------------------------------------------------
create temporary table t_ids (name text primary key, id uuid);

create function pg_temp.id(p_name text) returns uuid
language sql as $$ select id from t_ids where name = p_name $$;

create function pg_temp.today(p_household uuid) returns date
language sql as $$ select (now() at time zone time_zone)::date from steward.households where id = p_household $$;

create function pg_temp.make_household(p_name text, p_owner_name text) returns uuid
language plpgsql as $$
declare
  v_household uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
begin
  set constraints all deferred;
  insert into steward.households (id, name, owner_person_id, time_zone)
    values (v_household, p_name, v_owner, 'America/Toronto');
  insert into steward.people (id, household_id, display_name, role, sign_in_type)
    values (v_owner, v_household, p_owner_name, 'parent', 'email');
  set constraints all immediate;
  return v_household;
end $$;

create function pg_temp.add_person(p_household uuid, p_name text, p_role steward.person_role,
                                   p_birth date default null) returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into steward.people (id, household_id, display_name, role, sign_in_type, birth_month)
    values (v_id, p_household, p_name, p_role, 'none', date_trunc('month', p_birth)::date);
  return v_id;
end $$;

create function pg_temp.budget(p_person uuid) returns uuid
language sql as $$ select id from steward.budgets where owner_person_id = p_person and kind = 'personal' $$;

create function pg_temp.household_budget(p_household uuid) returns uuid
language sql as $$ select id from steward.budgets where household_id = p_household and kind = 'household' $$;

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

-- Runs a statement as the named person under `authenticated`; 'ok' or the SQLSTATE.
create function pg_temp.try_as(p_person text, p_sql text) returns text
language plpgsql as $$
begin
  perform pg_temp.sign_in_as(pg_temp.id(p_person));
  begin
    set local role authenticated;
    execute p_sql;
    reset role;
  exception when others then
    reset role;
    perform pg_temp.sign_out();
    return sqlstate;
  end;
  perform pg_temp.sign_out();
  return 'ok';
end $$;

-- Runs a statement as the test owner with the named person signed in (for writes whose
-- client path is a later story's function); 'ok' or the SQLSTATE.
create function pg_temp.run_signed_in(p_person text, p_sql text) returns text
language plpgsql as $$
begin
  perform pg_temp.sign_in_as(pg_temp.id(p_person));
  begin
    execute p_sql;
  exception when others then
    perform pg_temp.sign_out();
    return sqlstate;
  end;
  perform pg_temp.sign_out();
  return 'ok';
end $$;

-- Runs a statement under a role with nobody signed in; 'ok' or the SQLSTATE.
create function pg_temp.try_role(p_role text, p_sql text) returns text
language plpgsql as $$
begin
  perform pg_temp.sign_out();
  begin
    execute format('set local role %I', p_role);
    execute p_sql;
    reset role;
  exception when others then
    reset role;
    return sqlstate;
  end;
  return 'ok';
end $$;

-- History rows in a household, optionally of one kind.
create function pg_temp.events(p_household text, p_kind text default null) returns bigint
language sql as $$
  select count(*) from steward.audit_events
  where household_id = pg_temp.id(p_household) and (p_kind is null or kind::text = p_kind)
$$;

-- All rows in one transaction share created_at, so the tests take new rows by id instead:
-- next_event(row) moves the rows about p_row not taken before into t_last and counts them.
create temporary table t_seen (id uuid primary key);
create temporary table t_last (like steward.audit_events);

create function pg_temp.next_event(p_row uuid) returns bigint
language plpgsql as $$
declare
  v_count bigint;
begin
  truncate t_last;
  insert into t_last select e.* from steward.audit_events e
    where e.row_id = p_row and not exists (select 1 from t_seen s where s.id = e.id);
  insert into t_seen select id from t_last;
  select count(*) into v_count from t_last;
  return v_count;
end $$;

set constraints all immediate;

-- Setup -------------------------------------------------------------------------------
-- Household 1: the owner, a second parent, a child of 12, a child of 9, an other adult.
-- Household 2: its owner. Household 3 is made and deleted in AC4.
insert into t_ids values
  ('h1', pg_temp.make_household('Haddad Test Home', 'Rana Haddad')),
  ('h2', pg_temp.make_household('Sato Test Home', 'Ken Sato'));
insert into t_ids select 'owner', owner_person_id from steward.households where id = pg_temp.id('h1');
insert into t_ids select 'owner2', owner_person_id from steward.households where id = pg_temp.id('h2');
insert into t_ids values
  ('p2', pg_temp.add_person(pg_temp.id('h1'), 'Sami Haddad', 'parent')),
  ('kid', pg_temp.add_person(pg_temp.id('h1'), 'Lina Haddad', 'child',
                             (pg_temp.today(pg_temp.id('h1')) - interval '12 years')::date)),
  ('kid9', pg_temp.add_person(pg_temp.id('h1'), 'Omar Haddad', 'child',
                              (pg_temp.today(pg_temp.id('h1')) - interval '9 years')::date)),
  ('uncle', pg_temp.add_person(pg_temp.id('h1'), 'Karim Haddad', 'other_adult'));
insert into t_ids values
  ('kid_acct', pg_temp.add_account(pg_temp.budget(pg_temp.id('kid')), 'Lina wallet', true)),
  ('owner_acct', pg_temp.add_account(pg_temp.budget(pg_temp.id('owner')), 'Rana chequing')),
  ('house_acct', pg_temp.add_account(pg_temp.household_budget(pg_temp.id('h1')), 'House account'));
insert into steward.categories (household_id, name) values (pg_temp.id('h1'), 'Treats');
insert into t_ids select 'treats', id from steward.categories where household_id = pg_temp.id('h1');
insert into steward.periods (household_id, budget_id, start_date, end_date)
  values (pg_temp.id('h1'), pg_temp.budget(pg_temp.id('kid')), date '2026-12-01', date '2026-12-31');
insert into t_ids select 'kid_period', id from steward.periods where budget_id = pg_temp.budget(pg_temp.id('kid'));

-- Setup above ran with nobody signed in and wrote no history.
select is(pg_temp.events('h1'), 0::bigint, 'setup by the system writes no history (no listed change)');

-- AC1 (TC-2.6-1): one row per listed change ---------------------------------------------
select is((select array_agg(column_name::text order by ordinal_position) from information_schema.columns
            where table_schema = 'steward' and table_name = 'audit_events'),
  array['id', 'household_id', 'budget_id', 'actor_person_id', 'kind', 'table_name', 'row_id', 'before', 'after', 'created_at'],
  'audit_events has who, what, when, old and new value, and household');
select enum_has_labels('steward', 'audit_kind',
  array['visibility_changed', 'owner_changed', 'role_changed', 'person_status_changed', 'child_budget_edit', 'request_decided', 'pin_reset', 'password_set', 'password_reset', 'two_step_removed', 'name_changed', 'birth_month_changed', 'budget_reset', 'budget_reset_undone'],
  'audit_kind lists the fourteen kinds (S3.2 added pin_reset, S3.7 password_set and password_reset, S3.6 two_step_removed, STEW-155 name_changed, STEW-174 birth_month_changed, STEW-200 budget_reset and budget_reset_undone)');

-- Visibility.
select is(pg_temp.try_as('owner', format('update steward.households set parent_visibility = false where id = %L', pg_temp.id('h1'))),
          'ok', 'the owner turns parent visibility off');
select is(pg_temp.next_event(pg_temp.id('h1')), 1::bigint, 'visibility change: exactly one row');
select ok((select kind = 'visibility_changed' and table_name = 'households' and household_id = pg_temp.id('h1')
                  and budget_id is null and created_at is not null from t_last), 'visibility change: what, household and when');
select is((select actor_person_id from t_last), pg_temp.id('owner'), 'visibility change: who is the owner');
select is((select before from t_last), '{"parent_visibility": true}'::jsonb, 'visibility change: old value');
select is((select after from t_last), '{"parent_visibility": false}'::jsonb, 'visibility change: new value');
select is(pg_temp.try_as('owner', format('update steward.households set parent_visibility = false where id = %L', pg_temp.id('h1'))),
          'ok', 'setting the same value again is allowed');
update steward.households set name = 'Haddad Home' where id = pg_temp.id('h1');
select is(pg_temp.next_event(pg_temp.id('h1')), 0::bigint,
          'setting the same value, or renaming the household, writes no row');

-- Owner (the client path is S5.5; written here as the test owner with the owner signed in).
select is(pg_temp.run_signed_in('owner', format('update steward.households set owner_person_id = %L where id = %L', pg_temp.id('p2'), pg_temp.id('h1'))),
          'ok', 'the owner role is handed to the second parent');
select is(pg_temp.next_event(pg_temp.id('h1')), 1::bigint, 'owner change: exactly one row');
select ok((select kind = 'owner_changed' and actor_person_id = pg_temp.id('owner')
                  and before = jsonb_build_object('owner_person_id', pg_temp.id('owner'))
                  and after = jsonb_build_object('owner_person_id', pg_temp.id('p2')) from t_last),
          'owner change: who, old owner and new owner');
update steward.households set owner_person_id = pg_temp.id('owner') where id = pg_temp.id('h1');
select is(pg_temp.next_event(pg_temp.id('h1')), 1::bigint, 'handing it back writes one row');
select ok((select actor_person_id is null from t_last), 'a change with nobody signed in records an empty who');

-- Role (the client path is S3.2; written as the test owner with the owner signed in).
-- The second parent is changed, not the uncle: h1 already has 2 parents (STEW-161).
select is(pg_temp.run_signed_in('owner', format('update steward.people set role = %L where id = %L', 'other_adult', pg_temp.id('p2'))),
          'ok', 'the second parent is made an other adult');
select is(pg_temp.next_event(pg_temp.id('p2')), 1::bigint, 'role change: exactly one row');
select ok((select kind = 'role_changed' and table_name = 'people' and actor_person_id = pg_temp.id('owner')
                  and before = '{"role": "parent"}'::jsonb and after = '{"role": "other_adult"}'::jsonb from t_last),
          'role change: what, who, old and new role');
select is(pg_temp.run_signed_in('owner', format('update steward.people set role = %L where id = %L', 'parent', pg_temp.id('p2'))),
          'ok', 'the role is changed back');
select is(pg_temp.next_event(pg_temp.id('p2')), 1::bigint, 'changing it back writes one row');

-- Removal and restore (the client path is S3.4).
select is(pg_temp.run_signed_in('owner', format('update steward.people set status = %L where id = %L', 'removed', pg_temp.id('uncle'))),
          'ok', 'a person is removed');
select is(pg_temp.next_event(pg_temp.id('uncle')), 1::bigint, 'removal: exactly one row');
select ok((select kind = 'person_status_changed' and before ->> 'status' = 'active' and after ->> 'status' = 'removed' from t_last),
          'removal: old and new status');
select is(pg_temp.run_signed_in('owner', format('update steward.people set status = %L where id = %L', 'active', pg_temp.id('uncle'))),
          'ok', 'the person is restored');
select is(pg_temp.next_event(pg_temp.id('uncle')), 1::bigint, 'restore: exactly one row');
select ok((select after ->> 'status' = 'active' from t_last), 'restore: new status');
update steward.people set display_name = 'Karim H' where id = pg_temp.id('uncle');
select is(pg_temp.next_event(pg_temp.id('uncle')), 1::bigint, 'a change of display name writes one row (STEW-155 name_changed)');
select ok((select kind = 'name_changed' and before is null and after = '{}'::jsonb from t_last), 'the name row keeps no name text (DIP-STEW-155 B-2 (b))');

-- Parent edits in a child's budget: transactions.
select is(pg_temp.try_as('owner', format(
  'insert into steward.transactions (household_id, budget_id, balance_record_id, category_id, amount, description, occurred_on) values (%L, %L, %L, %L, 4.50, %L, date %L)',
  pg_temp.id('h1'), pg_temp.budget(pg_temp.id('kid')), pg_temp.id('kid_acct'), pg_temp.id('treats'), 'Ice cream at the fair', '2026-12-05')),
  'ok', 'a parent adds an expense in the child''s budget');
insert into t_ids select 'kid_tx', id from steward.transactions where budget_id = pg_temp.budget(pg_temp.id('kid'));
select is(pg_temp.next_event(pg_temp.id('kid_tx')), 1::bigint, 'parent insert: exactly one row');
select ok((select kind = 'child_budget_edit' and table_name = 'transactions' and actor_person_id = pg_temp.id('owner')
                  and budget_id = pg_temp.budget(pg_temp.id('kid')) and before is null from t_last),
          'parent insert: who, what, budget, no old value');
select is((select after ->> 'amount' from t_last), '4.50', 'parent insert: new value has the amount');
select ok((select not (after ? 'description') and not (after ? 'store') from t_last),
          'parent insert: the transaction text is not recorded');
select is(pg_temp.try_as('p2', format('update steward.transactions set amount = 6 where id = %L', pg_temp.id('kid_tx'))),
          'ok', 'the second parent changes the amount');
select is(pg_temp.next_event(pg_temp.id('kid_tx')), 1::bigint, 'parent update: exactly one row');
select ok((select before ->> 'amount' = '4.50' and after ->> 'amount' = '6.00' and actor_person_id = pg_temp.id('p2') from t_last),
          'parent update: old and new amount, and who');
select is(pg_temp.try_as('p2', format('update steward.transactions set description = %L where id = %L', 'Fair snacks', pg_temp.id('kid_tx'))),
          'ok', 'the second parent changes only the description');
select is(pg_temp.next_event(pg_temp.id('kid_tx')), 0::bigint, 'a change to the text only writes no row');
select is(pg_temp.try_as('owner', format('update steward.transactions set deleted_at = now() where id = %L', pg_temp.id('kid_tx'))),
          'ok', 'a parent deletes the expense (soft delete)');
select is(pg_temp.next_event(pg_temp.id('kid_tx')), 1::bigint, 'parent delete: exactly one row');
select ok((select before ->> 'deleted_at' is null and after ->> 'deleted_at' is not null from t_last),
          'parent delete: deleted_at recorded');
delete from steward.transactions where id = pg_temp.id('kid_tx');
select is(pg_temp.next_event(pg_temp.id('kid_tx')), 0::bigint, 'a hard delete with nobody signed in writes no row');

-- Parent edits in a child's budget: balance records and budget lines.
select is(pg_temp.try_as('owner', format(
  'insert into steward.balance_records (household_id, budget_id, kind, name, currency, target_amount) values (%L, %L, %L, %L, %L, 40)',
  pg_temp.id('h1'), pg_temp.budget(pg_temp.id('kid')), 'goal', 'New bike', 'CAD')), 'ok', 'a parent adds a goal in the child''s budget');
insert into t_ids select 'kid_goal', id from steward.balance_records where budget_id = pg_temp.budget(pg_temp.id('kid')) and kind = 'goal';
select is(pg_temp.next_event(pg_temp.id('kid_goal')), 1::bigint, 'balance record insert: exactly one row');
select ok((select table_name = 'balance_records' and after ->> 'target_amount' = '40.00' and after ->> 'kind' = 'goal' from t_last),
          'balance record insert recorded with its values');
select is(pg_temp.try_as('p2', format('update steward.balance_records set target_amount = 55 where id = %L', pg_temp.id('kid_goal'))),
          'ok', 'a parent changes the goal target');
select is(pg_temp.next_event(pg_temp.id('kid_goal')), 1::bigint, 'balance record update: exactly one row');
select ok((select before ->> 'target_amount' = '40.00' and after ->> 'target_amount' = '55.00' from t_last),
          'balance record update: old and new target');
select is(pg_temp.try_as('owner', format(
  'insert into steward.budget_lines (household_id, period_id, category_id, planned_amount) values (%L, %L, %L, 20)',
  pg_temp.id('h1'), pg_temp.id('kid_period'), pg_temp.id('treats'))), 'ok', 'a parent plans an amount in the child''s budget');
insert into t_ids select 'kid_line', id from steward.budget_lines where period_id = pg_temp.id('kid_period');
select is(pg_temp.next_event(pg_temp.id('kid_line')), 1::bigint, 'budget line insert: exactly one row');
select ok((select table_name = 'budget_lines' and budget_id = pg_temp.budget(pg_temp.id('kid'))
                  and after ->> 'planned_amount' = '20.00' from t_last),
          'budget line insert recorded against the child''s budget');
select is(pg_temp.try_as('owner', format('delete from steward.budget_lines where id = %L', pg_temp.id('kid_line'))),
          'ok', 'a parent removes the planned amount');
select is(pg_temp.next_event(pg_temp.id('kid_line')), 1::bigint, 'budget line delete: exactly one row');
select ok((select after is null and before ->> 'planned_amount' = '20.00' from t_last),
          'budget line delete: old value, no new value');

-- Changes that are not parent edits in a child's budget write no row.
select is(pg_temp.events('h1', 'child_budget_edit'), 7::bigint, 'parent edits so far: 7 rows');
select is(pg_temp.try_as('kid', format(
  'insert into steward.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on) values (%L, %L, %L, 1, %L, date %L)',
  pg_temp.id('h1'), pg_temp.budget(pg_temp.id('kid')), pg_temp.id('kid_acct'), 'Stickers', '2026-12-06')),
  'ok', 'the child adds an expense in their own budget');
select is(pg_temp.try_as('owner', format(
  'insert into steward.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on) values (%L, %L, %L, 30, %L, date %L)',
  pg_temp.id('h1'), pg_temp.budget(pg_temp.id('owner')), pg_temp.id('owner_acct'), 'Groceries', '2026-12-06')),
  'ok', 'a parent adds an expense in their own budget');
select is(pg_temp.try_as('p2', format(
  'insert into steward.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on) values (%L, %L, %L, 80, %L, date %L)',
  pg_temp.id('h1'), pg_temp.household_budget(pg_temp.id('h1')), pg_temp.id('house_acct'), 'Hydro', '2026-12-06')),
  'ok', 'a parent adds an expense in the household budget');
select is(pg_temp.events('h1', 'child_budget_edit'), 7::bigint,
          'the child''s own expense and parents'' own or household expenses write no row');

-- Purchase request decisions (the client path is S7.5; written as the test owner with a parent signed in).
insert into steward.purchase_requests (household_id, budget_id, child_person_id, amount, description)
  values (pg_temp.id('h1'), pg_temp.budget(pg_temp.id('kid')), pg_temp.id('kid'), 12, 'Comic book'),
         (pg_temp.id('h1'), pg_temp.budget(pg_temp.id('kid')), pg_temp.id('kid'), 25, 'Headphones'),
         (pg_temp.id('h1'), pg_temp.budget(pg_temp.id('kid')), pg_temp.id('kid'), 3, 'Gum');
insert into t_ids select 'req_' || description, id from steward.purchase_requests where household_id = pg_temp.id('h1');
select is(pg_temp.events('h1', 'request_decided'), 0::bigint, 'a new request writes no row');
select is(pg_temp.run_signed_in('p2', format('update steward.purchase_requests set status = %L, decided_by = %L, decided_at = now() where id = %L',
          'approved', pg_temp.id('p2'), pg_temp.id('req_Comic book'))), 'ok', 'a parent approves a request');
select is(pg_temp.next_event(pg_temp.id('req_Comic book')), 1::bigint, 'approval: exactly one row');
select ok((select kind = 'request_decided' and actor_person_id = pg_temp.id('p2') and budget_id = pg_temp.budget(pg_temp.id('kid'))
                  and before = '{"status": "pending"}'::jsonb and after ->> 'status' = 'approved'
                  and (after ->> 'decided_by')::uuid = pg_temp.id('p2') from t_last), 'approval: who, budget, old and new status');
select is(pg_temp.run_signed_in('owner', format('update steward.purchase_requests set status = %L, decided_by = %L, decided_at = now() where id = %L',
          'declined', pg_temp.id('owner'), pg_temp.id('req_Headphones'))), 'ok', 'a parent declines a request');
select is(pg_temp.next_event(pg_temp.id('req_Headphones')), 1::bigint, 'decline: exactly one row');
select is((select after ->> 'status' from t_last), 'declined', 'decline recorded');
select is(pg_temp.run_signed_in('kid', format('update steward.purchase_requests set status = %L, decided_at = now() where id = %L',
          'cancelled', pg_temp.id('req_Gum'))), 'ok', 'the child cancels a request');
select is(pg_temp.next_event(pg_temp.id('req_Gum')), 0::bigint, 'a cancel writes no row');

-- AC2 (TC-2.6-2, negative): append-only ----------------------------------------------
select throws_ok(format('update steward.audit_events set after = %L where household_id = %L', '{}', pg_temp.id('h1')),
  'P0001', 'audit_append_only', 'the database owner cannot change a history row');
select throws_ok(format('delete from steward.audit_events where household_id = %L', pg_temp.id('h1')),
  'P0001', 'audit_append_only', 'the database owner cannot delete a history row while its household exists');
select throws_ok('truncate steward.audit_events', 'P0001', 'audit_append_only', 'history cannot be truncated');
select is(pg_temp.try_role('service_role', format('update steward.audit_events set kind = %L where household_id = %L', 'role_changed', pg_temp.id('h1'))),
          'P0001', 'the service role cannot change a history row');
select is(pg_temp.try_role('service_role', format('delete from steward.audit_events where household_id = %L', pg_temp.id('h1'))),
          'P0001', 'the service role cannot delete a history row');
select is(pg_temp.try_as('owner', format('update steward.audit_events set after = %L where household_id = %L', '{}', pg_temp.id('h1'))),
          '42501', 'a signed-in owner cannot change history');
select is(pg_temp.try_as('owner', format('delete from steward.audit_events where household_id = %L', pg_temp.id('h1'))),
          '42501', 'a signed-in owner cannot delete history');
select is(pg_temp.try_as('owner', format('insert into steward.audit_events (household_id, kind, table_name, row_id, after) values (%L, %L, %L, %L, %L)',
          pg_temp.id('h1'), 'role_changed', 'people', pg_temp.id('p2'), '{}')), '42501', 'a signed-in owner cannot write history directly');
select is(pg_temp.try_role('anon', format('insert into steward.audit_events (household_id, kind, table_name, row_id, after) values (%L, %L, %L, %L, %L)',
          pg_temp.id('h1'), 'role_changed', 'people', pg_temp.id('p2'), '{}')), '42501', 'anon cannot write history');
select is(pg_temp.events('h1'), 17::bigint, 'history of household 1 is unchanged: 17 rows');

-- AC3 (TC-2.6-3): readers see only rows about budgets they can see -------------------
select is(pg_temp.count_as('owner', format('select count(*) from steward.audit_events where household_id = %L', pg_temp.id('h1'))),
          17::bigint, 'the owner sees every row of the household');
select is(pg_temp.count_as('p2', format('select count(*) from steward.audit_events where household_id = %L', pg_temp.id('h1'))),
          17::bigint, 'the second parent sees every row of the household');
select is(pg_temp.count_as('owner', format('select count(*) from steward.audit_events where budget_id = %L', pg_temp.budget(pg_temp.id('kid')))),
          9::bigint, 'the owner sees the 9 rows about the child''s budget');
select is(pg_temp.count_as('kid', 'select count(*) from steward.audit_events'),
          0::bigint, 'the child sees no history, not even about their own budget');
select is(pg_temp.count_as('kid9', 'select count(*) from steward.audit_events'),
          0::bigint, 'another child sees no history');
select is(pg_temp.count_as('uncle', 'select count(*) from steward.audit_events'),
          0::bigint, 'an other adult sees no history');
select is(pg_temp.count_as('owner2', 'select count(*) from steward.audit_events'),
          0::bigint, 'a parent of another household sees none of this household''s history');
select is(pg_temp.count_as(null, 'select count(*) from steward.audit_events', 'anon'),
          0::bigint, 'anon sees no history');
select is(pg_temp.count_as(null, 'select count(*) from steward.audit_events'),
          0::bigint, 'a signed-in caller with no person sees no history');

-- AC4 (TC-2.6-4): history goes with its household ---------------------------------
insert into t_ids values ('h3', pg_temp.make_household('Novak Test Home', 'Eva Novak'));
insert into t_ids select 'owner3', owner_person_id from steward.households where id = pg_temp.id('h3');
insert into t_ids values ('kid3', pg_temp.add_person(pg_temp.id('h3'), 'Tom Novak', 'child',
                                                     (pg_temp.today(pg_temp.id('h3')) - interval '10 years')::date));
insert into t_ids values ('kid3_acct', pg_temp.add_account(pg_temp.budget(pg_temp.id('kid3')), 'Tom wallet', true));
select is(pg_temp.try_as('owner3', format('update steward.households set parent_visibility = false where id = %L', pg_temp.id('h3'))),
          'ok', 'household 3: visibility changed');
select is(pg_temp.try_as('owner3', format(
  'insert into steward.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on) values (%L, %L, %L, 2, %L, date %L)',
  pg_temp.id('h3'), pg_temp.budget(pg_temp.id('kid3')), pg_temp.id('kid3_acct'), 'Pencils', '2026-12-07')),
  'ok', 'household 3: a parent edit in the child''s budget');
select is(pg_temp.events('h3'), 2::bigint, 'household 3 has 2 history rows');
-- The service role removes the household's rows that point at others first (DIP-S2.5 D-6;
-- S3.5 owns the real deletion), then the household itself.
select is(pg_temp.try_role('service_role', format(
  'delete from steward.transactions where household_id = %1$L; delete from steward.households where id = %1$L', pg_temp.id('h3'))),
  'ok', 'deleting household 3 succeeds');
select is((select count(*) from steward.audit_events where household_id = pg_temp.id('h3')), 0::bigint,
          'household 3''s history rows are deleted with it');
select is(pg_temp.events('h1'), 17::bigint, 'household 1''s history is untouched');

-- Negative security criterion ----------------------------------------------------------
select ok((select relrowsecurity from pg_class where oid = 'steward.audit_events'::regclass), 'row level security is on');
select is((select count(*) from pg_policies where schemaname = 'steward' and tablename = 'audit_events'), 1::bigint,
          'audit_events has exactly one policy');
select ok((select cmd = 'SELECT' and roles = '{authenticated}'::name[] from pg_policies
           where schemaname = 'steward' and tablename = 'audit_events'), 'the policy is select, to authenticated');
select ok(not has_table_privilege('authenticated', 'steward.audit_events', 'INSERT, UPDATE, DELETE, TRUNCATE')
          and not has_table_privilege('anon', 'steward.audit_events', 'INSERT, UPDATE, DELETE, TRUNCATE'),
          'anon and authenticated have no write privilege on audit_events');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private'
             and p.proname in ('guard_audit_events', 'refuse_audit_truncate', 'write_audit_event', 'audit_household_change',
                               'audit_person_change', 'audit_request_decision', 'parent_editing_child_budget', 'audit_record',
                               'audit_child_budget_edit')
             and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'))),
          0::bigint, 'anon and authenticated cannot run the new private functions');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private' and p.prosecdef
             and p.proname in ('guard_audit_events', 'refuse_audit_truncate', 'write_audit_event', 'audit_household_change',
                               'audit_person_change', 'audit_request_decision', 'parent_editing_child_budget',
                               'audit_child_budget_edit')
             and coalesce(p.proconfig, '{}') @> array['search_path=""']), 8::bigint,
          'each new security definer function has an empty search path');

select * from finish();
rollback;
