-- STEW-191 Steward's objects live in the steward schema (DIP-STEW-191 Tests). Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

select plan(11);

-- Helpers ---------------------------------------------------------------------------
create temporary table t_users (name text primary key, user_id uuid, household_id uuid);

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
    values (v_owner, v_household, v_user, p_name || ' owner', 'parent', 'email');
  set constraints all immediate;
  insert into t_users values (p_name, v_user, v_household);
  return v_household;
end $$;

create function pg_temp.value_as(p_name text, p_sql text) returns text
language plpgsql as $$
declare
  v_user uuid;
  v_result text;
begin
  select user_id into v_user from t_users where name = p_name;
  perform set_config('request.jwt.claims', coalesce(json_build_object('sub', v_user)::text, ''), true);
  begin
    if p_name is null then
      set local role anon;
    else
      set local role authenticated;
    end if;
    execute p_sql into v_result;
    reset role;
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

select pg_temp.make_household('Ash');
select pg_temp.make_household('Birch');

-- 1. Where things are (D-1, D-2) --------------------------------------------------------
select ok(to_regnamespace('steward') is not null, 'the steward schema exists');
select ok(to_regclass('steward.households') is not null and to_regclass('steward.balance_record_totals') is not null
          and to_regprocedure('steward.my_household_currency()') is not null,
          'tables, views and functions are in steward');
select is((select count(*)::int from pg_class c
           where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
             and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')),
          0, 'no Steward table or view is left in public');
select is((select count(*)::int from pg_proc p
           where p.pronamespace = 'public'::regnamespace
             and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')),
          0, 'no Steward function is left in public');
select is((select count(*)::int from pg_type t
           where t.typnamespace = 'public'::regnamespace and t.typtype in ('e', 'd')
             and not exists (select 1 from pg_depend d where d.classid = 'pg_type'::regclass and d.objid = t.oid and d.deptype = 'e')),
          0, 'no Steward type is left in public');
select is((select count(*)::int from pg_proc p
           where p.pronamespace in ('steward'::regnamespace, 'private'::regnamespace) and p.prosrc ~ 'public\.'),
          0, 'no function body names public.');

-- 2. Access (D-1 step 1) -----------------------------------------------------------------
select ok(has_schema_privilege('anon', 'steward', 'USAGE') and has_schema_privilege('authenticated', 'steward', 'USAGE')
          and has_schema_privilege('service_role', 'steward', 'USAGE'),
          'the API roles can use the steward schema');
select is(pg_temp.value_as(null, $$ select count(*)::text from steward.people $$), '0',
          'visitors still read no people (RLS moved with the table)');

-- 3. It still works under RLS and definer functions -----------------------------------------
select is(pg_temp.value_as('Ash', $$ select string_agg(name, ',') from steward.households $$),
          'Ash', 'a member sees only their own household');
select is(pg_temp.value_as('Ash', $$ select currency || '|' || can_change from steward.my_household_currency() $$),
          'CAD|true', 'a definer function that reads moved tables still answers');
select is((select tgfoid::regprocedure::text from pg_trigger where tgname = 'on_auth_user_signed_in'),
          'private.set_first_signed_in_at()', 'the sign-in trigger on auth.users is unchanged');

select * from finish();
rollback;
