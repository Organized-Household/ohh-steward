-- STEW-88: Stripe's webhook sets the subscription status (DIP-STEW-88 D-1, D-4).
-- At the database. Invented names and made-up Stripe ids only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

select plan(22);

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

create function pg_temp.status(p_household text) returns text
language sql as $$ select subscription_status::text from steward.households where id = pg_temp.id(p_household) $$;

-- Runs apply_stripe_subscription as service_role (the webhook's key): the outcome or the SQLSTATE.
create function pg_temp.apply(p_event text, p_household text, p_subscription text, p_status text)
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
      'cus_TestCustomer1', p_status, now() + interval '1 month');
    reset role;
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  return v_result;
end $$;

-- The same call as a signed-in parent of the household: the outcome or the SQLSTATE.
create function pg_temp.apply_as_parent(p_person text) returns text
language plpgsql as $$
declare
  v_user uuid;
  v_household uuid;
  v_result text;
begin
  select auth_user_id, household_id into v_user, v_household from steward.people where id = pg_temp.id(p_person);
  perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
  begin
    set local role authenticated;
    v_result := steward.apply_stripe_subscription(
      'evt_ParentTry0001', 'customer.subscription.updated', v_household,
      'sub_ParentTry0001', null, 'active', null);
    reset role;
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

-- A statement run as a signed-in parent: 'ok' or the SQLSTATE.
create function pg_temp.run_as(p_person text, p_sql text) returns text
language plpgsql as $$
declare
  v_user uuid;
  v_result text := 'ok';
begin
  select auth_user_id into v_user from steward.people where id = pg_temp.id(p_person);
  perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
  begin
    set local role authenticated;
    execute p_sql;
    reset role;
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

-- Setup: households a (owner Avery) and b (owner Pat). Invented names.
select pg_temp.make_household('a', 'Avery');
select pg_temp.make_household('b', 'Pat');

-- Who may run it --------------------------------------------------------------------------
select ok(not has_function_privilege('authenticated',
  'steward.apply_stripe_subscription(text, text, uuid, text, text, text, timestamptz, text, text)', 'execute'),
  'signed-in callers can''t run it');
select ok(not has_function_privilege('anon',
  'steward.apply_stripe_subscription(text, text, uuid, text, text, text, timestamptz, text, text)', 'execute'),
  'signed-out callers can''t run it');
select is(pg_temp.apply_as_parent('Avery'), '42501', 'a parent calling it is refused');
select is(pg_temp.run_as('Avery', $$ update steward.households set subscription_status = 'active' $$),
  '42501', 'a parent can''t set the status directly');
select is(pg_temp.run_as('Avery', $$ select * from private.household_billing $$),
  '42501', 'a parent can''t read the Stripe ids');
select is(pg_temp.run_as('Avery', $$ select * from private.stripe_events $$),
  '42501', 'a parent can''t read the event log');

-- Paying (AC1), repeats (AC4) -----------------------------------------------------------------
select is(pg_temp.apply('evt_A0000001', 'a', 'sub_A0000001', 'incomplete'), 'incomplete',
  'an unfinished payment changes nothing');
select is(pg_temp.status('a'), 'unpaid', 'still unpaid');
select is(pg_temp.apply('evt_A0000002', 'a', 'sub_A0000001', 'active'), 'updated', 'payment made');
select is(pg_temp.status('a'), 'active', 'the household is active');
select is(pg_temp.apply('evt_A0000002', 'a', 'sub_A0000001', 'canceled'), 'duplicate',
  'the same event again is a duplicate');
select is(pg_temp.status('a'), 'active', 'and changes nothing');

-- A second subscription while active (coordinator, DIP-STEW-88) --------------------------------
select is(pg_temp.apply('evt_A0000003', 'a', 'sub_A0000002', 'active'), 'second_subscription',
  'a second paying subscription is flagged');
select is(pg_temp.apply('evt_A0000004', 'a', 'sub_A0000002', 'canceled'), 'other_subscription',
  'cancelling that second one doesn''t touch the household');
select is(pg_temp.status('a'), 'active', 'still active on the first subscription');
select is((select outcome from private.stripe_events where event_id = 'evt_A0000003'),
  'second_subscription', 'the flag is kept in the event log');

-- Failed renewal and cancellation (AC2), paying again ------------------------------------------
select is(pg_temp.apply('evt_A0000005', 'a', 'sub_A0000001', 'past_due'), 'updated', 'renewal failed');
select is(pg_temp.status('a'), 'lapsed', 'the household is lapsed');
select is(pg_temp.apply('evt_A0000006', 'a', 'sub_A0000001', 'canceled'), 'updated', 'subscription ended');
select is(pg_temp.apply('evt_A0000007', 'a', 'sub_A0000003', 'active'), 'updated',
  'a new subscription after cancelling makes it active again');

-- Anything else -------------------------------------------------------------------------------
select is(pg_temp.status('b'), 'unpaid', 'another household is untouched');
select is(pg_temp.apply('evt_A0000008', 'a', 'not-a-subscription', 'active'), '22023',
  'a malformed subscription id is refused');

select * from finish();
rollback;
