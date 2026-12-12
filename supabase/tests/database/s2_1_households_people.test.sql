-- S2.1 Household and people tables with fixed limits (DIP-S2.1 §6).
-- TC-2.1-1 to TC-2.1-5 and the negative security criterion. Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(76);

-- Helper: a household with its owner (a Parent), created together. Owner checks are
-- deferred, so the inserts run deferred and the checks fire when it switches back.
create function pg_temp.make_household(p_name text, p_owner_name text) returns uuid
language plpgsql as $$
declare
  v_household uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
begin
  set constraints all deferred;
  insert into public.households (id, name, owner_person_id, time_zone)
    values (v_household, p_name, v_owner, 'America/Toronto');
  insert into public.people (id, household_id, display_name, role, sign_in_type)
    values (v_owner, v_household, p_owner_name, 'parent', 'email');
  set constraints all immediate;
  return v_household;
end $$;

create function pg_temp.add_person(p_household uuid, p_name text, p_role public.person_role default 'other_adult',
                                   p_status public.person_status default 'active') returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into public.people (id, household_id, display_name, role, sign_in_type, status, birth_date)
    values (v_id, p_household, p_name, p_role, 'none', p_status,
            case when p_role = 'child' then date '2015-06-01' end);
  return v_id;
end $$;

create function pg_temp.active_count(p_household uuid) returns bigint
language sql as $$
  select count(*) from public.people
  where household_id = p_household and status = 'active' and deleted_at is null
$$;

set constraints all immediate;

-- ---------------------------------------------------------------------------
-- AC1 / TC-2.1-1: households
-- ---------------------------------------------------------------------------
select has_table('public', 'households', 'households table exists');
select col_not_null('public', 'households', 'name', 'household name is required');
select col_not_null('public', 'households', 'owner_person_id', 'household owner is required');
select col_not_null('public', 'households', 'time_zone', 'household time zone is required');
select col_not_null('public', 'households', 'subscription_status', 'subscription status is required');
select col_not_null('public', 'households', 'parent_visibility', 'parent visibility is required');
select col_default_is('public', 'households', 'parent_visibility', 'true'::text, 'parent visibility defaults to on');
select col_default_is('public', 'households', 'subscription_status', 'unpaid'::text,
                      'a new household is unpaid');
select enum_has_labels('public', 'subscription_status', array['unpaid', 'active', 'lapsed', 'cancelled'],
                       'subscription status has exactly the four values');

create temporary table t_h1 as select pg_temp.make_household('Rivera Test Home', 'Pat Rivera') as id;
select ok((select count(*) = 1 from public.households where id = (select id from t_h1)),
          'a household and its owner can be created together');
select is((select h.owner_person_id from public.households h where h.id = (select id from t_h1)),
          (select p.id from public.people p where p.household_id = (select id from t_h1)),
          'the owner is the household''s first person');
select throws_ok(
  $$ insert into public.households (name, owner_person_id, time_zone)
     values ('Bad Zone Home', gen_random_uuid(), 'Mars/Olympus_Mons') $$,
  'P0001', 'invalid_time_zone', 'an unknown time zone is refused');

-- Login code: generated, from the alphabet, supplied values replaced.
create temporary table t_h2 as select pg_temp.make_household('Chen Test Home', 'Sam Chen') as id;
select matches((select login_code::text from public.households where id = (select id from t_h1)),
               '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$', 'the login code has 6 characters from the alphabet');
select isnt((select login_code from public.households where id = (select id from t_h1)),
            (select login_code from public.households where id = (select id from t_h2)),
            'two households get different login codes');
create function pg_temp.supplied_code() returns text language plpgsql as $$
declare v_h uuid := gen_random_uuid(); v_p uuid := gen_random_uuid(); v_code text;
begin
  set constraints all deferred;
  insert into public.households (id, name, owner_person_id, time_zone, login_code)
    values (v_h, 'Code Test Home', v_p, 'UTC', 'AAAAAA');
  insert into public.people (id, household_id, display_name, role, sign_in_type)
    values (v_p, v_h, 'Lee Code', 'parent', 'email');
  set constraints all immediate;
  select login_code into v_code from public.households where id = v_h;
  return v_code;
end $$;
select isnt(pg_temp.supplied_code(), 'AAAAAA', 'a login code supplied by a client is replaced');

-- ---------------------------------------------------------------------------
-- AC2 / TC-2.1-2: people
-- ---------------------------------------------------------------------------
select has_table('public', 'people', 'people table exists');
select col_not_null('public', 'people', 'display_name', 'display name is required');
select col_not_null('public', 'people', 'role', 'role is required');
select col_not_null('public', 'people', 'sign_in_type', 'sign-in type is required');
select col_not_null('public', 'people', 'status', 'status is required');
select col_is_null('public', 'people', 'birth_date', 'birth date column allows empty (non-children)');
select col_is_null('public', 'people', 'first_signed_in_at', 'first sign-in time allows empty');
select enum_has_labels('public', 'person_role', array['parent', 'child', 'other_adult'], 'roles are Parent, Child, Other adult');
select enum_has_labels('public', 'sign_in_type', array['email', 'username_pin', 'none'],
                       'sign-in types are email, username and PIN, no app access');
select enum_has_labels('public', 'person_status', array['active', 'removed', 'archived'],
                       'statuses are active, removed, archived');
select throws_ok(
  format($$ insert into public.people (household_id, display_name, role, sign_in_type)
            values (%L, 'Kid NoBirthday', 'child', 'none') $$, (select id from t_h1)),
  '23514', null, 'a Child without a birth date is refused');
select throws_ok(
  format($$ insert into public.people (household_id, display_name, role, sign_in_type, birth_date)
            values (%L, 'Adult WithBirthday', 'parent', 'email', '1980-01-01') $$, (select id from t_h1)),
  '23514', null, 'a Parent with a birth date is refused');
select throws_ok(
  format($$ insert into public.people (household_id, display_name, role, sign_in_type, birth_date)
            values (%L, 'Other WithBirthday', 'other_adult', 'none', '1950-01-01') $$, (select id from t_h1)),
  '23514', null, 'an Other adult with a birth date is refused');

create temporary table t_kid as select pg_temp.add_person((select id from t_h1), 'Jo Rivera', 'child') as id;
select is((select first_signed_in_at from public.people where id = (select id from t_kid)), null::timestamptz,
          'a new person has no first sign-in time');

-- First sign-in, through the trigger on auth.users.
insert into auth.users (id, aud, role, email)
  values ('00000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated', 'jo.rivera@example.invalid');
update public.people set auth_user_id = '00000000-0000-4000-8000-0000000000a1' where id = (select id from t_kid);
update auth.users set last_sign_in_at = timestamptz '2026-12-20 15:00:00+00'
  where id = '00000000-0000-4000-8000-0000000000a1';
select is((select first_signed_in_at from public.people where id = (select id from t_kid)),
          timestamptz '2026-12-20 15:00:00+00', 'the first sign-in sets the first sign-in time');
update auth.users set last_sign_in_at = timestamptz '2026-12-21 09:30:00+00'
  where id = '00000000-0000-4000-8000-0000000000a1';
select is((select first_signed_in_at from public.people where id = (select id from t_kid)),
          timestamptz '2026-12-20 15:00:00+00', 'a later sign-in leaves the first sign-in time unchanged');

-- Usernames: format and unique in the household regardless of case.
update public.people set username = 'jo_r' where id = (select id from t_kid);
select throws_ok(
  format($$ insert into public.people (household_id, display_name, role, sign_in_type, username)
            values (%L, 'Jo Again', 'other_adult', 'username_pin', 'JO_R') $$, (select id from t_h1)),
  '23514', null, 'a username outside a-z 0-9 _ is refused');
select throws_ok(
  format($$ insert into public.people (household_id, display_name, role, sign_in_type, username)
            values (%L, 'Jo Again', 'other_adult', 'username_pin', 'jo_r') $$, (select id from t_h1)),
  '23505', null, 'a username already used in the household is refused');
select lives_ok(
  format($$ insert into public.people (household_id, display_name, role, sign_in_type, username)
            values (%L, 'Jo Elsewhere', 'other_adult', 'username_pin', 'jo_r') $$, (select id from t_h2)),
  'the same username is allowed in another household');
select throws_ok(
  format($$ insert into public.people (household_id, display_name, role, sign_in_type)
            values (%L, '   ', 'other_adult', 'none') $$, (select id from t_h1)),
  '23514', null, 'a blank display name is refused');
select throws_ok(
  format($$ insert into public.people (household_id, display_name, role, sign_in_type)
            values (%L, repeat('x', 61), 'other_adult', 'none') $$, (select id from t_h1)),
  '23514', null, 'a display name over 60 characters is refused');

-- ---------------------------------------------------------------------------
-- AC3 / TC-2.1-3: at most 5 active people
-- ---------------------------------------------------------------------------
create temporary table t_full as select pg_temp.make_household('Full Test Home', 'Alex Full') as id;
create temporary table t_full_people as
  select pg_temp.add_person((select id from t_full), 'Member ' || g) as id from generate_series(1, 4) g;
select is(pg_temp.active_count((select id from t_full)), 5::bigint, 'the household has 5 active people');
select throws_ok(
  format($$ select pg_temp.add_person(%L, 'Sixth Person') $$, (select id from t_full)),
  'P0001', 'limit_reached', 'a sixth active person is refused with limit_reached');
select lives_ok(
  format($$ select pg_temp.add_person(%L, 'Former Member', 'other_adult', 'removed') $$, (select id from t_full)),
  'a person added as removed does not take a place');
select is(pg_temp.active_count((select id from t_full)), 5::bigint, 'still 5 active people');

create temporary table t_m1 as select id from t_full_people limit 1;
update public.people set status = 'removed' where id = (select id from t_m1);
select lives_ok(
  format($$ select pg_temp.add_person(%L, 'New After Removal') $$, (select id from t_full)),
  'removing a person frees a place');
select throws_ok(
  format($$ update public.people set status = 'active' where id = %L $$, (select id from t_m1)),
  'P0001', 'limit_reached', 'restoring a removed person when 5 are active is refused');

create temporary table t_m2 as select id from t_full_people offset 1 limit 1;
update public.people set status = 'archived' where id = (select id from t_m2);
select lives_ok(
  format($$ select pg_temp.add_person(%L, 'New After Archive') $$, (select id from t_full)),
  'archiving a person frees a place');

create temporary table t_m3 as select id from t_full_people offset 2 limit 1;
update public.people set deleted_at = now() where id = (select id from t_m3);
select lives_ok(
  format($$ select pg_temp.add_person(%L, 'New After Delete') $$, (select id from t_full)),
  'soft-deleting a person frees a place');
select throws_ok(
  format($$ update public.people set deleted_at = null where id = %L $$, (select id from t_m3)),
  'P0001', 'limit_reached', 'restoring a soft-deleted person when 5 are active is refused');

create temporary table t_m4 as select id from t_full_people offset 3 limit 1;
select throws_ok(
  format($$ update public.people set household_id = %L where id = %L $$, (select id from t_h2), (select id from t_m4)),
  'P0001', 'household_change_not_allowed', 'a person cannot move to another household');

-- ---------------------------------------------------------------------------
-- AC4 / TC-2.1-4: one owner, an active Parent; never zero or two
-- ---------------------------------------------------------------------------
select hasnt_column('public', 'people', 'is_owner', 'people have no owner flag of their own (two owners cannot be expressed)');
select throws_ok(
  format($$ update public.households set owner_person_id = null where id = %L $$, (select id from t_h1)),
  '23502', null, 'the owner cannot be set to nobody');
select throws_ok(
  format($$ update public.households set owner_person_id = %L where id = %L $$,
         (select owner_person_id from public.households where id = (select id from t_h2)), (select id from t_h1)),
  '23503', null, 'the owner cannot be someone from another household');

create temporary table t_owner as select owner_person_id as id from public.households where id = (select id from t_h1);
select throws_ok(
  format($$ update public.people set role = 'other_adult' where id = %L $$, (select id from t_owner)),
  'P0001', 'owner_must_be_active_parent', 'the owner cannot be changed to Other adult');
select throws_ok(
  format($$ update public.people set role = 'child', birth_date = '2012-01-01' where id = %L $$, (select id from t_owner)),
  'P0001', 'owner_must_be_active_parent', 'the owner cannot be changed to Child');
select throws_ok(
  format($$ update public.people set status = 'removed' where id = %L $$, (select id from t_owner)),
  'P0001', 'owner_must_be_active_parent', 'the owner (the only Parent) cannot be removed');
select throws_ok(
  format($$ update public.people set status = 'archived' where id = %L $$, (select id from t_owner)),
  'P0001', 'owner_must_be_active_parent', 'the owner cannot be archived');
select throws_ok(
  format($$ update public.people set deleted_at = now() where id = %L $$, (select id from t_owner)),
  'P0001', 'owner_must_be_active_parent', 'the owner cannot be soft-deleted');
select throws_ok(
  format($$ delete from public.people where id = %L $$, (select id from t_owner)),
  null, null, 'the owner''s row cannot be deleted');
select throws_ok(
  format($$ update public.households set owner_person_id = %L where id = %L $$, (select id from t_kid), (select id from t_h1)),
  'P0001', 'owner_must_be_active_parent', 'the owner cannot be handed to a Child');

create temporary table t_p2 as select pg_temp.add_person((select id from t_h1), 'Morgan Rivera', 'parent') as id;
select lives_ok(
  format($$ update public.households set owner_person_id = %L where id = %L $$, (select id from t_p2), (select id from t_h1)),
  'the owner can be handed to another active Parent');
select lives_ok(
  format($$ update public.people set role = 'other_adult' where id = %L $$, (select id from t_owner)),
  'after the hand-off, the former owner can change role');
select throws_ok(
  format($$ update public.people set status = 'removed' where id = %L $$, (select id from t_p2)),
  'P0001', 'owner_must_be_active_parent', 'the last Parent cannot be removed');

-- ---------------------------------------------------------------------------
-- AC5 / TC-2.1-5: names stored and returned exactly, through bound parameters
-- ---------------------------------------------------------------------------
-- store_name passes the name as a bound plpgsql parameter, the way the app's client
-- sends values; the name text never becomes part of the SQL.
create temporary table t_names (id uuid, typed text);
create function pg_temp.store_name(p_household uuid, p_name text) returns void language plpgsql as $$
declare v_id uuid;
begin
  insert into public.people (household_id, display_name, role, sign_in_type)
    values (p_household, p_name, 'other_adult', 'none') returning id into v_id;
  insert into t_names values (v_id, p_name);
end $$;
create temporary table t_names_home as select pg_temp.make_household('Names Test Home', 'Quinn Names') as id;
select pg_temp.store_name((select id from t_names_home), $n$O'Brien "Bobby"$n$);
select pg_temp.store_name((select id from t_names_home), $n$Robert'); DROP TABLE public.people;--$n$);
select pg_temp.store_name((select id from t_names_home), $n$50% ; -- \ _$n$);
select is((select count(*) from t_names t join public.people p on p.id = t.id and p.display_name = t.typed), 3::bigint,
          'names with quotes and SQL characters are returned exactly as typed');
select is((select count(*) from public.people where household_id = (select id from t_names_home)), 4::bigint,
          'the people table still has every row (no statement was changed)');
select is(
  (select octet_length(display_name) from public.people p join t_names t on t.id = p.id
    where t.typed like 'Robert%'),
  octet_length($n$Robert'); DROP TABLE public.people;--$n$),
  'the stored name has the same bytes as typed');

-- ---------------------------------------------------------------------------
-- Negative security criterion: closed until S2.4
-- ---------------------------------------------------------------------------
select ok((select bool_and(c.relrowsecurity) from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relname in ('households', 'people', 'currency')),
          'row level security is on for households, people and currency');
select is((select count(*) from pg_policies where schemaname = 'public'
            and tablename in ('households', 'people', 'currency')), 0::bigint,
          'no access policies yet (S2.4 adds them)');
set local role anon;
select is((select count(*) from public.people), 0::bigint, 'anon sees no people');
select is((select count(*) from public.households), 0::bigint, 'anon sees no households');
select is((select count(*) from public.currency), 0::bigint, 'anon sees no currencies');
reset role;
set local role authenticated;
select is((select count(*) from public.people), 0::bigint, 'a signed-in user sees no people');
select throws_ok(
  $$ insert into public.people (household_id, display_name, role, sign_in_type)
     values (gen_random_uuid(), 'Sneaky Insert', 'other_adult', 'none') $$,
  '42501', null, 'a signed-in user cannot insert people');
reset role;
select ok(not has_schema_privilege('anon', 'private', 'USAGE')
          and not has_schema_privilege('authenticated', 'private', 'USAGE'),
          'anon and authenticated cannot use the private schema');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'private'
              and (has_function_privilege('anon', p.oid, 'EXECUTE')
                   or has_function_privilege('authenticated', p.oid, 'EXECUTE'))), 0::bigint,
          'anon and authenticated cannot run any private function');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'private' and p.prosecdef
              and not coalesce('search_path=""' = any(p.proconfig), false)), 0::bigint,
          'every security definer function has an empty search_path');
select is((select array_agg(p.proname::text order by p.proname) from pg_proc p
            join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'private' and p.prosecdef
              and p.proname in ('check_people_limit', 'check_household_owner', 'set_login_code',
                                'set_first_signed_in_at', 'check_time_zone')),
          array['check_household_owner', 'check_people_limit', 'set_first_signed_in_at', 'set_login_code'],
          'the limit, owner, login code and first sign-in functions run as definer; the time zone check does not');
select has_trigger('auth', 'users', 'on_auth_user_signed_in', 'the first sign-in trigger is on auth.users');
select ok((select count(*) >= 150 from public.currency) and exists (select 1 from public.currency where code = 'CAD'),
          'currencies are seeded from ISO 4217');
select ok(not exists (select 1 from public.currency where code in ('XAU', 'XXX', 'XTS', 'USN', 'CLF')),
          'metals, testing codes and funds are not seeded');

select * from finish();
rollback;
