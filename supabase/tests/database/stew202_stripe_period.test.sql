-- STEW-202: the webhook keeps the monthly/yearly period up to date (DIP-STEW-202 D-2, B-1 (a), reviewer's conditions).
-- At the database. Invented names and made-up Stripe ids only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

select plan(13);

create temporary table t_ids (name text primary key, id uuid);
create function pg_temp.id(p_name text) returns uuid
language sql as $$ select id from t_ids where name = p_name $$;

create function pg_temp.make_household(p_name text) returns uuid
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
    values (v_owner, v_household, v_user, p_name || ' Owner', 'parent', 'email');
  set constraints all immediate;
  insert into t_ids values (p_name, v_household);
  return v_household;
end $$;

create function pg_temp.period(p_household text) returns text
language sql as $$ select billing_period::text from steward.households where id = pg_temp.id(p_household) $$;

-- Runs the webhook's call as service_role with a plan and period from the price: the outcome or the SQLSTATE.
create function pg_temp.apply(p_event text, p_household text, p_subscription text, p_status text, p_plan text, p_period text)
returns text
language plpgsql as $$
declare
  v_household uuid := pg_temp.id(p_household);
  v_result text;
begin
  begin
    set local role service_role;
    v_result := steward.apply_stripe_subscription(
      p_event, 'customer.subscription.updated', v_household, p_subscription,
      'cus_TestCustomer1', p_status, now() + interval '1 month', p_plan, p_period);
    reset role;
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  return v_result;
end $$;

select pg_temp.make_household('Holt');
select pg_temp.make_household('Lindqvist');

-- One function only (reviewer's condition 1) ---------------------------------------------------
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'steward' and p.proname = 'apply_stripe_subscription'),
  1, 'there is one apply_stripe_subscription');
select ok(not has_function_privilege('authenticated', 'steward.apply_stripe_subscription(text, text, uuid, text, text, text, timestamptz, text, text)', 'execute')
  and not has_function_privilege('anon', 'steward.apply_stripe_subscription(text, text, uuid, text, text, text, timestamptz, text, text)', 'execute')
  and has_function_privilege('service_role', 'steward.apply_stripe_subscription(text, text, uuid, text, text, text, timestamptz, text, text)', 'execute'),
  'only service_role may run it');

-- The old 7-argument named call still works, and changes no period -------------------------------
create function pg_temp.apply7(p_event text, p_household text, p_subscription text) returns text
language plpgsql as $$
declare
  v_household uuid := pg_temp.id(p_household);
  v_result text;
begin
  set local role service_role;
  v_result := steward.apply_stripe_subscription(
    p_event_id => p_event, p_event_type => 'customer.subscription.created', p_household_id => v_household,
    p_subscription_id => p_subscription, p_customer_id => 'cus_TestCustomer1', p_stripe_status => 'active',
    p_period_end => now() + interval '1 month');
  reset role;
  return v_result;
end $$;
select is(pg_temp.apply7('evt_P0000001', 'Holt', 'sub_P0000001'), 'updated', 'a 7-argument named call still works');
select is(pg_temp.period('Holt'), 'monthly', 'no price given: the period stays');

-- The household's own plan, the other period: it follows -------------------------------------------
select is(pg_temp.apply('evt_P0000002', 'Holt', 'sub_P0000001', 'active', 'family', 'yearly'), 'updated',
  'a yearly price on a monthly household counts as updated');
select is(pg_temp.period('Holt'), 'yearly', 'the period is now yearly');
select is(pg_temp.apply('evt_P0000003', 'Holt', 'sub_P0000001', 'active', 'family', 'yearly'), 'unchanged',
  'the same period again changes nothing');

-- The other plan's price never changes plan or period (B-1 (a)) ------------------------------------
select is(pg_temp.apply('evt_P0000004', 'Holt', 'sub_P0000001', 'active', 'individual', 'monthly'), 'plan_mismatch',
  'a price for the other plan is recorded as plan_mismatch');
select is((select plan::text || '/' || billing_period::text from steward.households where id = pg_temp.id('Holt')),
  'family/yearly', 'plan and period are unchanged');

-- A second subscription and an unfinished payment never change the period ------------------------------
select is(pg_temp.apply('evt_P0000005', 'Holt', 'sub_P0000009', 'active', 'family', 'monthly'), 'second_subscription',
  'another paying subscription is flagged');
select is(pg_temp.period('Holt'), 'yearly', 'the second subscription left the period alone');
select is(pg_temp.apply('evt_P0000006', 'Lindqvist', 'sub_P0000002', 'incomplete', 'family', 'yearly'), 'incomplete',
  'an unfinished payment is incomplete');
select is(pg_temp.period('Lindqvist'), 'monthly', 'an unfinished payment left the period alone');

select * from finish();
rollback;
