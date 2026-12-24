-- CI only (local stack): a messy household like the owner's dev test household, for
-- test-reel-sample-data.sh. Invented names; ap3 is a child, ap4 another adult, plus a child named
-- Aldryn (test) whose budget must never change. Written as the service role, like the script.
\set ON_ERROR_STOP on
begin;
do $$
declare
  v_household uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
  v_people uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  v_users uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  v_budget record;
  v_account uuid;
  v_category uuid;
  v_period uuid;
  v_month date := date_trunc('month', (now() at time zone 'America/Toronto'))::date;
begin
  insert into auth.users (id, aud, role, email)
  select u, 'authenticated', 'authenticated', u::text || '@example.invalid' from unnest(v_users) u;
  set constraints all deferred;
  insert into steward.households (id, name, owner_person_id, time_zone)
    values (v_household, 'Reel test', v_owner, 'America/Toronto');
  insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type)
    values (v_owner, v_household, v_users[1], 'Owner test', 'parent', 'email');
  set constraints all immediate;
  insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type, birth_month)
    values (v_people[1], v_household, v_users[2], 'AP3', 'child', 'email', date '2014-05-01'),
           (v_people[2], v_household, v_users[3], 'Ap4', 'other_adult', 'email', null),
           (v_people[3], v_household, v_users[4], 'Aldryn (test)', 'child', 'email', date '2011-03-01');

  set local role service_role;
  insert into steward.categories (household_id, name, kind) values (v_household, 'Junk', 'expense')
    returning id into v_category;
  insert into steward.categories (household_id, name, kind) values (v_household, 'groceries', 'expense');
  for v_budget in select b.id, b.currency from steward.budgets b
                  where b.household_id = v_household and b.kind = 'personal' loop
    insert into steward.balance_records (household_id, budget_id, kind, name, currency, opening_balance)
      values (v_household, v_budget.id, 'account', 'Messy account', v_budget.currency, 99999)
      returning id into v_account;
    insert into steward.balance_records (household_id, budget_id, kind, name, currency, opening_balance)
      values (v_household, v_budget.id, 'savings', 'wardrobe', v_budget.currency, 5);
    insert into steward.periods (household_id, budget_id, start_date, end_date)
      values (v_household, v_budget.id, v_month, (v_month + interval '1 month' - interval '1 day')::date)
      returning id into v_period;
    insert into steward.budget_lines (household_id, period_id, category_id, planned_amount)
      values (v_household, v_period, v_category, 12345);
    insert into steward.transactions (household_id, budget_id, balance_record_id, category_id, amount,
                                     description, occurred_on, source)
      values (v_household, v_budget.id, v_account, v_category, 4321.99, 'asdf', v_month, 'system'),
             (v_household, v_budget.id, v_account, v_category, 1.00, 'zzz', v_month, 'system');
  end loop;
end $$;
commit;
