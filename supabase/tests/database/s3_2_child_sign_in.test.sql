-- S3.2 Username and PIN sign-in for children (DIP-S3.2 §6).
-- TC-3.2-2 to TC-3.2-5 at the database, and the security criterion. Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
-- The route tests (tooling/db-tests/kid-sign-in.routes.test.ts) cover the same ACs through
-- Supabase Auth.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

select plan(68);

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
begin
  set constraints all deferred;
  insert into steward.households (id, name, owner_person_id, time_zone)
    values (v_household, p_name, v_owner, 'America/Toronto');
  insert into steward.people (id, household_id, display_name, role, sign_in_type)
    values (v_owner, v_household, p_owner, 'parent', 'email');
  set constraints all immediate;
  insert into t_ids values (p_name, v_household), (p_owner, v_owner);
  return v_household;
end $$;

-- Adds a person with an Auth user (never signed in); returns the person id.
create function pg_temp.add_person(p_household text, p_name text, p_role steward.person_role,
                                   p_sign_in steward.sign_in_type, p_username text default null,
                                   p_birth date default null) returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email)
    values (v_user, 'authenticated', 'authenticated', v_user::text || '@example.invalid');
  insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type, username, birth_month)
    values (v_id, pg_temp.id(p_household), v_user, p_name, p_role, p_sign_in, p_username, date_trunc('month', p_birth)::date);
  insert into t_ids values (p_name, v_id);
  return v_id;
end $$;

create function pg_temp.auth_id(p_person text) returns uuid
language sql as $$ select auth_user_id from steward.people where id = pg_temp.id(p_person) $$;

-- Gives the person an auth user if they have none and makes them the caller.
create function pg_temp.sign_in_as(p_person text) returns void
language plpgsql as $$
declare
  v_user uuid;
begin
  select auth_user_id into v_user from steward.people where id = pg_temp.id(p_person);
  if v_user is null then
    v_user := gen_random_uuid();
    insert into auth.users (id, aud, role, email)
      values (v_user, 'authenticated', 'authenticated', v_user::text || '@example.invalid');
    update steward.people set auth_user_id = v_user where id = pg_temp.id(p_person);
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
end $$;

create function pg_temp.sign_out() returns void
language sql as $$ select set_config('request.jwt.claims', '', true) $$;

-- prepare_pin_reset as the named person under `authenticated`: 'ok' or the SQLSTATE.
create function pg_temp.prepare_as(p_person text, p_target text) returns text
language plpgsql as $$
declare
  v_target uuid := pg_temp.id(p_target);
begin
  perform pg_temp.sign_in_as(p_person);
  begin
    set local role authenticated;
    perform * from steward.prepare_pin_reset(v_target);
    reset role;
  exception when others then
    reset role;
    perform pg_temp.sign_out();
    return sqlstate;
  end;
  perform pg_temp.sign_out();
  return 'ok';
end $$;

-- Counts pin_reset history rows the named person can read under `authenticated`.
create function pg_temp.pin_resets_seen_by(p_person text) returns bigint
language plpgsql as $$
declare
  v_count bigint;
begin
  perform pg_temp.sign_in_as(p_person);
  set local role authenticated;
  select count(*) into v_count from steward.audit_events where kind = 'pin_reset';
  reset role;
  perform pg_temp.sign_out();
  return v_count;
end $$;

-- One sign-in try as the server would make it.
create function pg_temp.try_code(p_code text, p_username text)
returns table (person_id uuid, email text, allowed boolean, paused_until timestamptz)
language sql as $$ select * from steward.kid_sign_in_begin(p_code, p_username) $$;

create function pg_temp.attempts(p_person text) returns private.sign_in_attempts
language sql as $$ select * from private.sign_in_attempts where person_id = pg_temp.id(p_person) $$;

-- Setup -----------------------------------------------------------------------------
-- Household a: parent Avery (owner), parent Blake, other adult Casey, children Sam (11),
-- Lee (17, used for the pause), Robin (19, signed in), Jo (19, never signed in), Dana
-- (email sign-in) and Riley (removed). Household b: parent Morgan and a child also named sam.
select pg_temp.make_household('a', 'Avery');
select pg_temp.make_household('b', 'Morgan');
select pg_temp.add_person('a', 'Blake', 'parent', 'email');
select pg_temp.add_person('a', 'Casey', 'other_adult', 'username_password', 'casey');
select pg_temp.add_person('a', 'Sam', 'child', 'username_pin', 'sam', (current_date - interval '11 years')::date);
select pg_temp.add_person('b', 'SamB', 'child', 'username_pin', 'sam', (current_date - interval '9 years')::date);

-- The 5-person limit allows one more in a; the rest go to household c.
select pg_temp.make_household('c', 'Quinn');
select pg_temp.add_person('c', 'Lee', 'child', 'username_pin', 'lee', (current_date - interval '17 years')::date);
select pg_temp.add_person('c', 'Robin', 'child', 'username_pin', 'robin', (current_date - interval '19 years')::date);
select pg_temp.add_person('c', 'Jo', 'child', 'username_pin', 'jo_jo', (current_date - interval '19 years')::date);
select pg_temp.add_person('c', 'Dana', 'child', 'email', null, (current_date - interval '12 years')::date);  -- S3.7: an email sign-in has no username
update steward.people set first_signed_in_at = now() - interval '1 day' where id = pg_temp.id('Robin');

select pg_temp.make_household('d', 'Parker');
select pg_temp.add_person('d', 'Riley', 'child', 'username_pin', 'riley', (current_date - interval '10 years')::date);
select pg_temp.add_person('d', 'Toby', 'child', 'username_pin', 'toby', (current_date - interval '10 years')::date);
update steward.people set status = 'removed' where id = pg_temp.id('Riley');
update steward.people set deleted_at = now() where id = pg_temp.id('Toby');

-- 1. Objects and privileges (security criterion) --------------------------------------
select ok('pin_reset' = any(enum_range(null::steward.audit_kind)::text[]), 'audit_kind has pin_reset');
select has_table('private', 'sign_in_attempts', 'private.sign_in_attempts exists');
select ok((select relrowsecurity from pg_class where oid = 'private.sign_in_attempts'::regclass),
          'row level security is on for sign_in_attempts');
select ok(not has_table_privilege('anon', 'private.sign_in_attempts', 'SELECT')
          and not has_table_privilege('authenticated', 'private.sign_in_attempts', 'SELECT')
          and not has_table_privilege('authenticated', 'private.sign_in_attempts', 'INSERT,UPDATE,DELETE'),
          'anon and authenticated cannot read or write sign_in_attempts');
select ok(not has_function_privilege('anon', 'steward.kid_sign_in_begin(text, text)', 'EXECUTE')
          and not has_function_privilege('authenticated', 'steward.kid_sign_in_begin(text, text)', 'EXECUTE'),
          'anon and authenticated cannot run kid_sign_in_begin');
select ok(not has_function_privilege('anon', 'steward.kid_sign_in_succeeded(uuid)', 'EXECUTE')
          and not has_function_privilege('authenticated', 'steward.kid_sign_in_succeeded(uuid)', 'EXECUTE'),
          'anon and authenticated cannot run kid_sign_in_succeeded');
select ok(not has_function_privilege('anon', 'steward.record_pin_reset(uuid, uuid)', 'EXECUTE')
          and not has_function_privilege('authenticated', 'steward.record_pin_reset(uuid, uuid)', 'EXECUTE'),
          'anon and authenticated cannot run record_pin_reset');
select ok(not has_function_privilege('anon', 'steward.prepare_pin_reset(uuid)', 'EXECUTE'),
          'anon cannot run prepare_pin_reset');
select ok(has_function_privilege('authenticated', 'steward.prepare_pin_reset(uuid)', 'EXECUTE'),
          'authenticated can run prepare_pin_reset');
select ok(has_function_privilege('service_role', 'steward.kid_sign_in_begin(text, text)', 'EXECUTE')
          and has_function_privilege('service_role', 'steward.kid_sign_in_succeeded(uuid)', 'EXECUTE')
          and has_function_privilege('service_role', 'steward.record_pin_reset(uuid, uuid)', 'EXECUTE'),
          'service_role can run the three server functions');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'steward' and p.prosecdef
             and p.proname in ('kid_sign_in_begin', 'kid_sign_in_succeeded', 'prepare_pin_reset', 'record_pin_reset')
             and coalesce(p.proconfig, '{}') @> array['search_path=""']), 4::bigint,
          'each new function is security definer with an empty search path');

-- 2. Who kid_sign_in_begin finds (TC-3.2-1, TC-3.2-3) ----------------------------------
select is((select person_id from pg_temp.try_code(pg_temp.code('a'), 'sam')), pg_temp.id('Sam'),
          'household a''s code and sam find Sam');
select is((select email from pg_temp.try_code(pg_temp.code('a'), 'sam')),
          (select email from auth.users where id = pg_temp.auth_id('Sam'))::text,
          'the server gets Sam''s Auth address');
select is((select person_id from pg_temp.try_code(pg_temp.code('b'), 'sam')), pg_temp.id('SamB'),
          'household b''s code and sam find b''s sam, not a''s');
select is((select count(*) from pg_temp.try_code(pg_temp.code('a'), 'nobody')), 0::bigint, 'an unknown username finds nobody');
select is((select count(*) from pg_temp.try_code('ZZZZZZ', 'sam')), 0::bigint, 'an unknown household code finds nobody');
select is((select count(*) from pg_temp.try_code(lower(pg_temp.code('a')), 'sam')), 0::bigint,
          'a lower-case code is refused (the server normalizes first)');
select is((select count(*) from pg_temp.try_code(pg_temp.code('a'), 'SAM')), 0::bigint,
          'a username in capitals is refused (the server normalizes first)');
select is((select count(*) from pg_temp.try_code(null, 'sam')) + (select count(*) from pg_temp.try_code(pg_temp.code('a'), null)),
          0::bigint, 'nulls find nobody');
select is((select count(*) from pg_temp.try_code(pg_temp.code('a'), 'casey')), 0::bigint,
          'an adult with a username is never found');
select is((select count(*) from pg_temp.try_code(pg_temp.code('c'), 'dana')), 0::bigint,
          'a child with email sign-in is never found');
select is((select count(*) from pg_temp.try_code(pg_temp.code('d'), 'riley')), 0::bigint, 'a removed child is never found');
select is((select count(*) from pg_temp.try_code(pg_temp.code('d'), 'toby')), 0::bigint, 'a deleted child is never found');
select is((select count(*) from private.sign_in_attempts a join steward.people p on p.id = a.person_id
           where p.username in ('nobody', 'casey', 'dana', 'riley', 'toby')), 0::bigint,
          'no count is kept for anyone not found');

-- 3. Usernames per household (TC-3.2-3) ------------------------------------------------
select throws_ok($$ insert into steward.people (household_id, display_name, role, sign_in_type, username, birth_month)
                    values (pg_temp.id('b'), 'Second Sam', 'child', 'username_pin', 'sam', date_trunc('month', current_date - interval '8 years')::date) $$,
                 '23505', null, 'a second sam in the same household is refused');
select throws_ok($$ update steward.people set username = 'SAM' where id = pg_temp.id('Casey') $$,
                 '23514', null, 'a username in capitals is refused by the format check');
select lives_ok($$ update steward.people set username = 'lee' where id = pg_temp.id('Casey') $$,
                'lee in another household is allowed');
update steward.people set username = null where id = pg_temp.id('Blake');

-- 4. Counting tries and the pause (TC-3.2-4) -------------------------------------------
delete from private.sign_in_attempts;
select is((select allowed from pg_temp.try_code(pg_temp.code('c'), 'lee')), true, 'try 1 is allowed');
select is((pg_temp.attempts('Lee')).failed_count, 1, 'try 1 is counted before Auth is asked');
select pg_temp.try_code(pg_temp.code('c'), 'lee');
select pg_temp.try_code(pg_temp.code('c'), 'lee');
select is((select paused_until from pg_temp.try_code(pg_temp.code('c'), 'lee')), null::timestamptz, 'try 4 sets no pause');
create temporary table t_fifth as select * from pg_temp.try_code(pg_temp.code('c'), 'lee');
select is((select allowed from t_fifth), true, 'try 5 still goes to Auth');
select ok((select paused_until between now() + interval '14 minutes 59 seconds' and now() + interval '15 minutes 1 second' from t_fifth),
          'try 5 sets a pause 15 minutes on');
select is((select email is not null from t_fifth), true, 'try 5 still gets the address');
create temporary table t_sixth as select * from pg_temp.try_code(pg_temp.code('c'), 'lee');
select is((select allowed from t_sixth), false, 'a try during the pause is refused');
select is((select email from t_sixth), null::text, 'a refused try gets no address');
select is((select paused_until from t_sixth), (select paused_until from t_fifth), 'a refused try names the pause time');
select is((pg_temp.attempts('Lee')).failed_count, 5, 'a refused try adds nothing to the count');
select throws_ok($$ update private.sign_in_attempts set failed_count = 6 where person_id = pg_temp.id('Lee') $$,
                 '23514', null, 'the count never goes above 5');

update private.sign_in_attempts set paused_until = now() - interval '1 second', window_started_at = now() - interval '16 minutes'
  where person_id = pg_temp.id('Lee');
create temporary table t_after_pause as select * from pg_temp.try_code(pg_temp.code('c'), 'lee');
select is((select allowed from t_after_pause), true, 'the first try after a pause is allowed');
select is((pg_temp.attempts('Lee')).failed_count, 1, 'tries count from 1 after a pause');
select is((pg_temp.attempts('Lee')).paused_until, null::timestamptz, 'the old pause is cleared');

update private.sign_in_attempts set failed_count = 3, window_started_at = now() - interval '16 minutes'
  where person_id = pg_temp.id('Lee');
select pg_temp.try_code(pg_temp.code('c'), 'lee');
select is((pg_temp.attempts('Lee')).failed_count, 1, 'tries count from 1 after a window ends without a pause');

update private.sign_in_attempts set failed_count = 3, window_started_at = now() - interval '14 minutes'
  where person_id = pg_temp.id('Lee');
select pg_temp.try_code(pg_temp.code('c'), 'lee');
select is((pg_temp.attempts('Lee')).failed_count, 4, 'tries within the window keep counting');

select lives_ok($$ select steward.kid_sign_in_succeeded(pg_temp.id('Lee')) $$, 'kid_sign_in_succeeded runs');
select is((select count(*) from private.sign_in_attempts where person_id = pg_temp.id('Lee')), 0::bigint,
          'a good sign-in clears the count');
select is((select allowed from pg_temp.try_code(pg_temp.code('c'), 'lee')), true, 'sign-in works again after a clear');

-- 5. Who may reset whose PIN (TC-3.2-2) ------------------------------------------------
select is(pg_temp.prepare_as('Avery', 'Sam'), 'ok', 'parent Avery may reset Sam''s PIN');
select is(pg_temp.prepare_as('Blake', 'Sam'), 'ok', 'parent Blake may reset Sam''s PIN');
select pg_temp.sign_in_as('Avery');
select ok((select actor_person_id = pg_temp.id('Avery') and child_auth_user_id = pg_temp.auth_id('Sam')
           from steward.prepare_pin_reset(pg_temp.id('Sam'))),
          'prepare_pin_reset returns the parent''s person id and the child''s Auth user id');
select pg_temp.sign_out();
select is(pg_temp.prepare_as('Morgan', 'Sam'), '42501', 'another household''s parent is refused');
select is(pg_temp.prepare_as('Sam', 'Sam'), '42501', 'the child is refused');
select is(pg_temp.prepare_as('Casey', 'Sam'), '42501', 'an other adult is refused');
select is(pg_temp.prepare_as('Avery', 'Casey'), '42501', 'an adult target is refused');
select is(pg_temp.prepare_as('Quinn', 'Dana'), '42501', 'a child with email sign-in is refused');
select is(pg_temp.prepare_as('Quinn', 'Robin'), '42501', 'an 18-year-old who has signed in is refused');
select is(pg_temp.prepare_as('Quinn', 'Jo'), 'ok', 'an 18-year-old who never signed in may still be reset (S2.4 rule)');
select is(pg_temp.prepare_as('Parker', 'Riley'), '42501', 'a removed child is refused');
select is(pg_temp.prepare_as('Avery', 'Avery'), '42501', 'a parent cannot reset their own sign-in here');
select throws_ok($$ select * from steward.prepare_pin_reset(gen_random_uuid()) $$, '42501', 'not_allowed',
                 'with nobody signed in it is refused');

-- 6. Recording a reset (TC-3.2-2, TC-3.2-5) --------------------------------------------
select pg_temp.try_code(pg_temp.code('a'), 'sam');
select lives_ok($$ select steward.record_pin_reset(pg_temp.id('Avery'), pg_temp.id('Sam')) $$, 'record_pin_reset runs');
select is((select count(*) from steward.audit_events where kind = 'pin_reset' and row_id = pg_temp.id('Sam')), 1::bigint,
          'one pin_reset history row');
select ok((select household_id = pg_temp.id('a') and actor_person_id = pg_temp.id('Avery') and table_name = 'people'
                  and before is null and after = '{"pin": "reset"}'::jsonb and budget_id is null
           from steward.audit_events where kind = 'pin_reset' and row_id = pg_temp.id('Sam')),
          'the row names the household, the parent and the child, with after {"pin":"reset"} and no PIN');
select is((select count(*) from private.sign_in_attempts where person_id = pg_temp.id('Sam')), 0::bigint,
          'a reset clears the count and any pause (D-7)');
select is(pg_temp.pin_resets_seen_by('Blake'), 1::bigint, 'a parent of the household reads the reset');
select is(pg_temp.pin_resets_seen_by('Sam'), 0::bigint, 'the child does not read it');
select is(pg_temp.pin_resets_seen_by('Morgan'), 0::bigint, 'another household''s parent does not read it');
select throws_ok($$ select steward.record_pin_reset(pg_temp.id('Avery'), gen_random_uuid()) $$, 'P0002', 'not_found',
                 'an unknown child is refused');
select is((select count(*) from information_schema.columns
           where table_schema in ('steward', 'private') and column_name ~ '(^|_)pins?($|_)'), 0::bigint,
          'no column of ours holds a PIN');

select * from finish();
rollback;
