-- STEW-164 Change password (DIP-STEW-164 D-2, D-5, D-8, D-9). Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
-- The route tests (tooling/db-tests/change-password.routes.test.ts) cover the same rules
-- through Supabase Auth: real passwords, real sessions and the response bodies.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'change password tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(27);

-- Helpers ---------------------------------------------------------------------------
create temporary table t_ids (name text primary key, id uuid);
create temporary table t_sessions (name text primary key, id uuid);

create function pg_temp.id(p_name text) returns uuid
language sql as $$ select id from t_ids where name = p_name $$;

create function pg_temp.sid(p_name text) returns uuid
language sql as $$ select id from t_sessions where name = p_name $$;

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

create function pg_temp.auth_id(p_person text) returns uuid
language sql as $$ select auth_user_id from steward.people where id = pg_temp.id(p_person) $$;

-- Starts an Auth session for the person (with a refresh token) and keeps its id under p_name.
create function pg_temp.new_session(p_person text, p_name text) returns uuid
language plpgsql as $$
declare
  v_session uuid := gen_random_uuid();
begin
  insert into auth.sessions (id, user_id) values (v_session, pg_temp.auth_id(p_person));
  insert into auth.refresh_tokens (token, user_id, session_id)
    values (md5(random()::text), pg_temp.auth_id(p_person)::text, v_session);
  insert into t_sessions values (p_name, v_session);
  return v_session;
end $$;

-- How many my_person rows a session of the person reads under `authenticated`.
create function pg_temp.reads(p_person text, p_session uuid) returns bigint
language plpgsql as $$
declare
  v_me bigint;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.auth_id(p_person), 'session_id', p_session)::text, true);
  set local role authenticated;
  select count(*) into v_me from steward.my_person();
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v_me;
end $$;

create function pg_temp.begin_for(p_person text)
returns table (person_id uuid, email text, sign_in_type steward.sign_in_type, allowed boolean, paused_until timestamptz)
language sql as $$ select * from steward.password_change_begin(pg_temp.auth_id(p_person)) $$;

create function pg_temp.tries(p_person text) returns integer
language sql as $$ select failed_count from private.sign_in_attempts where person_id = pg_temp.id(p_person) $$;

create function pg_temp.sessions(p_person text) returns text
language sql as $$
  select (select count(*) from auth.sessions where user_id = pg_temp.auth_id(p_person)) || '/' ||
         (select count(*) from auth.refresh_tokens where user_id = pg_temp.auth_id(p_person)::text)
$$;

-- Setup -----------------------------------------------------------------------------
-- Household a: owner Avery (email), other adult Casey (username and password), child Sam (PIN),
-- adult Dana with a temporary password standing, adult Ellis removed, adult Finn with no sign-in.
select pg_temp.make_household('a', 'Avery');
select pg_temp.add_person('a', 'Casey', 'other_adult', 'username_password', 'casey', 'members.ohh-steward.invalid');
select pg_temp.add_person('a', 'Sam', 'child', 'username_pin', 'sam', 'kids.ohh-steward.invalid');
select pg_temp.add_person('a', 'Dana', 'other_adult', 'username_password', 'dana', 'members.ohh-steward.invalid');
select pg_temp.add_person('a', 'Ellis', 'other_adult', 'email');
select pg_temp.add_person('a', 'Finn', 'other_adult', 'none');
insert into private.temporary_passwords (person_id, set_by, set_at) values (pg_temp.id('Dana'), pg_temp.id('Avery'), now());
update steward.people set status = 'removed' where id = pg_temp.id('Ellis');

-- 1. Begin finds the person and counts the try (D-2) ------------------------------------
select ok((select person_id = pg_temp.id('Avery') and sign_in_type = 'email' and allowed and email is not null
                  and paused_until is null from pg_temp.begin_for('Avery')),
          'an email owner is found, with their address, and may try');
select ok((select person_id = pg_temp.id('Casey') and sign_in_type = 'username_password' and allowed
           from pg_temp.begin_for('Casey')),
          'a username adult is found');
select ok((select person_id = pg_temp.id('Sam') and sign_in_type = 'username_pin' and allowed
           from pg_temp.begin_for('Sam')),
          'a child with a PIN is found (B-1)');
select is(pg_temp.tries('Avery'), 1, 'the try is counted before Auth is asked');
select is((select count(*) from pg_temp.begin_for('Dana')), 0::bigint,
          'nothing while a temporary password stands (B-2)');
select is((select count(*) from pg_temp.begin_for('Ellis')), 0::bigint, 'nothing for a removed person');
select is((select count(*) from pg_temp.begin_for('Finn')), 0::bigint, 'nothing for a person with no sign-in');
select is((select count(*) from steward.password_change_begin(gen_random_uuid())) +
          (select count(*) from steward.password_change_begin(null)), 0::bigint,
          'nothing for an unknown or missing Auth user');
select is((select count(*) from private.sign_in_attempts where person_id in (pg_temp.id('Dana'), pg_temp.id('Ellis'), pg_temp.id('Finn'))),
          0::bigint, 'no try is counted for anyone refused');

-- 2. The pause (D-2) ---------------------------------------------------------------------
delete from private.sign_in_attempts;
select pg_temp.begin_for('Casey') from generate_series(1, 4);
select is(pg_temp.tries('Casey'), 4, 'four tries are counted');
select ok((select allowed and paused_until > now() from pg_temp.begin_for('Casey')),
          'the fifth try in 15 minutes starts the pause');
select ok((select not allowed and email is null and paused_until > now() from pg_temp.begin_for('Casey')),
          'while paused there is no address and the pause time is given');
select is(pg_temp.tries('Casey'), 5, 'a try while paused is not counted again');

-- Sign-in and change password share one count.
delete from private.sign_in_attempts;
select steward.kid_sign_in_begin((select login_code::text from steward.households where id = pg_temp.id('a')), 'sam')
  from generate_series(1, 4);
select ok((select allowed and paused_until > now() from pg_temp.begin_for('Sam')),
          'PIN sign-in tries and change tries add up to one pause');
delete from private.sign_in_attempts;

-- 3. Finish keeps only this phone's session (D-2, D-5) ---------------------------------------
select pg_temp.new_session('Casey', 'casey_phone');
select pg_temp.new_session('Casey', 'casey_tablet');
select pg_temp.new_session('Casey', 'casey_check');
select pg_temp.begin_for('Casey');
select is(pg_temp.sessions('Casey'), '3/3', 'three sessions before the change');
select lives_ok($$ select steward.password_change_finish(pg_temp.id('Casey'), pg_temp.sid('casey_phone')) $$,
                'password_change_finish runs');
select is(pg_temp.sessions('Casey'), '1/1', 'only one session and its refresh token are left');
select is((select count(*) from auth.sessions where id = pg_temp.sid('casey_phone')), 1::bigint,
          'the session kept is the phone that changed it');
select is((select count(*) from auth.refresh_tokens where session_id in (pg_temp.sid('casey_tablet'), pg_temp.sid('casey_check'))),
          0::bigint, 'the other sessions'' refresh tokens are gone, the check session''s included');
select is((select count(*) from private.sign_in_attempts where person_id = pg_temp.id('Casey')), 0::bigint,
          'the tries are cleared');
select ok((select not_before <= now() from private.session_cutoffs where person_id = pg_temp.id('Casey')),
          'the session cutoff is set');
select is(pg_temp.reads('Casey', pg_temp.sid('casey_phone')), 1::bigint, 'this phone still reads');
select is(pg_temp.reads('Casey', pg_temp.sid('casey_tablet')), 0::bigint, 'an access token of another session reads nothing');

-- 4. History (D-8) -------------------------------------------------------------------------------
select ok((select actor_person_id = pg_temp.id('Casey') and household_id = pg_temp.id('a') and table_name = 'people'
                  and before is null and after = '{"password": "changed"}'::jsonb and budget_id is null
           from steward.audit_events where kind = 'password_set' and row_id = pg_temp.id('Casey')),
          'one password_set row by the person, with no password');
select steward.password_change_finish(pg_temp.id('Sam'), null);
select is((select after from steward.audit_events where kind = 'password_set' and row_id = pg_temp.id('Sam')),
          '{"pin": "changed"}'::jsonb, 'a child''s row says PIN, with no PIN');
select throws_ok($$ select steward.password_change_finish(pg_temp.id('Ellis'), null) $$, 'P0002', 'not_found',
                 'finish refuses a removed person');

-- 5. Who may call what -----------------------------------------------------------------------------
select ok(bool_and(has_function_privilege('service_role', f, 'execute')
                   and not has_function_privilege('authenticated', f, 'execute')
                   and not has_function_privilege('anon', f, 'execute')),
          'begin and finish: the server only')
  from unnest(array['steward.password_change_begin(uuid)', 'steward.password_change_finish(uuid, uuid)']) f;

select * from finish();
rollback;
