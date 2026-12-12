-- S2.2 Budgets, periods, categories, accounts, goals and transactions tables (DIP-S2.2 §6).
-- TC-2.2-1 to TC-2.2-5 and the negative security criterion. Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(85);

-- Helpers ---------------------------------------------------------------------------
create function pg_temp.make_household(p_name text, p_owner_name text) returns uuid
language plpgsql as $$
declare
  v_household uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
begin
  set constraints all deferred;
  insert into public.households (id, name, owner_person_id, time_zone)
    values (v_household, p_name, v_owner, 'America/Toronto');
  insert into public.people (id, household_id, display_name, role, sign_in_type)
    values (v_owner, v_household, p_owner_name, 'parent', 'email');
  set constraints all immediate;
  return v_household;
end $$;

create function pg_temp.add_person(p_household uuid, p_name text, p_role public.person_role default 'other_adult',
                                   p_status public.person_status default 'active') returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into public.people (id, household_id, display_name, role, sign_in_type, status, birth_date)
    values (v_id, p_household, p_name, p_role, 'none', p_status,
            case when p_role = 'child' then date '2015-06-01' end);
  return v_id;
end $$;

create function pg_temp.owner_of(p_household uuid) returns uuid
language sql as $$ select owner_person_id from public.households where id = p_household $$;

create function pg_temp.personal_budget(p_person uuid) returns uuid
language sql as $$ select id from public.budgets where owner_person_id = p_person and kind = 'personal' $$;

create function pg_temp.household_budget(p_household uuid) returns uuid
language sql as $$ select id from public.budgets where household_id = p_household and kind = 'household' $$;

create function pg_temp.live_budgets(p_household uuid) returns bigint
language sql as $$
  select count(*) from public.budgets
  where household_id = p_household and archived_at is null and deleted_at is null
$$;

-- Links an invented Auth user to a person and makes them the caller (how auth.uid() reads it).
create function pg_temp.sign_in_as(p_person uuid) returns void
language plpgsql as $$
declare
  v_user uuid;
begin
  select auth_user_id into v_user from public.people where id = p_person;
  if v_user is null then
    v_user := gen_random_uuid();
    insert into auth.users (id, aud, role, email)
      values (v_user, 'authenticated', 'authenticated', v_user::text || '@example.invalid');
    update public.people set auth_user_id = v_user where id = p_person;
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
end $$;

create function pg_temp.sign_out() returns void
language sql as $$ select set_config('request.jwt.claims', '', true) $$;

create function pg_temp.add_account(p_budget uuid, p_name text, p_opening numeric default 0) returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into public.balance_records (id, household_id, budget_id, kind, name, currency, opening_balance)
    select v_id, b.household_id, b.id, 'account', p_name, b.currency, p_opening
    from public.budgets b where b.id = p_budget;
  return v_id;
end $$;

set constraints all immediate;

-- ---------------------------------------------------------------------------
-- AC1 / TC-2.2-1: budgets
-- ---------------------------------------------------------------------------
create temporary table t_h as select pg_temp.make_household('Okafor Test Home', 'Ada Okafor') as id;
create temporary table t_ids (name text primary key, id uuid);
insert into t_ids select 'h', id from t_h;
insert into t_ids values ('owner', pg_temp.owner_of((select id from t_h)));

select is((select count(*) from public.budgets where owner_person_id = (select id from t_ids where name = 'owner')),
          1::bigint, 'a new person gets exactly one personal budget');
select is((select name || '/' || currency from public.budgets
           where id = pg_temp.personal_budget((select id from t_ids where name = 'owner'))),
          'Ada Okafor/CAD', 'the personal budget is named for the person and starts in CAD');
select is((select count(*) from public.budgets where household_id = (select id from t_h) and kind = 'household'),
          1::bigint, 'a new household gets exactly one household budget');
select ok((select owner_person_id is null from public.budgets
           where id = pg_temp.household_budget((select id from t_h))), 'the household budget has no owner');

select throws_ok(
  format($$ insert into public.budgets (household_id, kind, owner_person_id, name) values (%L, 'personal', %L, 'Second') $$,
         (select id from t_h), (select id from t_ids where name = 'owner')),
  '23505', null, 'a second personal budget for a person is refused');
select throws_ok(
  format($$ insert into public.budgets (household_id, kind, name) values (%L, 'household', 'Second household') $$,
         (select id from t_h)),
  '23505', null, 'a second household budget is refused');
select throws_ok(
  format($$ insert into public.budgets (household_id, kind, name) values (%L, 'personal', 'No owner') $$,
         (select id from t_h)),
  '23514', null, 'a personal budget without an owner is refused');
select throws_ok(
  format($$ insert into public.budgets (household_id, kind, owner_person_id, name) values (%L, 'household', %L, 'Owned') $$,
         (select id from t_h), (select id from t_ids where name = 'owner')),
  '23514', null, 'a household budget with an owner is refused');

-- Fill the household: owner + 4 = 5 people, + household budget = 6 live budgets.
insert into t_ids values
  ('p2', pg_temp.add_person((select id from t_h), 'Bea Okafor', 'parent')),
  ('p3', pg_temp.add_person((select id from t_h), 'Cal Okafor', 'child')),
  ('p4', pg_temp.add_person((select id from t_h), 'Dee Okafor', 'child')),
  ('p5', pg_temp.add_person((select id from t_h), 'Eli Okafor'));
select is(pg_temp.live_budgets((select id from t_h)), 6::bigint, 'with 5 active people there are 6 live budgets');

-- A removed person joins with an archived budget, which cannot be brought back while 6 are live.
insert into t_ids values ('gone', pg_temp.add_person((select id from t_h), 'Fay Okafor', 'other_adult', 'removed'));
select ok((select archived_at is not null from public.budgets
           where id = pg_temp.personal_budget((select id from t_ids where name = 'gone'))),
          'a person added as removed gets an archived budget');
select throws_ok(
  format($$ update public.budgets set archived_at = null where id = %L $$,
         pg_temp.personal_budget((select id from t_ids where name = 'gone'))),
  'P0001', 'limit_reached', 'a 7th live budget is refused');
select is(pg_temp.live_budgets((select id from t_h)), 6::bigint, 'still 6 live budgets');

-- The budget follows its person out and back in.
update public.people set status = 'removed' where id = (select id from t_ids where name = 'p5');
select ok((select archived_at is not null from public.budgets
           where id = pg_temp.personal_budget((select id from t_ids where name = 'p5'))),
          'removing a person archives their budget');
insert into t_ids values ('p6', pg_temp.add_person((select id from t_h), 'Gus Okafor'));
select is(pg_temp.live_budgets((select id from t_h)), 6::bigint,
          'after a removal a new person can join and the household has 6 live budgets again');
update public.people set status = 'archived' where id = (select id from t_ids where name = 'p6');
select ok((select archived_at is not null from public.budgets
           where id = pg_temp.personal_budget((select id from t_ids where name = 'p6'))),
          'archiving a person archives their budget');
update public.people set status = 'active' where id = (select id from t_ids where name = 'p6');
select ok((select archived_at is null from public.budgets
           where id = pg_temp.personal_budget((select id from t_ids where name = 'p6'))),
          'bringing a person back brings their budget back');
update public.people set deleted_at = now() where id = (select id from t_ids where name = 'p4');
select ok((select archived_at is not null from public.budgets
           where id = pg_temp.personal_budget((select id from t_ids where name = 'p4'))),
          'soft deleting a person archives their budget');

-- Fixed fields and the delete guard.
select throws_ok(
  format($$ update public.budgets set kind = 'household', owner_person_id = null where id = %L $$,
         pg_temp.personal_budget((select id from t_ids where name = 'p2'))),
  'P0001', 'budget_change_not_allowed', 'a budget''s kind and owner cannot change');
select throws_ok(
  format($$ update public.budgets set owner_person_id = %L where id = %L $$,
         (select id from t_ids where name = 'gone'), pg_temp.personal_budget((select id from t_ids where name = 'p2'))),
  'P0001', 'budget_change_not_allowed', 'a personal budget cannot be given to someone else');
select throws_ok(
  format($$ delete from public.budgets where id = %L $$, pg_temp.personal_budget((select id from t_ids where name = 'p2'))),
  'P0001', 'budget_delete_not_allowed', 'a budget cannot be deleted on its own');
select throws_ok(
  format($$ delete from public.budgets where id = %L $$, pg_temp.household_budget((select id from t_h))),
  'P0001', 'budget_delete_not_allowed', 'the household budget cannot be deleted on its own');
delete from public.people where id = (select id from t_ids where name = 'gone');
select is((select count(*) from public.budgets where owner_person_id = (select id from t_ids where name = 'gone')),
          0::bigint, 'deleting a person deletes their budget');

-- A second household, used for cross-household checks and deleted at the end of AC1.
create temporary table t_h2 as select pg_temp.make_household('Lund Test Home', 'Ivo Lund') as id;
select lives_ok(format($$ delete from public.households where id = %L $$, (select id from t_h2)),
                'a household can still be deleted');
select is((select count(*) from public.budgets where household_id = (select id from t_h2)), 0::bigint,
          'deleting a household deletes all its budgets');
create temporary table t_h3 as select pg_temp.make_household('Moreau Test Home', 'Jo Moreau') as id;

-- ---------------------------------------------------------------------------
-- AC2 / TC-2.2-2: balance records
-- ---------------------------------------------------------------------------
select enum_has_labels('public', 'balance_record_kind', array['account', 'savings', 'goal'],
                       'balance records are accounts, savings or savings goals');
insert into t_ids values ('b_owner', pg_temp.personal_budget((select id from t_ids where name = 'owner')));
insert into t_ids values ('acct', pg_temp.add_account((select id from t_ids where name = 'b_owner'), 'Everyday', 0));
select is((select opening_balance from public.balance_records where id = (select id from t_ids where name = 'acct')),
          0.00::numeric(12,2), 'a new account can open at zero');
select is((select current_balance from public.balance_record_totals
           where balance_record_id = (select id from t_ids where name = 'acct')),
          0.00::numeric, 'a new account''s current balance is its opening balance');

create function pg_temp.add_record(p_kind text, p_target numeric, p_date date) returns void
language plpgsql as $$
begin
  insert into public.balance_records (household_id, budget_id, kind, name, currency, target_amount, target_date)
    select b.household_id, b.id, p_kind::public.balance_record_kind, 'Record', b.currency, p_target, p_date
    from public.budgets b where b.id = (select id from t_ids where name = 'b_owner');
end $$;
select throws_ok($$ select pg_temp.add_record('goal', null, null) $$, '23514', null,
                 'a savings goal without a target is refused');
select throws_ok($$ select pg_temp.add_record('account', 500, null) $$, '23514', null,
                 'an account with a target is refused');
select throws_ok($$ select pg_temp.add_record('savings', null, date '2027-06-30') $$, '23514', null,
                 'a target date on plain savings is refused');
select lives_ok($$ select pg_temp.add_record('goal', 800, null) $$, 'a savings goal with a target and no date is accepted');
select lives_ok($$ select pg_temp.add_record('goal', 800, date '2027-06-30') $$, 'a savings goal with a target date is accepted');

select throws_ok(
  format($$ insert into public.balance_records (household_id, budget_id, kind, name) values (%L, %L, 'account', 'No currency') $$,
         (select id from t_h), (select id from t_ids where name = 'b_owner')),
  '23502', null, 'a balance record needs a currency');
select throws_ok(
  format($$ insert into public.balance_records (household_id, budget_id, kind, name, currency) values (%L, %L, 'account', 'US account', 'USD') $$,
         (select id from t_h), (select id from t_ids where name = 'b_owner')),
  '23503', null, 'a balance record in another currency is refused');
select throws_ok(
  format($$ update public.budgets set currency = 'USD' where id = %L $$, (select id from t_ids where name = 'b_owner')),
  '23503', null, 'a budget''s currency cannot change while it has accounts');
select lives_ok(
  format($$ update public.budgets set currency = 'EUR' where id = %L $$,
         pg_temp.personal_budget((select id from t_ids where name = 'p2'))),
  'a budget with no accounts can change currency');

update public.balance_records set is_main_spending = true where id = (select id from t_ids where name = 'acct');
select throws_ok(
  format($$ insert into public.balance_records (household_id, budget_id, kind, name, currency, is_main_spending)
            values (%L, %L, 'account', 'Second main', 'CAD', true) $$,
         (select id from t_h), (select id from t_ids where name = 'b_owner')),
  '23505', null, 'a budget has at most one main spending account');
select throws_ok(
  format($$ insert into public.balance_records (household_id, budget_id, kind, name, currency, is_main_spending)
            values (%L, %L, 'savings', 'Savings main', 'CAD', true) $$,
         (select id from t_h), pg_temp.personal_budget((select id from t_ids where name = 'p3'))),
  '23514', null, 'only an account can be the main spending account');

-- ---------------------------------------------------------------------------
-- AC3 / TC-2.2-3: transactions
-- ---------------------------------------------------------------------------
select col_not_null('public', 'transactions', 'description', 'a transaction needs a description');
select col_not_null('public', 'transactions', 'amount', 'a transaction needs an amount');
select col_not_null('public', 'transactions', 'direction', 'a transaction needs a direction');
select col_not_null('public', 'transactions', 'occurred_on', 'a transaction needs a date');
select col_not_null('public', 'transactions', 'balance_record_id', 'a transaction belongs to a balance record');
select col_is_null('public', 'transactions', 'category_id', 'the category is optional');
select col_default_is('public', 'transactions', 'direction', 'expense'::text, 'direction defaults to expense');

insert into public.categories (household_id, name) values ((select id from t_h), 'Groceries');
insert into t_ids select 'groceries', id from public.categories where household_id = (select id from t_h) and name = 'Groceries';

-- Signed in as the owner; the client tries to send someone else as created_by.
select pg_temp.sign_in_as((select id from t_ids where name = 'owner'));
insert into public.transactions (household_id, budget_id, balance_record_id, category_id, amount, description,
                                 occurred_on, created_by, updated_by)
  values ((select id from t_h), (select id from t_ids where name = 'b_owner'), (select id from t_ids where name = 'acct'),
          (select id from t_ids where name = 'groceries'), 42.50, 'Weekly shop', date '2026-12-12',
          (select id from t_ids where name = 'p2'), (select id from t_ids where name = 'p2'));
insert into t_ids select 'tx1', id from public.transactions where description = 'Weekly shop';
select is((select direction::text from public.transactions where id = (select id from t_ids where name = 'tx1')),
          'expense', 'a transaction saved without a direction is an expense');
select is((select created_by from public.transactions where id = (select id from t_ids where name = 'tx1')),
          (select id from t_ids where name = 'owner'), 'created_by is the signed-in person, not what the client sent');
select is((select updated_by from public.transactions where id = (select id from t_ids where name = 'tx1')),
          (select id from t_ids where name = 'owner'), 'updated_by is the signed-in person on insert');

-- Another parent changes it.
select pg_temp.sign_in_as((select id from t_ids where name = 'p2'));
update public.transactions set amount = 45.00 where id = (select id from t_ids where name = 'tx1');
select is((select updated_by from public.transactions where id = (select id from t_ids where name = 'tx1')),
          (select id from t_ids where name = 'p2'), 'updated_by becomes the person who changed it');
select is((select created_by from public.transactions where id = (select id from t_ids where name = 'tx1')),
          (select id from t_ids where name = 'owner'), 'created_by stays the person who added it');
update public.transactions set created_by = (select id from t_ids where name = 'p2')
  where id = (select id from t_ids where name = 'tx1');
select is((select created_by from public.transactions where id = (select id from t_ids where name = 'tx1')),
          (select id from t_ids where name = 'owner'), 'created_by cannot be rewritten by an update');

-- No signed-in person, or one from another household.
create function pg_temp.insert_tx(p_description text) returns void
language plpgsql as $$
begin
  insert into public.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on)
    values ((select id from t_h), (select id from t_ids where name = 'b_owner'), (select id from t_ids where name = 'acct'),
            10, p_description, date '2026-12-12');
end $$;
select pg_temp.sign_out();
select throws_ok($$ select pg_temp.insert_tx('Nobody signed in') $$, 'P0001', 'person_required',
                 'a transaction with no signed-in person is refused');
select pg_temp.sign_in_as(pg_temp.owner_of((select id from t_h3)));
select throws_ok($$ select pg_temp.insert_tx('Wrong household') $$, 'P0001', 'person_required',
                 'a person from another household cannot write a transaction here');

-- Soft delete keeps the row.
select pg_temp.sign_in_as((select id from t_ids where name = 'owner'));
select pg_temp.insert_tx('Bus fare');
update public.transactions set deleted_at = now() where description = 'Bus fare';
select is((select count(*) from public.transactions where description = 'Bus fare' and deleted_at is not null),
          1::bigint, 'deleting a transaction marks it deleted and keeps it');
select is((select updated_by from public.transactions where description = 'Bus fare'),
          (select id from t_ids where name = 'owner'), 'deleting records who changed it');

-- Income and a deleted expense in the current balance: 0 - 45.00 + 100.00 = 55.00 (bus fare left out).
insert into public.transactions (household_id, budget_id, balance_record_id, direction, amount, description, occurred_on)
  values ((select id from t_h), (select id from t_ids where name = 'b_owner'), (select id from t_ids where name = 'acct'),
          'income', 100, 'Gift', date '2026-12-12');
select is((select current_balance from public.balance_record_totals
           where balance_record_id = (select id from t_ids where name = 'acct')),
          55.00::numeric, 'current balance is opening + income - expense, without deleted transactions');

select throws_ok(
  format($$ insert into public.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on)
            values (%L, %L, %L, 5, 'Other budget''s account', date '2026-12-12') $$,
         (select id from t_h), pg_temp.personal_budget((select id from t_ids where name = 'p2')),
         (select id from t_ids where name = 'acct')),
  '23503', null, 'a transaction cannot use an account from another budget');
select throws_ok($$ select pg_temp.insert_tx('   ') $$, '23514', null, 'a blank description is refused');
select throws_ok(format($$ select pg_temp.insert_tx(%L) $$, repeat('d', 201)), '23514', null,
                 'a description over 200 characters is refused');
select lives_ok(format($$ select pg_temp.insert_tx(%L) $$, $q$O'Brien's "corner" store; --$q$),
                'a description with quotes and SQL characters is stored');

-- ---------------------------------------------------------------------------
-- AC4 / TC-2.2-4: categories
-- ---------------------------------------------------------------------------
update public.categories set deleted_at = now() where id = (select id from t_ids where name = 'groceries');
select ok((select deleted_at is not null from public.categories where id = (select id from t_ids where name = 'groceries')),
          'deleting a category marks it deleted and keeps it');
select is((select c.name from public.transactions t join public.categories c on c.id = t.category_id
           where t.id = (select id from t_ids where name = 'tx1')),
          'Groceries', 'a past transaction keeps the deleted category''s label');
select throws_ok(
  format($$ delete from public.categories where id = %L $$, (select id from t_ids where name = 'groceries')),
  '23503', null, 'a category used by a transaction cannot be removed for good');

insert into public.categories (household_id, name) values ((select id from t_h3), 'Moreau only');
select throws_ok(
  format($$ insert into public.transactions (household_id, budget_id, balance_record_id, category_id, amount, description, occurred_on)
            values (%L, %L, %L, %L, 5, 'Foreign category', date '2026-12-12') $$,
         (select id from t_h), (select id from t_ids where name = 'b_owner'), (select id from t_ids where name = 'acct'),
         (select id from public.categories where name = 'Moreau only')),
  '23503', null, 'a category from another household is refused');

-- Budget lines also keep a category from being removed for good.
insert into public.categories (household_id, name) values ((select id from t_h), 'Fun');
insert into public.periods (household_id, budget_id, start_date, end_date)
  values ((select id from t_h), (select id from t_ids where name = 'b_owner'), date '2026-12-01', date '2026-12-31');
insert into public.budget_lines (household_id, period_id, category_id, planned_amount)
  select (select id from t_h), p.id, c.id, 50
  from public.periods p, public.categories c
  where p.budget_id = (select id from t_ids where name = 'b_owner') and c.household_id = (select id from t_h) and c.name = 'Fun';
select throws_ok(
  format($$ delete from public.categories where household_id = %L and name = 'Fun' $$, (select id from t_h)),
  '23503', null, 'a category with planned amounts cannot be removed for good');

-- ---------------------------------------------------------------------------
-- AC5 / TC-2.2-5: amounts and periods the database refuses
-- ---------------------------------------------------------------------------
create function pg_temp.tx_amount(p_amount text) returns void
language plpgsql as $$
begin
  insert into public.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on)
    values ((select id from t_h), (select id from t_ids where name = 'b_owner'), (select id from t_ids where name = 'acct'),
            p_amount::numeric, 'Amount check', date '2026-12-12');
end $$;
select throws_ok($$ select pg_temp.tx_amount('0') $$, '23514', null, 'an amount of zero is refused');
select throws_ok($$ select pg_temp.tx_amount('-5') $$, '23514', null, 'a negative amount is refused');
select throws_ok($$ select pg_temp.tx_amount('1000000.01') $$, '23514', null, 'an amount over 1,000,000.00 is refused');
select lives_ok($$ select pg_temp.tx_amount('1000000.00') $$, 'an amount of 1,000,000.00 is accepted');
select throws_ok($$ select pg_temp.tx_amount('abc') $$, '22P02', null, 'an amount that is not a number is refused');
select throws_ok(
  format($$ insert into public.balance_records (household_id, budget_id, kind, name, currency, opening_balance)
            values (%L, %L, 'account', 'Overdrawn', 'CAD', -1) $$,
         (select id from t_h), (select id from t_ids where name = 'b_owner')),
  '23514', null, 'a negative opening balance is refused');
select throws_ok(
  format($$ insert into public.balance_records (household_id, budget_id, kind, name, currency, target_amount)
            values (%L, %L, 'goal', 'Zero goal', 'CAD', 0) $$,
         (select id from t_h), (select id from t_ids where name = 'b_owner')),
  '23514', null, 'a goal target of zero is refused');
select throws_ok(
  format($$ update public.budget_lines set planned_amount = -1 where household_id = %L $$, (select id from t_h)),
  '23514', null, 'a negative planned amount is refused');
select throws_ok(
  format($$ insert into public.periods (household_id, budget_id, start_date, end_date)
            values (%L, %L, date '2027-01-02', date '2027-02-01') $$,
         (select id from t_h), (select id from t_ids where name = 'b_owner')),
  '23514', null, 'a period must start on the 1st');
select lives_ok(
  format($$ insert into public.periods (household_id, budget_id, start_date, end_date)
            values (%L, %L, date '2027-02-01', date '2027-02-28') $$,
         (select id from t_h), (select id from t_ids where name = 'b_owner')),
  'a monthly period ends on the month''s last day');
select throws_ok(
  format($$ insert into public.periods (household_id, budget_id, start_date, end_date)
            values (%L, %L, date '2027-03-01', date '2027-03-30') $$,
         (select id from t_h), (select id from t_ids where name = 'b_owner')),
  '23514', null, 'a period that ends on the wrong day is refused');
select throws_ok(
  format($$ insert into public.periods (household_id, budget_id, start_date, end_date)
            values (%L, %L, date '2026-12-01', date '2026-12-31') $$,
         (select id from t_h), (select id from t_ids where name = 'b_owner')),
  '23505', null, 'a budget has one period per start date');

-- ---------------------------------------------------------------------------
-- Negative security criterion
-- ---------------------------------------------------------------------------
select pg_temp.sign_out();
select ok((select bool_and(c.relrowsecurity) from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public'
             and c.relname in ('budgets', 'categories', 'periods', 'budget_lines', 'balance_records', 'transactions')
          ), 'row level security is on for all six tables');
select is((select count(*) from pg_policies where schemaname = 'public'
           and tablename in ('budgets', 'categories', 'periods', 'budget_lines', 'balance_records', 'transactions')),
          0::bigint, 'no policies yet (S2.4 adds them)');
select ok((select 'security_invoker=true' = any (c.reloptions) from pg_class c
           join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relname = 'balance_record_totals'),
          'the totals view runs with the caller''s rights');

create function pg_temp.visible_rows() returns bigint
language sql as $$
  select (select count(*) from public.budgets) + (select count(*) from public.categories)
       + (select count(*) from public.periods) + (select count(*) from public.budget_lines)
       + (select count(*) from public.balance_records) + (select count(*) from public.transactions)
       + (select count(*) from public.balance_record_totals)
$$;
grant execute on function pg_temp.visible_rows() to anon, authenticated;

set local role anon;
select is(pg_temp.visible_rows(), 0::bigint, 'anonymous callers see no budget or money rows');
reset role;
set local role authenticated;
select is(pg_temp.visible_rows(), 0::bigint, 'signed-in callers see no budget or money rows before S2.4');
reset role;
-- Signed in as a real member, so only row level security can refuse the insert.
select pg_temp.sign_in_as((select id from t_ids where name = 'owner'));
grant select on t_h, t_ids to authenticated;
set local role authenticated;
select throws_ok(
  format($$ insert into public.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on)
            values (%L, %L, %L, 1, 'Before S2.4', date '2026-12-12') $$,
         (select id from t_h), (select id from t_ids where name = 'b_owner'), (select id from t_ids where name = 'acct')),
  '42501', null, 'a signed-in member cannot insert transactions before S2.4');
reset role;
select pg_temp.sign_out();

select ok(not exists (
            select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'private'
              and p.proname in ('current_person_id', 'create_personal_budget', 'create_household_budget',
                                'follow_person_status', 'check_budget_rules', 'guard_budget_delete',
                                'set_transaction_people')
              and (has_function_privilege('anon', p.oid, 'execute')
                   or has_function_privilege('authenticated', p.oid, 'execute'))),
          'client roles cannot run the new private functions');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private'
             and p.proname in ('current_person_id', 'create_personal_budget', 'create_household_budget',
                               'follow_person_status', 'check_budget_rules', 'guard_budget_delete',
                               'set_transaction_people')
             and p.prosecdef
             and p.proconfig @> array['search_path=""']),
          7::bigint, 'each new definer function has an empty search path');

select * from finish();
rollback;
