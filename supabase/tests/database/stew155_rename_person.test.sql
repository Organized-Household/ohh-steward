-- STEW-155 Edit a person's name (DIP-STEW-155 Tests). Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted
-- database), like the S2.5 access suite. The whole file stops here, which CI reports as a failure.
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'rename person tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(50);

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

create function pg_temp.name_of(p_person text) returns text
language sql as $$ select display_name from steward.people where id = pg_temp.id(p_person) $$;

create function pg_temp.name_events(p_person text) returns bigint
language sql as $$
  select count(*) from steward.audit_events where kind = 'name_changed' and row_id = pg_temp.id(p_person)
$$;

-- Runs rename_person as the named caller under `authenticated`: the saved name or the SQLSTATE.
create function pg_temp.rename_as(p_caller text, p_target uuid, p_name text) returns text
language plpgsql as $$
declare
  v_user uuid;
  v_result text;
begin
  select auth_user_id into v_user from steward.people where id = pg_temp.id(p_caller);
  perform set_config('request.jwt.claims', json_build_object('sub', coalesce(v_user, gen_random_uuid()))::text, true);
  begin
    set local role authenticated;
    v_result := coalesce(steward.rename_person(p_target, p_name), '<null>');
    reset role;
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  return v_result;
end $$;

-- Runs one statement as the named caller under `authenticated`: 'ok' or the SQLSTATE.
create function pg_temp.try_as(p_caller text, p_sql text) returns text
language plpgsql as $$
declare
  v_user uuid;
  v_result text := 'ok';
begin
  select auth_user_id into v_user from steward.people where id = pg_temp.id(p_caller);
  perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
  begin
    set local role authenticated;
    execute p_sql;
    reset role;
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  return v_result;
end $$;

-- Invented households (at most five people each): a: owner, second parent, another adult, a child
-- under 18 and a grown child; b: another family; c: owner, two more parents, a removed parent and a
-- deleted adult.
do $$
begin
  perform pg_temp.make_household('a', 'Avery');
  perform pg_temp.add_person('a', 'Blake', 'parent');
  perform pg_temp.add_person('a', 'Casey', 'other_adult');
  perform pg_temp.add_person('a', 'Sam', 'child', (current_date - interval '11 years')::date);
  update steward.people set sign_in_type = 'username_pin', username = 'sam_oak' where id = pg_temp.id('Sam');
  perform pg_temp.add_person('a', 'Jules', 'child', (current_date - interval '19 years')::date);
  perform pg_temp.make_household('b', 'Pat');
  perform pg_temp.add_person('b', 'Quinn', 'child', (current_date - interval '9 years')::date);
  perform pg_temp.make_household('c', 'Olive');
  -- Rory is removed before the second parent joins: a family has at most 2 active parents (STEW-161).
  perform pg_temp.add_person('c', 'Rory', 'parent');
  update steward.people set status = 'removed' where id = pg_temp.id('Rory');
  perform pg_temp.add_person('c', 'Morgan', 'parent');
  -- c has 3 parents, as a household from before STEW-161 can (B-2 (a)). The limit trigger is off
  -- only while Nico is set up.
  alter table steward.people disable trigger people_limit;
  perform pg_temp.add_person('c', 'Nico', 'parent');
  alter table steward.people enable trigger people_limit;
  perform pg_temp.add_person('c', 'Dana', 'other_adult');
  update steward.people set status = 'removed', deleted_at = now() where id = pg_temp.id('Dana');
end $$;

-- Shape and grants (D-1) ---------------------------------------------------------------
select has_function('steward', 'rename_person', array['uuid', 'text'], 'rename_person(uuid, text) exists');
select is_definer('steward', 'rename_person', array['uuid', 'text'], 'rename_person is security definer');
select ok((select proconfig from pg_proc where oid = 'steward.rename_person(uuid, text)'::regprocedure)
          @> array['search_path=""'], 'rename_person pins an empty search_path');
select ok(not has_function_privilege('anon', 'steward.rename_person(uuid, text)', 'EXECUTE'), 'anon cannot run rename_person');
select ok(not has_function_privilege('public', 'steward.rename_person(uuid, text)', 'EXECUTE'), 'public cannot run rename_person');
select ok(has_function_privilege('authenticated', 'steward.rename_person(uuid, text)', 'EXECUTE'), 'authenticated can run rename_person');

-- The owner renames anyone in the household (D-1, AC1) ----------------------------------
select is(pg_temp.rename_as('Avery', pg_temp.id('Sam'), 'Sammy'), 'Sammy', 'the owner renames a child');
select is(pg_temp.name_of('Sam'), 'Sammy', 'the new name is stored, so it shows everywhere');
select is(pg_temp.rename_as('Avery', pg_temp.id('Casey'), 'Casey Ann'), 'Casey Ann', 'the owner renames another adult');
select is(pg_temp.rename_as('Avery', pg_temp.id('Blake'), 'Blake Lee'), 'Blake Lee', 'the owner renames another parent');
select is(pg_temp.rename_as('Avery', pg_temp.id('Jules'), 'Jules Bo'), 'Jules Bo', 'the owner renames a grown child');
select is(pg_temp.rename_as('Avery', pg_temp.id('Avery'), 'Avery Kim'), 'Avery Kim', 'the owner renames themselves');

-- A second parent (AC2) ---------------------------------------------------------------
select is(pg_temp.rename_as('Blake', pg_temp.id('Sam'), 'Sam'), 'Sam', 'a second parent renames a child');
select is(pg_temp.rename_as('Blake', pg_temp.id('Casey'), 'Casey'), 'Casey', 'a second parent renames another adult');
select is(pg_temp.rename_as('Blake', pg_temp.id('Avery'), 'Nope'), '42501', 'a second parent cannot rename the owner');
select is(pg_temp.rename_as('Nico', pg_temp.id('Morgan'), 'Nope'), '42501', 'a second parent cannot rename another parent who is not the owner');
select is(pg_temp.name_of('Avery'), 'Avery Kim', 'a refused rename leaves the name as it was');
select is(pg_temp.rename_as('Blake', pg_temp.id('Blake'), 'Blake'), 'Blake', 'a second parent renames themselves');

-- Everyone renames themselves, children included; others only themselves (AC3) -----------
select is(pg_temp.rename_as('Casey', pg_temp.id('Casey'), 'Cass'), 'Cass', 'another adult renames themselves');
select is(pg_temp.rename_as('Casey', pg_temp.id('Sam'), 'Nope'), '42501', 'another adult cannot rename a child');
select is(pg_temp.rename_as('Jules', pg_temp.id('Jules'), 'Jules'), 'Jules', 'a grown child renames themselves');
select is(pg_temp.rename_as('Jules', pg_temp.id('Sam'), 'Nope'), '42501', 'a grown child cannot rename someone else');
select is(pg_temp.rename_as('Sam', pg_temp.id('Sam'), 'Sammy'), 'Sammy', 'a child under 18 renames themselves');
select is(pg_temp.rename_as('Sam', pg_temp.id('Casey'), 'Nope'), '42501', 'a child under 18 cannot rename someone else');
select is(pg_temp.rename_as('Sam', pg_temp.id('Jules'), 'Nope'), '42501', 'a child under 18 cannot rename a sibling');

-- Other households, removed, deleted and unknown people (D-1, B-1 (a)) ---------------------
select is(pg_temp.rename_as('Avery', pg_temp.id('Quinn'), 'Nope'), '42501', 'a parent cannot rename someone in another household');
select is(pg_temp.rename_as('Pat', pg_temp.id('Sam'), 'Nope'), '42501', 'another household''s owner cannot rename this household''s child');
select is(pg_temp.name_of('Quinn'), 'Quinn', 'the other household''s child keeps their name');
select is(pg_temp.rename_as('Olive', pg_temp.id('Rory'), 'Nope'), '42501', 'a removed person cannot be renamed');
select is(pg_temp.rename_as('Rory', pg_temp.id('Rory'), 'Nope'), '42501', 'a removed person cannot rename themselves');
select is(pg_temp.rename_as('Olive', pg_temp.id('Dana'), 'Nope'), '42501', 'a deleted person cannot be renamed');
select is(pg_temp.rename_as('Avery', gen_random_uuid(), 'Nope'), '42501', 'an unknown id is refused the same way');
select is(pg_temp.rename_as('Avery', null, 'Nope'), '42501', 'no id is refused');

-- Name rules (D-2) ------------------------------------------------------------------------
select is(pg_temp.rename_as('Avery', pg_temp.id('Sam'), ''), '22023', 'an empty name is refused');
select is(pg_temp.rename_as('Avery', pg_temp.id('Sam'), '   '), '22023', 'a name of spaces is refused');
select is(pg_temp.rename_as('Avery', pg_temp.id('Sam'), null), '22023', 'no name is refused');
select is(pg_temp.rename_as('Avery', pg_temp.id('Sam'), repeat('x', 61)), '22023', 'a name over 60 characters is refused');
select is(pg_temp.rename_as('Avery', pg_temp.id('Sam'), repeat('y', 60)), repeat('y', 60), 'a name of 60 characters is saved');
select is(pg_temp.rename_as('Avery', pg_temp.id('Sam'), '  Leo  '), 'Leo', 'the name is trimmed');
select is(pg_temp.name_of('Sam'), 'Leo', 'the trimmed name is what is stored');

-- Sign-in, username and role are untouched (owner, Dec 15: children can't change their username) --
select ok((select role = 'child' and sign_in_type = 'username_pin' and status = 'active' and username = 'sam_oak'
           from steward.people where id = pg_temp.id('Sam')), 'renaming changes no role, status, username or sign-in');
select ok(not has_column_privilege('authenticated', 'steward.people', 'username', 'UPDATE'),
          'the app has no update right on usernames');
select is(pg_temp.try_as('Sam', format('update steward.people set username = %L where id = %L', 'sam_new', pg_temp.id('Sam'))),
          '42501', 'a child cannot change their own username directly');

-- History (D-3, B-2 (b), AC1) ---------------------------------------------------------------
select ok((select count(*) = 1 from steward.audit_events
           where kind = 'name_changed' and row_id = pg_temp.id('Casey')
             and actor_person_id = pg_temp.id('Avery') and before is null and after = '{}'::jsonb),
          'a name change is in history with who did it and no name text');
select is((select count(*) from steward.audit_events where kind = 'name_changed'
           and (before::text ilike '%Sam%' or after::text ilike '%Sam%' or before::text ilike '%Leo%' or after::text ilike '%Leo%')),
          0::bigint, 'history keeps no old or new name');
select is((select pg_temp.name_events('Avery')), 1::bigint, 'refused renames add nothing to history');
do $$ begin perform set_config('t.before', pg_temp.name_events('Blake')::text, true); end $$;
select is(pg_temp.rename_as('Avery', pg_temp.id('Blake'), 'Blake'), 'Blake', 'saving the same name succeeds');
select is(pg_temp.name_events('Blake')::text, current_setting('t.before'), 'saving the same name adds nothing to history');

-- The app still cannot change a name directly; S3.7's session rules hold -------------------
select is(pg_temp.try_as('Avery', format('update steward.people set display_name = %L where id = %L', 'Hack', pg_temp.id('Sam'))),
          '42501', 'a direct update of a name is refused');
insert into private.temporary_passwords (person_id, set_by) values (pg_temp.id('Casey'), pg_temp.id('Avery'));
select is(pg_temp.rename_as('Casey', pg_temp.id('Casey'), 'Nope'), '42501', 'rename_person is refused while a temporary password stands');

select * from finish();
rollback;
