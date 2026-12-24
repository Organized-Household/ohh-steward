-- STEW-192 Removing a member doesn't ban a login OHh Keeper uses (DIP-STEW-192 Tests). Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back, including the
-- stand-in keeper schema made here.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

select plan(8);

create temporary table t_ids (name text primary key, id uuid);

create function pg_temp.id(p_name text) returns uuid
language sql as $$ select id from t_ids where name = p_name $$;

create function pg_temp.user(p_name text) returns uuid
language plpgsql as $$
declare
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email)
    values (v_user, 'authenticated', 'authenticated', v_user::text || '@example.invalid');
  insert into t_ids values (p_name, v_user);
  return v_user;
end $$;

create function pg_temp.in_use(p_name text) returns text
language plpgsql as $$
declare
  v_id uuid := pg_temp.id(p_name);
  v_result text;
begin
  begin
    set local role service_role;
    v_result := steward.sign_in_used_by_other_app(v_id)::text;
    reset role;
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  return v_result;
end $$;

-- A household whose owner uses one login; plus logins used by nobody yet.
select pg_temp.user('owner');
select pg_temp.user('keeper_only');
select pg_temp.user('nobody');
do $$
declare
  v_household uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
begin
  set constraints all deferred;
  insert into steward.households (id, name, owner_person_id, time_zone) values (v_household, 'Oak', v_owner, 'America/Toronto');
  insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type)
    values (v_owner, v_household, pg_temp.id('owner'), 'Oak owner', 'parent', 'email');
  set constraints all immediate;
end $$;

-- 1. Without a keeper schema ------------------------------------------------------------
select is(pg_temp.in_use('owner'), 'false', 'a Steward person alone is not "another app"');
select is(pg_temp.in_use('nobody'), 'false', 'with no keeper schema, nothing else uses the login');

-- 2. With Keeper's function --------------------------------------------------------------
create schema keeper;
create table keeper.t_accounts (auth_user_id uuid primary key);
insert into keeper.t_accounts values (pg_temp.id('owner')), (pg_temp.id('keeper_only'));
create function keeper.has_account(p_auth_user_id uuid) returns boolean
language sql security definer set search_path = '' as $$
  select exists (select 1 from keeper.t_accounts where auth_user_id = p_auth_user_id)
$$;
select is(pg_temp.in_use('owner'), 'true', 'a Steward member who also has Keeper is used by another app');
select is(pg_temp.in_use('nobody'), 'false', 'a login Keeper doesn''t know is not');
create or replace function keeper.has_account(p_auth_user_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$ begin raise exception 'keeper down'; end $$;
select is(pg_temp.in_use('nobody'), 'true', 'a Keeper error counts as used (no ban)');

-- 3. sign_in_in_use keeps its answers; who may ask -----------------------------------------
drop function keeper.has_account(uuid);
select is((select steward.sign_in_in_use(pg_temp.id('owner'))::text), 'true', 'sign_in_in_use still sees the Steward person');
select ok(has_function_privilege('service_role', 'steward.sign_in_used_by_other_app(uuid)', 'EXECUTE')
          and not has_function_privilege('authenticated', 'steward.sign_in_used_by_other_app(uuid)', 'EXECUTE')
          and not has_function_privilege('anon', 'steward.sign_in_used_by_other_app(uuid)', 'EXECUTE'),
          'only the server can ask');
select ok(not has_function_privilege('authenticated', 'private.keeper_has_account(uuid)', 'EXECUTE'),
          'the Keeper helper is not callable by clients');

select * from finish();
rollback;
