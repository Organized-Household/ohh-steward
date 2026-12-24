-- S2.3 Allowance, daily limit, purchase request and notice tables (DIP-S2.3 §6).
-- TC-2.3-1 to TC-2.3-5 and the negative security criterion. Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
-- Ages are built from each household's own today, so results do not depend on the run date.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

select plan(96);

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

create function pg_temp.personal_budget(p_person uuid) returns uuid
language sql as $$ select id from steward.budgets where owner_person_id = p_person and kind = 'personal' $$;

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

create function pg_temp.add_account(p_budget uuid, p_name text, p_opening numeric, p_main boolean,
                                    p_kind steward.balance_record_kind default 'account') returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into steward.balance_records (id, household_id, budget_id, kind, name, currency, opening_balance, is_main_spending)
    select v_id, b.household_id, b.id, p_kind, p_name, b.currency, p_opening, p_main
    from steward.budgets b where b.id = p_budget;
  return v_id;
end $$;

create function pg_temp.balance(p_record uuid) returns numeric
language sql as $$ select current_balance from steward.balance_record_totals where balance_record_id = p_record $$;

-- An expense (or income) in a child's budget by whoever is signed in; returns the stored mark.
create function pg_temp.spend(p_child text, p_account text, p_amount numeric, p_on date,
                              p_direction steward.transaction_direction default 'expense',
                              p_sent_status steward.approval_status default 'not_needed') returns steward.approval_status
language plpgsql as $$
declare
  v_status steward.approval_status;
  v_id uuid;
begin
  insert into steward.transactions (household_id, budget_id, balance_record_id, direction, amount, description,
                                   occurred_on, approval_status)
    select b.household_id, b.id, pg_temp.id(p_account), p_direction, p_amount, 'Test spend', p_on, p_sent_status
    from steward.budgets b where b.id = pg_temp.personal_budget(pg_temp.id(p_child))
    returning approval_status, id into v_status, v_id;
  insert into t_ids values ('last_tx', v_id) on conflict (name) do update set id = excluded.id;
  return v_status;
end $$;

set constraints all immediate;

-- Households: Kiritimati (UTC+14) and Pago Pago (UTC-11). Pago Pago's date is always earlier.
insert into t_ids values
  ('h1', pg_temp.make_household('Mensah Test Home', 'Ama Mensah', 'Pacific/Kiritimati')),
  ('h2', pg_temp.make_household('Lindqvist Test Home', 'Oskar Lindqvist', 'Pacific/Pago_Pago'));
insert into t_ids select 'owner', owner_person_id from steward.households where id = pg_temp.id('h1');
insert into t_ids select 'owner2', owner_person_id from steward.households where id = pg_temp.id('h2');
insert into t_ids values ('p2', pg_temp.add_person(pg_temp.id('h1'), 'Kofi Mensah', 'parent'));
-- h1 has 3 parents, as a household from before STEW-161 can (B-2 (a)). The limit trigger is off
-- only while the third parent is set up.
alter table steward.people disable trigger people_limit;
insert into t_ids values ('p3', pg_temp.add_person(pg_temp.id('h1'), 'Efua Mensah', 'parent'));
alter table steward.people enable trigger people_limit;
insert into t_ids values
  ('gone', pg_temp.add_person(pg_temp.id('h1'), 'Yaw Mensah', 'parent', null, 'removed')),
  ('kid', pg_temp.add_person(pg_temp.id('h1'), 'Abena Mensah', 'child',
                             (pg_temp.today(pg_temp.id('h1')) - interval '17 years')::date)),
  ('grad', pg_temp.add_person(pg_temp.id('h1'), 'Kwame Mensah', 'child',
                              (pg_temp.today(pg_temp.id('h1')) - interval '18 years 1 month')::date)),
  ('twin', pg_temp.add_person(pg_temp.id('h2'), 'Elsa Lindqvist', 'child',
                              (pg_temp.today(pg_temp.id('h2')) - interval '18 years')::date)),
  ('aunt', pg_temp.add_person(pg_temp.id('h2'), 'Greta Lindqvist', 'other_adult'));
insert into t_ids values
  ('kid_main', pg_temp.add_account(pg_temp.personal_budget(pg_temp.id('kid')), 'Kid Spending', 20, true)),
  ('kid_jar', pg_temp.add_account(pg_temp.personal_budget(pg_temp.id('kid')), 'Kid Jar', 0, false, 'savings')),
  ('grad_main', pg_temp.add_account(pg_temp.personal_budget(pg_temp.id('grad')), 'Grad Spending', 0, true)),
  ('owner_acct', pg_temp.add_account(pg_temp.personal_budget(pg_temp.id('owner')), 'Owner Chequing', 0, true));
insert into steward.categories (household_id, name) values (pg_temp.id('h1'), 'Treats'), (pg_temp.id('h2'), 'Books');
insert into t_ids select 'cat1', id from steward.categories where household_id = pg_temp.id('h1');
insert into t_ids select 'cat2', id from steward.categories where household_id = pg_temp.id('h2');

-- ---------------------------------------------------------------------------
-- AC1 / TC-2.3-1: allowance schedules and entries
-- ---------------------------------------------------------------------------
create function pg_temp.schedule(p_child text, p_budget_of text, p_account text, p_amount numeric,
                                 p_frequency steward.allowance_frequency, p_day int) returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into steward.allowance_schedules (id, household_id, budget_id, child_person_id, amount, frequency, day,
                                          start_date, destination_record_id)
    select v_id, b.household_id, b.id, pg_temp.id(p_child), p_amount, p_frequency, p_day,
           date '2026-12-01', pg_temp.id(p_account)
    from steward.budgets b
    where b.id = case when p_budget_of = 'household'
                      then (select id from steward.budgets where household_id = pg_temp.id('h1') and kind = 'household')
                      else pg_temp.personal_budget(pg_temp.id(p_budget_of)) end;
  return v_id;
end $$;

select has_table('steward', 'allowance_schedules', 'allowance schedules have a table');
select enum_has_labels('steward', 'allowance_frequency', array['weekly', 'every_two_weeks', 'monthly'],
                       'frequency is weekly, every two weeks or monthly');
select is((select count(*) from information_schema.columns
           where table_schema = 'steward' and table_name = 'allowance_schedules'
             and column_name in ('amount', 'frequency', 'day', 'start_date', 'destination_record_id')
             and is_nullable = 'NO'),
          5::bigint, 'amount, frequency, day, start date and destination account are required');
select lives_ok($$ insert into t_ids values ('sched', pg_temp.schedule('kid', 'kid', 'kid_main', 5, 'weekly', 3)) $$,
                'a weekly allowance on Wednesday is accepted');
select lives_ok($$ select pg_temp.schedule('kid', 'kid', 'kid_jar', 2, 'monthly', 31) $$,
                'a monthly allowance on the 31st is accepted');
select throws_ok($$ select pg_temp.schedule('kid', 'kid', 'kid_main', 5, 'weekly', 0) $$, '23514', null,
                 'day 0 is refused');
select throws_ok($$ select pg_temp.schedule('kid', 'kid', 'kid_main', 5, 'weekly', 8) $$, '23514', null,
                 'day 8 is refused for a weekly allowance');
select throws_ok($$ select pg_temp.schedule('kid', 'kid', 'kid_main', 5, 'monthly', 32) $$, '23514', null,
                 'day 32 is refused for a monthly allowance');
select throws_ok($$ select pg_temp.schedule('kid', 'kid', 'kid_main', 0, 'weekly', 1) $$, '23514', null,
                 'an allowance of zero is refused');
select throws_ok($$ select pg_temp.schedule('kid', 'kid', 'kid_main', 10000.01, 'weekly', 1) $$, '23514', null,
                 'an allowance over 10,000.00 is refused');
select throws_ok($$ select pg_temp.schedule('owner', 'owner', 'owner_acct', 5, 'weekly', 1) $$, 'P0001',
                 'child_budget_required', 'an allowance in a parent''s budget is refused');
select throws_ok($$ select pg_temp.schedule('kid', 'household', 'kid_main', 5, 'weekly', 1) $$, 'P0001',
                 'child_budget_required', 'an allowance in the household budget is refused');
select throws_ok($$ select pg_temp.schedule('grad', 'kid', 'kid_main', 5, 'weekly', 1) $$, 'P0001',
                 'child_budget_required', 'an allowance naming a child who does not own the budget is refused');
select throws_ok($$ select pg_temp.schedule('kid', 'kid', 'owner_acct', 5, 'weekly', 1) $$, '23503', null,
                 'a destination account from another budget is refused');

create function pg_temp.entry(p_due date) returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into steward.allowance_entries (id, household_id, budget_id, schedule_id, due_date, amount)
    select v_id, s.household_id, s.budget_id, s.id, p_due, s.amount
    from steward.allowance_schedules s where s.id = pg_temp.id('sched');
  return v_id;
end $$;

select lives_ok($$ insert into t_ids values ('entry', pg_temp.entry(date '2026-12-16')) $$,
                'an expected entry for a due date is accepted');
select throws_ok($$ select pg_temp.entry(date '2026-12-16') $$, '23505', null,
                 'a second entry for the same due date is refused');
select is(pg_temp.balance(pg_temp.id('kid_main')), 20.00::numeric, 'an expected entry counts in no balance');
select throws_ok(
  format($$ update steward.allowance_entries set status = 'received' where id = %L $$, pg_temp.id('entry')),
  '23514', null, 'an entry cannot be received without its income transaction');

create function pg_temp.receive(p_entry uuid) returns void
language plpgsql as $$
declare
  v_tx uuid;
begin
  perform pg_temp.sign_in_as(pg_temp.id('owner'));
  insert into steward.transactions (household_id, budget_id, balance_record_id, direction, amount, description,
                                   occurred_on, source)
    select e.household_id, e.budget_id, pg_temp.id('kid_main'), 'income', 5, 'Allowance', e.due_date, 'allowance'
    from steward.allowance_entries e where e.id = p_entry
    returning id into v_tx;
  update steward.allowance_entries
    set status = 'received', received_transaction_id = v_tx, received_by = pg_temp.id('owner')
    where id = p_entry;
  perform pg_temp.sign_out();
end $$;
select lives_ok($$ select pg_temp.receive(pg_temp.id('entry')) $$,
                'an entry is received with its income transaction in the same budget');
select is(pg_temp.balance(pg_temp.id('kid_main')), 25.00::numeric, 'once received, the income counts once');

select pg_temp.sign_in_as(pg_temp.id('owner'));
insert into steward.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on)
  values (pg_temp.id('h1'), pg_temp.personal_budget(pg_temp.id('owner')), pg_temp.id('owner_acct'), 3, 'Coffee',
          pg_temp.today(pg_temp.id('h1')));
insert into t_ids select 'owner_tx', id from steward.transactions where description = 'Coffee';
select pg_temp.sign_out();
insert into t_ids values ('entry2', pg_temp.entry(date '2026-12-23'));
select throws_ok(
  format($$ update steward.allowance_entries set status = 'received', received_transaction_id = %L where id = %L $$,
         pg_temp.id('owner_tx'), pg_temp.id('entry2')),
  '23503', null, 'an entry cannot link a transaction from another budget');

-- ---------------------------------------------------------------------------
-- AC2 / TC-2.3-2: daily limits
-- ---------------------------------------------------------------------------
create function pg_temp.set_limit(p_person text, p_amount text) returns void
language plpgsql as $$
begin
  insert into steward.daily_limits (household_id, child_person_id, amount)
    select household_id, id, p_amount::numeric from steward.people where id = pg_temp.id(p_person);
end $$;

select lives_ok($$ select pg_temp.set_limit('kid', '10.00') $$, 'a daily limit for a child under 18 is accepted');
select throws_ok($$ select pg_temp.set_limit('kid', '12.00') $$, '23505', null, 'a child has at most one daily limit');
select throws_ok($$ select pg_temp.set_limit('owner', '10.00') $$, 'P0001', 'minor_required',
                 'a daily limit for a parent is refused');
select throws_ok($$ select pg_temp.set_limit('aunt', '10.00') $$, 'P0001', 'minor_required',
                 'a daily limit for an other adult is refused');
select throws_ok($$ select pg_temp.set_limit('grad', '10.00') $$, 'P0001', 'minor_required',
                 'a daily limit for a child past their 18th birthday month is refused');
select lives_ok($$ select pg_temp.set_limit('twin', '10.00') $$,
                'a child in their 18th birthday month is still under 18');
select throws_ok(
  format($$ update steward.daily_limits set amount = 0 where child_person_id = %L $$, pg_temp.id('kid')),
  '23514', null, 'a daily limit of zero is refused');
select throws_ok(
  format($$ update steward.daily_limits set amount = -1 where child_person_id = %L $$, pg_temp.id('kid')),
  '23514', null, 'a negative daily limit is refused');
select throws_ok(
  format($$ update steward.daily_limits set amount = 10000.01 where child_person_id = %L $$, pg_temp.id('kid')),
  '23514', null, 'a daily limit over 10,000.00 is refused');
select ok(not private.is_minor(gen_random_uuid()), 'an unknown person is not a minor');
select ok(private.is_minor(pg_temp.id('twin')) and not private.is_minor(pg_temp.id('grad'))
          and not private.is_minor(pg_temp.id('aunt')),
          'a child counts as 18 from the 1st of the month after their 18th birthday month');

-- ---------------------------------------------------------------------------
-- AC3 / TC-2.3-3: purchase requests, the daily-limit mark and the system path
-- ---------------------------------------------------------------------------
create function pg_temp.request(p_child text, p_account uuid, p_category uuid default null,
                                p_status steward.purchase_request_status default 'pending',
                                p_decided_by uuid default null, p_decided_at timestamptz default null) returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into steward.purchase_requests (id, household_id, budget_id, child_person_id, amount, description,
                                        category_id, balance_record_id, status, decided_by, decided_at)
    select v_id, p.household_id, pg_temp.personal_budget(p.id), p.id, 4.50, 'Comic book',
           p_category, p_account, p_status, p_decided_by, p_decided_at
    from steward.people p where p.id = pg_temp.id(p_child);
  return v_id;
end $$;

select enum_has_labels('steward', 'purchase_request_status', array['pending', 'approved', 'declined', 'cancelled'],
                       'request status is pending, approved, declined or cancelled');
select lives_ok($$ insert into t_ids values ('req', pg_temp.request('kid', null)) $$,
                'a request with no account is accepted');
select is((select balance_record_id from steward.purchase_requests where id = pg_temp.id('req')), pg_temp.id('kid_main'),
          'its account defaults to the child''s main spending account');
select is((select status::text from steward.purchase_requests where id = pg_temp.id('req')), 'pending',
          'a new request is pending');
select throws_ok($$ select pg_temp.request('twin', null) $$, 'P0001', 'account_required',
                 'with no main spending account and none chosen, the request is refused');
select lives_ok($$ select pg_temp.request('kid', pg_temp.id('kid_jar'), pg_temp.id('cat1')) $$,
                'a request with a chosen account and a category of the household is accepted');
select throws_ok($$ select pg_temp.request('kid', pg_temp.id('kid_jar'), pg_temp.id('cat2')) $$, '23503', null,
                 'a category of another household is refused');
select throws_ok($$ select pg_temp.request('grad', pg_temp.id('grad_main')) $$, 'P0001', 'minor_required',
                 'a request for a child past their 18th birthday month is refused');
select throws_ok($$ select pg_temp.request('kid', null, null, 'pending', null, now()) $$, '23514', null,
                 'a pending request cannot have a decision time');
select throws_ok($$ select pg_temp.request('kid', null, null, 'approved', pg_temp.id('owner'), null) $$, '23514', null,
                 'an approved request needs a decision time');
select lives_ok($$ insert into t_ids values ('req_ok', pg_temp.request('kid', null, null, 'approved', pg_temp.id('owner'), now())) $$,
                'an approved request with who and when is accepted');

-- Daily limit of 10.00; the child is signed in; today is the household's today.
create temporary table t_days as
  select pg_temp.today(pg_temp.id('h1')) as k_today, pg_temp.today(pg_temp.id('h2')) as p_today;
create function pg_temp.k_today() returns date language sql as $$ select k_today from t_days $$;
create function pg_temp.p_today() returns date language sql as $$ select p_today from t_days $$;

select pg_temp.sign_in_as(pg_temp.id('kid'));
select is(pg_temp.spend('kid', 'kid_main', 6, pg_temp.k_today()), 'not_needed', 'a 6.00 expense under the limit is not marked');
insert into t_ids select 'tx6', id from t_ids where name = 'last_tx';
select is(pg_temp.spend('kid', 'kid_main', 4, pg_temp.k_today()), 'not_needed', 'reaching the limit exactly is not marked');
select is(pg_temp.spend('kid', 'kid_main', 0.01, pg_temp.k_today()), 'not_approved', 'one cent over the limit is marked not approved');
update steward.transactions set deleted_at = now() where id = pg_temp.id('tx6');
select is(pg_temp.spend('kid', 'kid_main', 5, pg_temp.k_today()), 'not_needed', 'a deleted expense is not counted');
select is(pg_temp.spend('kid', 'kid_main', 10, pg_temp.k_today() - 1), 'not_needed', 'a back-dated expense counts against its own day');
select is(pg_temp.spend('kid', 'kid_main', 0.5, pg_temp.k_today() - 1), 'not_approved', 'and that day''s limit applies to it');
select is(pg_temp.spend('kid', 'kid_main', 0.99, pg_temp.k_today()), 'not_needed', 'yesterday''s spending does not count today');
select is(pg_temp.spend('kid', 'kid_main', 2, pg_temp.k_today() + 1), 'not_approved',
          'with 10.00 spent today, a future-dated expense counts against today');

select pg_temp.sign_in_as(pg_temp.id('twin'));
insert into t_ids values ('twin_acct', pg_temp.add_account(pg_temp.personal_budget(pg_temp.id('twin')), 'Twin Wallet', 0, false));
select is(pg_temp.spend('twin', 'twin_acct', 9, pg_temp.p_today() + 1), 'not_needed', 'a future-dated expense under the limit is not marked');
select is(pg_temp.spend('twin', 'twin_acct', 2, pg_temp.p_today()), 'not_approved',
          'expenses dated later count in today''s total');

select pg_temp.sign_in_as(pg_temp.id('owner'));
select is(pg_temp.spend('kid', 'kid_main', 50, pg_temp.k_today()), 'not_needed', 'a parent''s expense in the child''s budget is never marked');
select pg_temp.sign_in_as(pg_temp.id('kid'));
select is(pg_temp.spend('kid', 'kid_main', 50, pg_temp.k_today(), 'income'), 'not_needed', 'income is never marked');
select is(pg_temp.spend('kid', 'kid_main', 1, pg_temp.k_today(), 'expense', 'approved'), 'not_approved',
          'a status sent by the app is replaced by the database''s');
select is(pg_temp.spend('kid', 'kid_main', 2, pg_temp.k_today(), 'income', 'approved'), 'not_needed',
          'a status sent by the app is ignored when no limit applies');

select is(pg_temp.spend('kid', 'kid_main', 3, pg_temp.k_today() - 3), 'not_needed', 'a small expense three days ago is not marked');
create function pg_temp.edit_amount(p_amount numeric) returns steward.approval_status
language plpgsql as $$
declare
  v_status steward.approval_status;
begin
  update steward.transactions set amount = p_amount where id = pg_temp.id('last_tx') returning approval_status into v_status;
  return v_status;
end $$;
select is(pg_temp.edit_amount(12), 'not_approved', 'the child editing it over the limit marks it');
select is(pg_temp.edit_amount(3), 'not_approved', 'editing it back down keeps the mark');

select throws_ok(
  format($$ insert into steward.transactions (household_id, budget_id, balance_record_id, direction, amount, description, occurred_on, source)
            values (%L, %L, %L, 'expense', 1, 'Sneaky', %L, 'allowance') $$,
         pg_temp.id('h1'), pg_temp.personal_budget(pg_temp.id('kid')), pg_temp.id('kid_main'), pg_temp.k_today()),
  '23514', null, 'an expense cannot be filed as allowance');

select pg_temp.sign_in_as(pg_temp.id('owner'));
create function pg_temp.request_expense(p_request uuid) returns steward.approval_status
language plpgsql as $$
declare
  v_status steward.approval_status;
begin
  insert into steward.transactions (household_id, budget_id, balance_record_id, direction, amount, description,
                                   occurred_on, source, purchase_request_id)
    select r.household_id, r.budget_id, r.balance_record_id, 'expense', r.amount, r.description,
           pg_temp.k_today(), 'request', r.id
    from steward.purchase_requests r where r.id = p_request
    returning approval_status into v_status;
  return v_status;
end $$;
select throws_ok($$ select pg_temp.request_expense(pg_temp.id('req')) $$, 'P0001', 'request_not_approved',
                 'a pending request cannot become an expense');
select is(pg_temp.request_expense(pg_temp.id('req_ok')), 'approved', 'an approved request becomes an approved expense');
select throws_ok($$ select pg_temp.request_expense(pg_temp.id('req_ok')) $$, '23505', null,
                 'a request becomes an expense only once');
select throws_ok(
  format($$ update steward.transactions set source = 'system' where id = %L $$, pg_temp.id('owner_tx')),
  'P0001', 'source_change_not_allowed', 'a transaction''s source cannot change');

-- The named system path (DIP-S2.3 D-9).
select pg_temp.sign_in_as(pg_temp.id('kid'));
select throws_ok(
  format($$ insert into steward.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on, source)
            values (%L, %L, %L, 1, 'Not system', %L, 'system') $$,
         pg_temp.id('h1'), pg_temp.personal_budget(pg_temp.id('kid')), pg_temp.id('kid_main'), pg_temp.k_today()),
  'P0001', 'system_source_not_allowed', 'a signed-in person cannot write a system transaction');
select pg_temp.sign_out();
create temporary table t_sys as
  select format($$ insert into steward.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on, source)
                   values (%L, %L, %L, 1, %L, %L, %L) $$,
                pg_temp.id('h1'), pg_temp.personal_budget(pg_temp.id('owner')), pg_temp.id('owner_acct'),
                'System row', pg_temp.k_today(), 'system') as sys_sql,
         format($$ insert into steward.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on, source)
                   values (%L, %L, %L, 1, %L, %L, %L) $$,
                pg_temp.id('h1'), pg_temp.personal_budget(pg_temp.id('owner')), pg_temp.id('owner_acct'),
                'Manual row', pg_temp.k_today(), 'manual') as manual_sql;
create temporary table t_sql (k text primary key, q text);
insert into t_sql select 'sys', sys_sql from t_sys union all select 'manual', manual_sql from t_sys;
grant select on t_sql to service_role;
set local role service_role;
select lives_ok((select q from t_sql where k = 'sys'), 'the service role can write a system transaction with no person');
select throws_ok((select q from t_sql where k = 'manual'), 'P0001', 'person_required',
                 'the service role still needs a person for any other source');
reset role;
select ok((select created_by is null and updated_by is null and approval_status = 'not_needed'
           from steward.transactions where description = 'System row'),
          'a system transaction has no added-by person and needs no approval');

-- After the month after the 18th birthday month the stored limit stays but no longer applies.
update steward.people set birth_month = date_trunc('month', pg_temp.k_today() - interval '18 years 1 month')::date where id = pg_temp.id('kid');
select ok(exists (select 1 from steward.daily_limits where child_person_id = pg_temp.id('kid')),
          'the limit stays stored after the 18th birthday');
select pg_temp.sign_in_as(pg_temp.id('kid'));
select is(pg_temp.spend('kid', 'kid_main', 50, pg_temp.k_today()), 'not_needed', 'and it no longer applies');
select pg_temp.sign_out();

-- ---------------------------------------------------------------------------
-- AC4 / TC-2.3-4: visibility notices
-- ---------------------------------------------------------------------------
-- Every notice but S7.3's over_daily_limit ones, which the over-limit expenses above now also leave.
create function pg_temp.notices(p_household uuid) returns bigint
language sql as $$ select count(*) from steward.notices where household_id = p_household and kind <> 'over_daily_limit' $$;

select pg_temp.sign_in_as(pg_temp.id('owner'));
update steward.households set parent_visibility = false where id = pg_temp.id('h1');
select is(pg_temp.notices(pg_temp.id('h1')), 2::bigint, 'turning visibility off leaves one notice for each other active parent');
select ok((select array_agg(recipient_person_id order by recipient_person_id) from steward.notices
           where household_id = pg_temp.id('h1') and kind <> 'over_daily_limit')
          = (select array_agg(id order by id) from t_ids where name in ('p2', 'p3')),
          'the notices are for the two other parents, not the owner, the removed parent or a child');
select ok((select bool_and(kind = 'visibility_changed'
                           and payload ->> 'changed_by' = pg_temp.id('owner')::text
                           and payload -> 'old' = 'true'::jsonb
                           and payload -> 'new' = 'false'::jsonb
                           and created_at is not null)
           from steward.notices where household_id = pg_temp.id('h1') and kind <> 'over_daily_limit'),
          'each notice holds who, when, the old and the new value');
update steward.households set parent_visibility = false where id = pg_temp.id('h1');
select is(pg_temp.notices(pg_temp.id('h1')), 2::bigint, 'saving the same value leaves no notice');
select pg_temp.sign_out();
update steward.households set parent_visibility = true where id = pg_temp.id('h1');
select is((select count(*) from steward.notices
           where household_id = pg_temp.id('h1') and payload -> 'changed_by' = 'null'::jsonb),
          3::bigint, 'a change with no signed-in person notifies every active parent, with no changer');
select throws_ok(
  format($$ insert into steward.notices (household_id, recipient_person_id, kind, payload)
            values (%L, %L, 'visibility_changed', '{"changed_by": null, "old": true, "new": false, "extra": 1}') $$,
         pg_temp.id('h1'), pg_temp.id('p2')),
  '23514', null, 'a notice payload with an extra key is refused');
select throws_ok(
  format($$ insert into steward.notices (household_id, recipient_person_id, kind, payload)
            values (%L, %L, 'visibility_changed', '{"changed_by": null, "old": "yes", "new": false}') $$,
         pg_temp.id('h1'), pg_temp.id('p2')),
  '23514', null, 'a notice payload with a text old value is refused');

-- ---------------------------------------------------------------------------
-- AC5 / TC-2.3-5: request amounts and text
-- ---------------------------------------------------------------------------
create function pg_temp.req(p_amount text, p_description text, p_reason text default null) returns void
language plpgsql as $$
begin
  insert into steward.purchase_requests (household_id, budget_id, child_person_id, amount, description, reason,
                                        balance_record_id)
    values (pg_temp.id('h2'), pg_temp.personal_budget(pg_temp.id('twin')), pg_temp.id('twin'),
            p_amount::numeric, p_description, p_reason, pg_temp.id('twin_acct'));
end $$;
select throws_ok($$ select pg_temp.req(null, 'Stickers') $$, '23502', null, 'a request with no amount is refused');
select throws_ok($$ select pg_temp.req('0', 'Stickers') $$, '23514', null, 'a request of zero is refused');
select throws_ok($$ select pg_temp.req('-5', 'Stickers') $$, '23514', null, 'a negative request is refused');
select throws_ok($$ select pg_temp.req('1000000.01', 'Stickers') $$, '23514', null, 'a request over 1,000,000.00 is refused');
select throws_ok($$ select pg_temp.req('abc', 'Stickers') $$, '22P02', null, 'a request amount that is not a number is refused');
select throws_ok($$ select pg_temp.req('3', null) $$, '23502', null, 'a request with no description is refused');
select throws_ok($$ select pg_temp.req('3', '') $$, '23514', null, 'an empty description is refused');
select throws_ok($$ select pg_temp.req('3', '   ') $$, '23514', null, 'a blank description is refused');
select throws_ok($$ select pg_temp.req('3', repeat('a', 201)) $$, '23514', null, 'a 201-character description is refused');
select throws_ok($$ select pg_temp.req('3', 'Stickers', '') $$, '23514', null, 'an empty reason is refused');
select throws_ok($$ select pg_temp.req('3', 'Stickers', repeat('b', 201)) $$, '23514', null, 'a 201-character reason is refused');
select lives_ok($$ select pg_temp.req('12.34', repeat('c', 200)) $$, 'a 200-character description and a two-decimal amount are accepted');

-- ---------------------------------------------------------------------------
-- Negative security criterion
-- ---------------------------------------------------------------------------
select pg_temp.sign_out();
select ok((select bool_and(c.relrowsecurity) from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'steward'
             and c.relname in ('allowance_schedules', 'allowance_entries', 'daily_limits', 'purchase_requests', 'notices')),
          'row level security is on for all five tables');

create function pg_temp.visible_rows() returns bigint
language sql as $$
  select (select count(*) from steward.allowance_schedules) + (select count(*) from steward.allowance_entries)
       + (select count(*) from steward.daily_limits) + (select count(*) from steward.purchase_requests)
       + (select count(*) from steward.notices)
$$;
grant execute on function pg_temp.visible_rows() to anon, authenticated;
set local role anon;
select is(pg_temp.visible_rows(), 0::bigint, 'anonymous callers see no teaching rows');
reset role;
set local role authenticated;
select is(pg_temp.visible_rows(), 0::bigint, 'signed-in callers see no teaching rows before S2.4');
reset role;

-- Signed in as a real member with valid rows, so only row level security can refuse the insert.
insert into t_sql values
  ('rls_req', format($$ insert into steward.purchase_requests (household_id, budget_id, child_person_id, amount, description, balance_record_id)
                        values (%L, %L, %L, 2, 'Before S2.4', %L) $$,
                     pg_temp.id('h2'), pg_temp.personal_budget(pg_temp.id('twin')), pg_temp.id('twin'), pg_temp.id('twin_acct')));
grant select on t_sql to authenticated;
select pg_temp.sign_in_as(pg_temp.id('owner2'));
set local role authenticated;
select throws_ok((select q from t_sql where k = 'rls_req'), '42501', null,
                 'a signed-in member cannot insert purchase requests before S2.4');
reset role;
select pg_temp.sign_out();

select ok(not exists (
            select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'private'
              and p.proname in ('is_minor', 'require_child_budget', 'check_allowance_schedule', 'check_daily_limit',
                                'check_purchase_request', 'set_transaction_approval', 'set_transaction_people',
                                'notify_visibility_change')
              and (has_function_privilege('anon', p.oid, 'execute')
                   or has_function_privilege('authenticated', p.oid, 'execute'))),
          'client roles cannot run the new or replaced private functions');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private'
             and p.proname in ('is_minor', 'require_child_budget', 'check_allowance_schedule', 'check_daily_limit',
                               'check_purchase_request', 'set_transaction_approval', 'set_transaction_people',
                               'notify_visibility_change')
             and p.prosecdef
             and p.proconfig @> array['search_path=""']),
          8::bigint, 'each new or replaced definer function has an empty search path');

select * from finish();
rollback;
