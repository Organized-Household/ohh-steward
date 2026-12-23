-- S3.7 Owner-made logins for every member (DIP-S3.7 §6). Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
-- The route tests (tooling/db-tests/owner-made-logins.routes.test.ts) cover the same rules
-- through Supabase Auth: real passwords, real sessions and the response bodies.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

select plan(84);

-- Helpers ---------------------------------------------------------------------------
create temporary table t_ids (name text primary key, id uuid);

create function pg_temp.id(p_name text) returns uuid
language sql as $$ select id from t_ids where name = p_name $$;

create function pg_temp.code(p_household text) returns text
language sql as $$ select login_code::text from steward.households where id = pg_temp.id(p_household) $$;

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

-- Adds a person with an Auth user (never signed in); returns the person id.
create function pg_temp.add_person(p_household text, p_name text, p_role steward.person_role,
                                   p_sign_in steward.sign_in_type, p_username text default null,
                                   p_domain text default 'example.invalid') returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email)
    values (v_user, 'authenticated', 'authenticated', v_user::text || '@' || p_domain);
  insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type, username, birth_month)
    values (v_id, pg_temp.id(p_household), v_user, p_name, p_role, p_sign_in, p_username,
            case when p_role = 'child' then date_trunc('month', current_date - interval '11 years')::date end);
  insert into t_ids values (p_name, v_id);
  return v_id;
end $$;

-- A fresh hidden member Auth user, as /api/people/add-adult makes one.
create function pg_temp.member_user(p_name text) returns uuid
language plpgsql as $$
declare
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email)
    values (v_user, 'authenticated', 'authenticated', v_user::text || '@members.ohh-steward.invalid');
  insert into t_ids values (p_name, v_user);
  return v_user;
end $$;

create function pg_temp.auth_id(p_person text) returns uuid
language sql as $$ select auth_user_id from steward.people where id = pg_temp.id(p_person) $$;

-- Starts an Auth session for the person (with a refresh token) and returns its id.
create function pg_temp.new_session(p_person text) returns uuid
language plpgsql as $$
declare
  v_session uuid := gen_random_uuid();
begin
  insert into auth.sessions (id, user_id) values (v_session, pg_temp.auth_id(p_person));
  insert into auth.refresh_tokens (token, user_id, session_id)
    values (md5(random()::text), pg_temp.auth_id(p_person)::text, v_session);
  return v_session;
end $$;

-- Makes the person the caller, with the access token of the given session.
create function pg_temp.sign_in_as(p_person text, p_session uuid default null) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.auth_id(p_person), 'session_id', p_session)::text, true);
end $$;

create function pg_temp.sign_out() returns void
language sql as $$ select set_config('request.jwt.claims', '', true) $$;

-- What a session of the person reads under `authenticated`:
-- my_person rows / household_people rows / budgets / transactions.
create function pg_temp.reads(p_person text, p_session uuid) returns text
language plpgsql as $$
declare
  v_me bigint; v_people bigint; v_budgets bigint; v_tx bigint;
begin
  perform pg_temp.sign_in_as(p_person, p_session);
  set local role authenticated;
  select count(*) into v_me from steward.my_person();
  select count(*) into v_people from steward.household_people();
  select count(*) into v_budgets from steward.budgets;
  select count(*) into v_tx from steward.transactions;
  reset role;
  perform pg_temp.sign_out();
  return format('%s/%s/%s/%s', v_me, v_people, least(v_budgets, 1), least(v_tx, 1));
end $$;

-- prepare_add_adult as the named person under `authenticated`: 'ok' or the SQLSTATE and message.
create function pg_temp.add_as(p_person text, p_name text, p_role steward.person_role, p_username text,
                               p_session uuid default null) returns text
language plpgsql as $$
begin
  perform pg_temp.sign_in_as(p_person, p_session);
  begin
    set local role authenticated;
    perform steward.prepare_add_adult(p_name, p_role, p_username);
    reset role;
  exception when others then
    reset role;
    perform pg_temp.sign_out();
    return sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.sign_out();
  return 'ok';
end $$;

-- prepare_password_reset as the named person under `authenticated`: 'ok' or the SQLSTATE.
create function pg_temp.reset_as(p_person text, p_target text) returns text
language plpgsql as $$
declare
  v_target uuid := pg_temp.id(p_target);
begin
  perform pg_temp.sign_in_as(p_person);
  begin
    set local role authenticated;
    perform * from steward.prepare_password_reset(v_target);
    reset role;
  exception when others then
    reset role;
    perform pg_temp.sign_out();
    return sqlstate;
  end;
  perform pg_temp.sign_out();
  return 'ok';
end $$;

create function pg_temp.try_user(p_code text, p_username text)
returns table (person_id uuid, email text, sign_in_type steward.sign_in_type,
               must_set_password boolean, allowed boolean, paused_until timestamptz)
language sql as $$ select * from steward.username_sign_in_begin(p_code, p_username) $$;

create function pg_temp.tries(p_person text) returns integer
language sql as $$ select failed_count from private.sign_in_attempts where person_id = pg_temp.id(p_person) $$;

create function pg_temp.sessions(p_person text) returns text
language sql as $$
  select (select count(*) from auth.sessions where user_id = pg_temp.auth_id(p_person)) || '/' ||
         (select count(*) from auth.refresh_tokens where user_id = pg_temp.auth_id(p_person)::text)
$$;

-- Setup -----------------------------------------------------------------------------
-- Household a: parent Avery (owner), parent Blake, other adult Casey, child Sam.
-- Household b: parent Morgan. Household c: parent Quinn (owner) with a second parent and five other adults (7, full: STEW-161).
select pg_temp.make_household('a', 'Avery');
select pg_temp.make_household('b', 'Morgan');
select pg_temp.make_household('c', 'Quinn');
select pg_temp.add_person('a', 'Blake', 'parent', 'email');
select pg_temp.add_person('a', 'Casey', 'other_adult', 'email');
select pg_temp.add_person('a', 'Sam', 'child', 'username_pin', 'sam', 'kids.ohh-steward.invalid');
select pg_temp.add_person('c', 'C1', 'parent', 'none');
select pg_temp.add_person('c', 'C2', 'other_adult', 'none');
select pg_temp.add_person('c', 'C3', 'other_adult', 'none');
select pg_temp.add_person('c', 'C4', 'other_adult', 'none');
select pg_temp.add_person('c', 'C5', 'other_adult', 'none');
select pg_temp.add_person('c', 'C6', 'other_adult', 'none');
insert into steward.balance_records (household_id, budget_id, kind, name, currency, opening_balance)
  select b.household_id, b.id, 'account', 'Test chequing', b.currency, 100
  from steward.budgets b where b.owner_person_id = pg_temp.id('Avery') and b.kind = 'personal';
select pg_temp.sign_in_as('Avery');
insert into steward.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on)
  select r.household_id, r.budget_id, r.id, 5, 'Test lunch', current_date
  from steward.balance_records r where r.name = 'Test chequing';
select pg_temp.sign_out();

-- 1. The model (D-1) ---------------------------------------------------------------------
select ok('username_password' = any (enum_range(null::steward.sign_in_type)::text[]),
          'sign_in_type has username_password');
select ok(array['password_set', 'password_reset'] <@ enum_range(null::steward.audit_kind)::text[],
          'audit_kind has password_set and password_reset');
select throws_ok(format($$ insert into steward.people (household_id, display_name, role, sign_in_type, username)
                           values (%L, 'Pin Adult', 'other_adult', 'username_pin', 'pin_adult') $$, pg_temp.id('b')),
                 '23514', null, 'an adult with a PIN is refused');
select throws_ok(format($$ insert into steward.people (household_id, display_name, role, sign_in_type, username, birth_month)
                           values (%L, 'Pass Kid', 'child', 'username_password', 'pass_kid', date '2015-06-01') $$, pg_temp.id('b')),
                 '23514', null, 'a child with a password is refused');
select throws_ok(format($$ insert into steward.people (household_id, display_name, role, sign_in_type)
                           values (%L, 'No Name', 'parent', 'username_password') $$, pg_temp.id('b')),
                 '23514', null, 'a username sign-in with no username is refused');
select throws_ok(format($$ insert into steward.people (household_id, display_name, role, sign_in_type, username)
                           values (%L, 'Mail Name', 'parent', 'email', 'mail_name') $$, pg_temp.id('b')),
                 '23514', null, 'an email sign-in with a username is refused');
select is((select count(*) from information_schema.columns
           where table_schema in ('steward', 'private') and column_name ~ '(^|_)(passwords?|pins?)($|_)'), 0::bigint,
          'no column of ours holds a password or PIN');
select is((select count(*) from information_schema.columns
           where table_schema = 'private' and table_name = 'temporary_passwords'), 3::bigint,
          'temporary_passwords holds only who, by whom and when');

-- 2. Who may add an adult (B-2, D-3) ----------------------------------------------------
select is(pg_temp.add_as('Avery', 'Test Auntie', 'other_adult', 'test_auntie'), 'ok', 'the owner may add an adult');
select is(pg_temp.add_as('Blake', 'Test Auntie', 'other_adult', 'test_auntie'), 'ok', 'another parent may add an adult');
select is(pg_temp.add_as('Blake', 'Test Auntie', 'parent', 'test_auntie'), 'P0001 limit_reached',
          'a third parent is refused: Avery and Blake are the 2 parents (STEW-161)');
select is(pg_temp.add_as('Casey', 'Test Auntie', 'other_adult', 'test_auntie'), '42501 not_allowed', 'an other adult is refused');
select is(pg_temp.add_as('Sam', 'Test Auntie', 'other_adult', 'test_auntie'), '42501 not_allowed', 'a child is refused');
update steward.people set status = 'removed' where id = pg_temp.id('Blake');
select is(pg_temp.add_as('Blake', 'Test Auntie', 'other_adult', 'test_auntie'), '42501 not_allowed', 'a removed parent is refused');
update steward.people set status = 'active' where id = pg_temp.id('Blake');
select pg_temp.sign_out();
select throws_ok($$ select steward.prepare_add_adult('Test Auntie', 'other_adult', 'test_auntie') $$, '42501', 'not_allowed',
                 'with nobody signed in it is refused');
select is(pg_temp.add_as('Avery', 'Test Kid', 'child', 'test_kid'), '22023 role_not_allowed', 'role Child is refused');
select is(pg_temp.add_as('Avery', 'Sam Two', 'other_adult', 'sam'), 'P0001 username_taken', 'a username taken by a child is refused');
select is(pg_temp.add_as('Avery', 'Bad Name', 'other_adult', 'Bad Name'), '22023 username_invalid', 'a malformed username is refused');
select is(pg_temp.add_as('Avery', '   ', 'other_adult', 'blank_name'), '22023 name_out_of_range', 'a blank name is refused');
select is(pg_temp.add_as('Quinn', 'Eighth', 'other_adult', 'eighth'), 'P0001 limit_reached', 'a full household is refused');
select pg_temp.sign_in_as('Avery');
select is(steward.prepare_add_adult('Test Auntie', 'other_adult', 'test_auntie'), pg_temp.id('Avery'),
          'prepare_add_adult returns the parent''s person id');
select pg_temp.sign_out();

-- 3. Making the adult (D-3) --------------------------------------------------------------
select pg_temp.member_user('auntie_user');
select pg_temp.member_user('spare_user');
select throws_ok(format($$ select steward.create_adult(%L, 'Test Auntie', 'other_adult', 'test_auntie', %L) $$,
                        pg_temp.id('Casey'), pg_temp.id('auntie_user')),
                 '42501', 'not_allowed', 'create_adult refuses an actor who is not an active parent');
select throws_ok(format($$ select steward.create_adult(%L, 'Test Auntie', 'other_adult', 'test_auntie', %L) $$,
                        pg_temp.id('Avery'), pg_temp.auth_id('Casey')),
                 '22023', 'unknown_user', 'create_adult refuses an Auth user without a hidden member address');
select throws_ok(format($$ select steward.create_adult(%L, 'Test Auntie', 'other_adult', 'test_auntie', null) $$,
                        pg_temp.id('Avery')),
                 '22023', 'unknown_user', 'create_adult refuses a missing Auth user');
select throws_ok(format($$ select steward.create_adult(%L, 'Test Auntie', 'child', 'test_auntie', %L) $$,
                        pg_temp.id('Avery'), pg_temp.id('auntie_user')),
                 '22023', 'role_not_allowed', 'create_adult re-checks the role');
insert into t_ids
  select 'Auntie', steward.create_adult(pg_temp.id('Avery'), ' Test Auntie ', 'other_adult', 'test_auntie', pg_temp.id('auntie_user'));
select ok((select household_id = pg_temp.id('a') and display_name = 'Test Auntie' and role = 'other_adult'
                  and sign_in_type = 'username_password' and username = 'test_auntie' and status = 'active'
                  and auth_user_id = pg_temp.id('auntie_user') and birth_month is null
           from steward.people where id = pg_temp.id('Auntie')),
          'the adult is in the parent''s household with a username login on the hidden Auth user');
select ok((select set_by = pg_temp.id('Avery') from private.temporary_passwords where person_id = pg_temp.id('Auntie')),
          'a temporary password stands, set by the parent');
select is((select count(*) from steward.budgets where owner_person_id = pg_temp.id('Auntie') and kind = 'personal'), 1::bigint,
          'the adult gets their personal budget');
select is((select count(*) from steward.audit_events where row_id = pg_temp.id('Auntie')), 0::bigint,
          'no history row is written for adding (like adding a child)');
update steward.people set status = 'removed' where id = pg_temp.id('Casey');  -- room for one more
select throws_ok(format($$ select steward.create_adult(%L, 'Other Auntie', 'other_adult', 'other_auntie', %L) $$,
                        pg_temp.id('Avery'), pg_temp.id('auntie_user')),
                 '22023', 'unknown_user', 'an Auth user already linked to a person is refused');
update steward.people set status = 'active' where id = pg_temp.id('Casey');
select throws_ok(format($$ select steward.create_adult(%L, 'Auntie Again', 'parent', 'TEST_AUNTIE', %L) $$,
                        pg_temp.id('Blake'), pg_temp.id('spare_user')),
                 '22023', 'username_invalid', 'capitals are refused (the server lower-cases first)');
select throws_ok(format($$ select steward.create_adult(%L, 'Auntie Again', 'parent', 'test_auntie', %L) $$,
                        pg_temp.id('Blake'), pg_temp.id('spare_user')),
                 'P0001', 'username_taken', 'the same username twice in a household is refused');

-- 4. A temporary password reads nothing (D-2; build note 2) -----------------------------
create temporary table t_sessions (name text primary key, id uuid);
insert into t_sessions values ('auntie_temp', pg_temp.new_session('Auntie'));
select is(pg_temp.reads('Auntie', (select id from t_sessions where name = 'auntie_temp')), '0/0/0/0',
          'with a temporary password the session reads no person, no people, no budgets, no transactions');
select is(pg_temp.add_as('Auntie', 'X Person', 'other_adult', 'x_person', (select id from t_sessions where name = 'auntie_temp')),
          '42501 not_allowed', 'with a temporary password the session can do nothing as a parent would');
select is(pg_temp.reads('Avery', null), '1/5/1/1', 'the owner, with no password change, reads as before');

-- 5. Username sign-in for children and adults (D-3, D-4) --------------------------------
select ok((select person_id = pg_temp.id('Auntie') and email like '%' || '@members.ohh-steward.invalid'
                  and sign_in_type = 'username_password' and must_set_password and allowed
           from pg_temp.try_user(pg_temp.code('a'), 'test_auntie')),
          'an adult is found, with their hidden address, and must set a password');
select ok((select person_id = pg_temp.id('Sam') and sign_in_type = 'username_pin' and not must_set_password and allowed
           from pg_temp.try_user(pg_temp.code('a'), 'sam')),
          'a child is found the same way, with sign-in type username_pin');
select is((select count(*) from pg_temp.try_user(pg_temp.code('b'), 'test_auntie')), 0::bigint,
          'another household''s code finds nobody');
select is((select count(*) from pg_temp.try_user(pg_temp.code('a'), 'nobody')), 0::bigint, 'an unknown username finds nobody');
select is((select count(*) from pg_temp.try_user(pg_temp.code('a'), 'TEST_AUNTIE')), 0::bigint,
          'capitals find nobody (the server normalizes first)');
select is((select count(*) from pg_temp.try_user('bad', 'test_auntie')) + (select count(*) from pg_temp.try_user(pg_temp.code('a'), null)),
          0::bigint, 'malformed or missing input finds nobody');

-- One counter for both routes (build note 3): PIN tries and password tries add up.
delete from private.sign_in_attempts;
select steward.kid_sign_in_begin(pg_temp.code('a'), 'sam');
select pg_temp.try_user(pg_temp.code('a'), 'sam');
select steward.kid_sign_in_begin(pg_temp.code('a'), 'sam');
select pg_temp.try_user(pg_temp.code('a'), 'sam');
select is(pg_temp.tries('Sam'), 4, 'tries through the PIN route and the username route share one count');
select ok((select allowed and paused_until > now() from pg_temp.try_user(pg_temp.code('a'), 'sam')),
          'the fifth try, through either route, starts the pause');
select ok((select not allowed and email is null from pg_temp.try_user(pg_temp.code('a'), 'sam')),
          'while paused the username route gives no address');
select ok((select not allowed and email is null from steward.kid_sign_in_begin(pg_temp.code('a'), 'sam')),
          'while paused the PIN route gives no address either');

delete from private.sign_in_attempts;
select pg_temp.try_user(pg_temp.code('a'), 'test_auntie') from generate_series(1, 4);
select ok((select allowed and paused_until > now() from pg_temp.try_user(pg_temp.code('a'), 'test_auntie')),
          'an adult''s fifth try starts the pause too');
select ok((select not allowed and email is null from pg_temp.try_user(pg_temp.code('a'), 'test_auntie')),
          'a paused adult gets no address');
select lives_ok($$ select steward.username_sign_in_succeeded(pg_temp.id('Auntie')) $$, 'username_sign_in_succeeded runs');
select is((select count(*) from private.sign_in_attempts where person_id = pg_temp.id('Auntie')), 0::bigint,
          'a good sign-in clears the count');

-- 6. Setting their own password (D-3; build note 1) ----------------------------------------
insert into t_sessions values ('auntie_check', pg_temp.new_session('Auntie'));
select pg_temp.try_user(pg_temp.code('a'), 'test_auntie');
select is(pg_temp.sessions('Auntie'), '2/2', 'two sessions before the new password');
select lives_ok($$ select steward.finish_temporary_password(pg_temp.id('Auntie')) $$, 'finish_temporary_password runs');
select is((select count(*) from private.temporary_passwords where person_id = pg_temp.id('Auntie')), 0::bigint,
          'the temporary password is gone');
select is((select count(*) from private.sign_in_attempts where person_id = pg_temp.id('Auntie')), 0::bigint,
          'the tries are cleared');
select is(pg_temp.sessions('Auntie'), '0/0', 'every earlier session and refresh token is ended');
select is(pg_temp.reads('Auntie', (select id from t_sessions where name = 'auntie_check')), '0/0/0/0',
          'an access token from an ended session reads nothing');
select is(pg_temp.reads('Auntie', null), '0/0/0/0', 'an access token with no session reads nothing');
insert into t_sessions values ('auntie_new', pg_temp.new_session('Auntie'));
select is(pg_temp.reads('Auntie', (select id from t_sessions where name = 'auntie_new')), '1/5/1/0',
          'the new session reads their person, the household and their budget');
select ok((select actor_person_id = pg_temp.id('Auntie') and household_id = pg_temp.id('a') and table_name = 'people'
                  and before is null and after = '{"password": "set"}'::jsonb and budget_id is null
           from steward.audit_events where kind = 'password_set' and row_id = pg_temp.id('Auntie')),
          'one password_set history row, with no password');
select throws_ok($$ select steward.finish_temporary_password(pg_temp.id('Auntie')) $$, 'P0001', 'not_needed',
                 'finishing again is refused');
select throws_ok($$ select steward.finish_temporary_password(pg_temp.id('Sam')) $$, 'P0001', 'not_needed',
                 'someone with no temporary password is refused');
select is((select must_set_password from pg_temp.try_user(pg_temp.code('a'), 'test_auntie')), false,
          'the adult no longer has to set a password');
select steward.username_sign_in_succeeded(pg_temp.id('Auntie'));

-- 7. The owner resets an adult's password (B-2, D-3; build note 1) ---------------------------
select is(pg_temp.reset_as('Avery', 'Auntie'), 'ok', 'the owner may reset the adult''s password');
select pg_temp.sign_in_as('Avery');
select ok((select actor_person_id = pg_temp.id('Avery') and member_auth_user_id = pg_temp.id('auntie_user')
           from steward.prepare_password_reset(pg_temp.id('Auntie'))),
          'prepare_password_reset returns the owner''s person id and the adult''s Auth user id');
select pg_temp.sign_out();
select is(pg_temp.reset_as('Blake', 'Auntie'), '42501', 'a parent who is not the owner is refused');
select is(pg_temp.reset_as('Auntie', 'Auntie'), '42501', 'the adult cannot reset their own here');
select is(pg_temp.reset_as('Avery', 'Avery'), '42501', 'the owner cannot reset their own');
select is(pg_temp.reset_as('Avery', 'Blake'), '42501', 'an adult with email sign-in is refused');
select is(pg_temp.reset_as('Avery', 'Sam'), '42501', 'a child is refused (PIN reset is separate)');
select is(pg_temp.reset_as('Morgan', 'Auntie'), '42501', 'another household''s owner is refused');
select throws_ok($$ select * from steward.prepare_password_reset(gen_random_uuid()) $$, '42501', 'not_allowed',
                 'with nobody signed in it is refused');

select pg_temp.try_user(pg_temp.code('a'), 'test_auntie');
select lives_ok($$ select steward.record_password_reset(pg_temp.id('Avery'), pg_temp.id('Auntie')) $$, 'record_password_reset runs');
select ok((select set_by = pg_temp.id('Avery') from private.temporary_passwords where person_id = pg_temp.id('Auntie')),
          'a temporary password stands again');
select is(pg_temp.sessions('Auntie'), '0/0', 'every session and refresh token is ended');
select is(pg_temp.reads('Auntie', (select id from t_sessions where name = 'auntie_new')), '0/0/0/0',
          'the session from before the reset reads nothing');
select is((select count(*) from private.sign_in_attempts where person_id = pg_temp.id('Auntie')), 0::bigint,
          'a reset clears the count and any pause');
select ok((select actor_person_id = pg_temp.id('Avery') and household_id = pg_temp.id('a') and table_name = 'people'
                  and before is null and after = '{"password": "reset"}'::jsonb
           from steward.audit_events where kind = 'password_reset' and row_id = pg_temp.id('Auntie')),
          'one password_reset history row naming the owner, with no password');
select throws_ok($$ select steward.record_password_reset(pg_temp.id('Avery'), gen_random_uuid()) $$, 'P0002', 'not_found',
                 'an unknown person is refused');

select is((select household_code || '/' || username from steward.member_login(pg_temp.id('Auntie'))),
          pg_temp.code('a') || '/test_auntie',
          'member_login gives the household code and username to show once');
select is((select count(*)::int from steward.member_login(pg_temp.id('Avery'))), 0,
          'member_login gives nothing for a person with no username');

-- 8. Who may call what ------------------------------------------------------------------
select ok(has_function_privilege('authenticated', 'steward.prepare_add_adult(text, steward.person_role, text)', 'execute')
          and not has_function_privilege('anon', 'steward.prepare_add_adult(text, steward.person_role, text)', 'execute'),
          'prepare_add_adult: signed-in callers only');
select ok(has_function_privilege('authenticated', 'steward.prepare_password_reset(uuid)', 'execute')
          and not has_function_privilege('anon', 'steward.prepare_password_reset(uuid)', 'execute'),
          'prepare_password_reset: signed-in callers only');
select ok(bool_and(has_function_privilege('service_role', f, 'execute')
                   and not has_function_privilege('authenticated', f, 'execute')
                   and not has_function_privilege('anon', f, 'execute')),
          'create_adult, username sign-in, finish, record reset and member_login: the server only')
  from unnest(array['steward.create_adult(uuid, text, steward.person_role, text, uuid)',
                    'steward.username_sign_in_begin(text, text)',
                    'steward.username_sign_in_succeeded(uuid)',
                    'steward.finish_temporary_password(uuid)',
                    'steward.record_password_reset(uuid, uuid)',
                    'steward.member_login(uuid)']) f;
select ok(bool_and(not has_function_privilege('authenticated', f, 'execute')
                   and not has_function_privilege('anon', f, 'execute')),
          'the private helpers are not callable by clients')
  from unnest(array['private.session_allowed(uuid)', 'private.end_sessions(uuid)',
                    'private.check_new_adult(uuid, text, steward.person_role, text)']) f;
select ok(not has_table_privilege('authenticated', 'private.temporary_passwords', 'select')
          and not has_table_privilege('authenticated', 'private.session_cutoffs', 'select'),
          'clients cannot read the temporary-password or session tables');

select * from finish();
rollback;
