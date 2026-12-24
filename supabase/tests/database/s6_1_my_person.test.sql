-- S6.1 Menu: who is signed in (DIP-S6.1 D-1, §6).
-- TC-6.1-1 and TC-6.1-3 at the database. Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

select plan(16);

-- Helpers ---------------------------------------------------------------------------
create temporary table t_ids (name text primary key, id uuid);
create temporary table t_users (name text primary key, user_id uuid);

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
  insert into t_users values (p_owner, v_user);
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
  insert into t_users values (p_name, v_user);
  return v_id;
end $$;

create function pg_temp.add_stranger(p_name text) returns uuid
language plpgsql as $$
declare
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email)
    values (v_user, 'authenticated', 'authenticated', v_user::text || '@example.invalid');
  insert into t_users values (p_name, v_user);
  return v_user;
end $$;

-- Runs my_person() as the named account under `authenticated`: each row as
-- 'name/role/is_owner', joined with ';' in a fixed order; '' for no row.
create function pg_temp.me_as(p_name text) returns text
language plpgsql as $$
declare
  v_user uuid;
  v_result text;
begin
  select user_id into v_user from t_users where name = p_name;
  perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
  begin
    set local role authenticated;
    select coalesce(string_agg(m.display_name || '/' || m.role || '/' || m.is_owner, ';'
                               order by m.display_name), '')
      into v_result
      from steward.my_person() m;
    reset role;
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

-- Setup: household a with parent Avery (owner), parent Blake, other adult Gran and
-- child Sam (11), plus Rory (other adult, removed) and Dana (other adult, deleted);
-- household b with parent Pat; an account Quinn with no person. Invented names.
select pg_temp.make_household('a', 'Avery');
select pg_temp.add_person('a', 'Blake', 'parent');
select pg_temp.add_person('a', 'Gran', 'other_adult');
select pg_temp.add_person('a', 'Sam', 'child', (current_date - interval '11 years')::date);
-- Rory is removed before Dana is added, so the household stays within 5 active people.
select pg_temp.add_person('a', 'Rory', 'other_adult');
update steward.people set status = 'removed' where id = pg_temp.id('Rory');
select pg_temp.add_person('a', 'Dana', 'other_adult');
update steward.people set deleted_at = now() where id = pg_temp.id('Dana');
select pg_temp.make_household('b', 'Pat');
select pg_temp.add_stranger('Quinn');

-- Shape -------------------------------------------------------------------------------
select ok(
  (select pg_get_function_result(p.oid) from pg_proc p
     where p.oid = 'steward.my_person()'::regprocedure)
  = 'TABLE(display_name text, role person_role, is_owner boolean, person_id uuid, is_minor boolean, body_font text, color_pair text)',
  'my_person() returns display_name, role, is_owner, person_id, is_minor, the caller''s own body_font and color_pair only (batch 2 people-columns fix; S1.7; STEW-144)');
select ok((select prosecdef from pg_proc where oid = 'steward.my_person()'::regprocedure),
  'my_person() is security definer');
select ok((select proconfig @> array['search_path=""'] from pg_proc
             where oid = 'steward.my_person()'::regprocedure),
  'my_person() has an empty search_path');

-- Grants --------------------------------------------------------------------------------
select ok(has_function_privilege('authenticated', 'steward.my_person()', 'EXECUTE'),
  'signed-in callers can run my_person()');
select ok(not has_function_privilege('anon', 'steward.my_person()', 'EXECUTE'),
  'anonymous callers cannot run my_person()');
select ok(not exists (
    select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    where p.oid = 'steward.my_person()'::regprocedure and a.grantee = 0),
  'my_person() is not granted to public');

-- TC-6.1-1: each person gets their own row ------------------------------------------
select is(pg_temp.me_as('Avery'), 'Avery/parent/true', 'the owner gets their own row, owner flag on');
select is(pg_temp.me_as('Blake'), 'Blake/parent/false', 'a second parent gets their own row, owner flag off');
select is(pg_temp.me_as('Gran'), 'Gran/other_adult/false', 'an other adult gets their own row');
select is(pg_temp.me_as('Sam'), 'Sam/child/false', 'a child gets their own row');
select ok(
  pg_temp.me_as('Avery') not like '%;%' and pg_temp.me_as('Blake') not like '%;%'
  and pg_temp.me_as('Gran') not like '%;%' and pg_temp.me_as('Sam') not like '%;%',
  'each of them gets exactly one row');

-- TC-6.1-3 and security: nobody else's row, no row without an active person ----------
select is(pg_temp.me_as('Quinn'), '', 'an account with no person gets no row');
select is(pg_temp.me_as('Rory'), '', 'a removed person gets no row');
select is(pg_temp.me_as('Dana'), '', 'a deleted person gets no row');
select is(pg_temp.me_as('Pat'), 'Pat/parent/true', 'a parent of another household gets only their own row');
select ok(not has_column_privilege('authenticated', 'steward.people', 'auth_user_id', 'SELECT'),
  'signed-in callers still cannot read people.auth_user_id');

select * from finish();
rollback;
