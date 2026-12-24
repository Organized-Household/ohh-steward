-- STEW-89: only the account owner gets the household's Stripe customer id (DIP-STEW-89 D-1, D-6).
-- At the database. Invented names and made-up Stripe ids only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

select plan(7);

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

-- my_billing_customer() as the named person under `authenticated`: the id, 'null', or the error text.
create function pg_temp.customer_as(p_person text) returns text
language plpgsql as $$
declare
  v_user uuid;
  v_result text;
begin
  select auth_user_id into v_user from steward.people where id = pg_temp.id(p_person);
  perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
  begin
    set local role authenticated;
    v_result := coalesce(steward.my_billing_customer(), 'null');
    reset role;
  exception when others then
    reset role;
    v_result := sqlerrm;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

-- Setup: household a (owner Avery, parent Blake, child Sam) has a Stripe customer; household b
-- (owner Pat) has none yet. Invented names.
select pg_temp.make_household('a', 'Avery');
select pg_temp.add_person('a', 'Blake', 'parent');
select pg_temp.add_person('a', 'Sam', 'child', (current_date - interval '11 years')::date);
select pg_temp.make_household('b', 'Pat');
insert into private.household_billing (household_id, stripe_customer_id, stripe_subscription_id)
  values (pg_temp.id('a'), 'cus_TestCustomerA1', 'sub_TestSubA00001');

select is(pg_temp.customer_as('Avery'), 'cus_TestCustomerA1', 'the owner gets the customer id');
select is(pg_temp.customer_as('Blake'), 'not_owner', 'another parent is refused');
select is(pg_temp.customer_as('Sam'), 'not_owner', 'a child is refused');
select is(pg_temp.customer_as('Pat'), 'null', 'an owner who never paid gets null, not another household''s id');
select ok(not has_function_privilege('anon', 'steward.my_billing_customer()', 'execute'),
  'signed-out callers can''t run it');
select ok(has_function_privilege('authenticated', 'steward.my_billing_customer()', 'execute'),
  'signed-in callers can run it');

-- No person behind the sign-in (signed in to Auth only).
create function pg_temp.customer_without_person() returns text
language plpgsql as $$
declare
  v_result text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid())::text, true);
  begin
    set local role authenticated;
    v_result := coalesce(steward.my_billing_customer(), 'null');
    reset role;
  exception when others then
    reset role;
    v_result := sqlerrm;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;
select is(pg_temp.customer_without_person(), 'not_allowed', 'a sign-in with no person is refused');

select * from finish();
rollback;
