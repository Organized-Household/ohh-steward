-- S4.6 Owner 18+ attestation at registration (DIP-S4.6 D-5). Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted database).
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'age attestation tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(51);

-- Helpers ---------------------------------------------------------------------------
create temporary table t_ids (name text primary key, id uuid);

create function pg_temp.id(p_name text) returns uuid
language sql as $$ select id from t_ids where name = p_name $$;

create function pg_temp.new_user(p_name text) returns uuid
language plpgsql as $$
declare
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email)
    values (v_user, 'authenticated', 'authenticated', v_user::text || '@example.invalid');
  insert into t_ids values (p_name, v_user);
  return v_user;
end $$;

-- Runs register_household as the server with the given wording version: the household id,
-- or 'error:<sqlstate>:<message>'.
create function pg_temp.register(p_user text, p_first text, p_last text, p_version text) returns text
language plpgsql as $$
declare
  v_user uuid := pg_temp.id(p_user);
  v_result text;
begin
  begin
    set local role service_role;
    v_result := steward.register_household(v_user, p_first, p_last,
                                          'family'::steward.plan_kind, 'monthly'::steward.billing_period,
                                          'America/Toronto', p_version)::text;
    reset role;
  exception when others then
    reset role;
    v_result := 'error:' || sqlstate || ':' || sqlerrm;
  end;
  return v_result;
end $$;

-- Runs a statement under a role: 'ok', or 'error:<sqlstate>'.
create function pg_temp.try_as(p_role text, p_sql text) returns text
language plpgsql as $$
declare
  v_result text := 'ok';
begin
  begin
    execute format('set local role %I', p_role);
    execute p_sql;
    reset role;
  exception when others then
    reset role;
    v_result := 'error:' || sqlstate;
  end;
  return v_result;
end $$;

create function pg_temp.counts() returns text
language sql as $$
  select (select count(*) from steward.households)::text || '/' ||
         (select count(*) from steward.people)::text || '/' ||
         (select count(*) from steward.budgets)::text || '/' ||
         (select count(*) from private.age_attestations)::text
$$;

-- Setup ---------------------------------------------------------------------------
select is(pg_temp.new_user('rowan')::text is not null, true, 'setup: Rowan has an Auth user');
select is(pg_temp.new_user('ivy')::text is not null, true, 'setup: Ivy has an Auth user');
select is(pg_temp.new_user('quinn')::text is not null, true, 'setup: Quinn has an Auth user');
select is(pg_temp.new_user('sage')::text is not null, true, 'setup: Sage has an Auth user');

-- 1. The wording on record (B-1) -----------------------------------------------------------
select is((select wording from private.age_attestation_wordings where version = 'age-18-v1'),
          'I''m 18 or older, and I''m the adult setting up this household.',
          'age-18-v1 keeps the exact words shown on the sign-up page');
select is((select wording from private.age_attestation_wordings where version = 'age-18-individual-v1'),
          'I''m 18 or older, and I''m setting up this account.',
          'age-18-individual-v1 keeps the exact words shown on the Individual sign-up page (DIP-STEW-142 D-3)');

-- 2. Only the server may run the function, and only the new form exists -------------------
select is(has_function_privilege('anon',
            'steward.register_household(uuid, text, text, steward.plan_kind, steward.billing_period, text, text, text)', 'EXECUTE'),
          false, 'a visitor cannot run register_household');
select is(has_function_privilege('authenticated',
            'steward.register_household(uuid, text, text, steward.plan_kind, steward.billing_period, text, text, text)', 'EXECUTE'),
          false, 'a signed-in user cannot run register_household');
select is(has_function_privilege('public',
            'steward.register_household(uuid, text, text, steward.plan_kind, steward.billing_period, text, text, text)', 'EXECUTE'),
          false, 'no one by default can run register_household');
select is(has_function_privilege('service_role',
            'steward.register_household(uuid, text, text, steward.plan_kind, steward.billing_period, text, text, text)', 'EXECUTE'),
          true, 'the server can run register_household');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'steward' and p.proname = 'register_household'),
          1, 'only one register_household exists');
select is(to_regprocedure('steward.register_household(uuid, text, text, steward.plan_kind, steward.billing_period, text)'),
          null, 'the old form without the 18+ statement is gone');
select is((select prosecdef from pg_proc where oid =
            'steward.register_household(uuid, text, text, steward.plan_kind, steward.billing_period, text, text, text)'::regprocedure),
          true, 'register_household still runs as its owner');
select is((select array_to_string(proconfig, ',') from pg_proc where oid =
            'steward.register_household(uuid, text, text, steward.plan_kind, steward.billing_period, text, text, text)'::regprocedure),
          'search_path=""', 'register_household keeps an empty search path');

-- 3. AC2: no 18+ statement, nothing created -------------------------------------------------
select matches(pg_temp.register('rowan', 'Rowan', 'Larch', null),
               '^error:22023:age_not_confirmed$', 'no wording version is refused');
select is(pg_temp.counts(), '0/0/0/0', 'and nothing is created');
select matches(pg_temp.register('rowan', 'Rowan', 'Larch', 'age-18-v0'),
               '^error:22023:age_not_confirmed$', 'an unknown wording version is refused');
select matches(pg_temp.register('rowan', 'Rowan', 'Larch', ''),
               '^error:22023:age_not_confirmed$', 'an empty wording version is refused');
select is(pg_temp.counts(), '0/0/0/0', 'and still nothing is created');

-- 4. AC3: the statement is saved with the household ------------------------------------------
select is(pg_temp.register('rowan', 'Rowan', 'Larch', 'age-18-v1') ~ '^[0-9a-f-]{36}$', true,
          'with age-18-v1 the household is made');
insert into t_ids select 'larch', household_id from steward.people where auth_user_id = pg_temp.id('rowan');
insert into t_ids select 'rowan_person', id from steward.people where auth_user_id = pg_temp.id('rowan');
select is((select count(*)::int from private.age_attestations), 1, 'one statement is saved');
select is((select household_id from private.age_attestations), pg_temp.id('larch'),
          'it is for the new household');
select is((select person_id from private.age_attestations), pg_temp.id('rowan_person'),
          'it names the owner who ticked it');
select is((select wording_version from private.age_attestations), 'age-18-v1', 'it names the wording version');
select is((select attested_at from private.age_attestations), now(),
          'it is dated by the database, in the same transaction');
select is((select owner_person_id from steward.households where id = pg_temp.id('larch')),
          pg_temp.id('rowan_person'), 'the person on the statement is the owner');
select matches(pg_temp.register('rowan', 'Rowan', 'Larch', 'age-18-v1'),
               '^error:P0001:already_registered$', 'a second registration for the same sign-in is still refused');
select is((select count(*)::int from private.age_attestations), 1, 'and adds no second statement');
select is(pg_temp.try_as('postgres', format(
            'insert into private.age_attestations (household_id, person_id, wording_version) values (%L, %L, %L)',
            pg_temp.id('larch'), pg_temp.id('rowan_person'), 'age-18-v1')),
          'error:23505', 'a household has at most one statement');
select is(pg_temp.try_as('postgres', format(
            'update private.age_attestations set wording_version = %L where household_id = %L',
            'made-up', pg_temp.id('larch'))),
          'error:23503', 'a statement must name a known wording');

-- 4b. DIP-STEW-142 D-3: the Individual wording is accepted and saved as its own version -------
select is(pg_temp.register('sage', 'Sage', 'Holt', 'age-18-individual-v1') ~ '^[0-9a-f-]{36}$', true,
          'with age-18-individual-v1 the account is made');
select is((select a.wording_version from private.age_attestations a
             join steward.people p on p.household_id = a.household_id
           where p.auth_user_id = pg_temp.id('sage')),
          'age-18-individual-v1', 'the statement names the Individual wording version');

-- 5. AC4: no birth date anywhere on the owner path --------------------------------------------
select is((select count(*)::int from information_schema.columns
           where (table_schema, table_name) in (('steward', 'households'), ('private', 'age_attestations'))
             and (column_name like '%birth%' or data_type = 'date')),
          0, 'neither the household nor the statement holds a birth date');
select is((select count(*)::int from pg_proc p, unnest(p.proargnames) as arg
           where p.oid = 'steward.register_household(uuid, text, text, steward.plan_kind, steward.billing_period, text, text, text)'::regprocedure
             and arg like '%birth%'),
          0, 'register_household takes no birth date');
select is((select count(*)::int from information_schema.columns
           where table_schema = 'private' and table_name = 'age_attestations'
             and column_name in ('email', 'name', 'display_name', 'ip', 'ip_address', 'first_name', 'last_name')),
          0, 'the statement holds no name, email or address');

-- 6. No app or browser can read or change either table ---------------------------------------
select is(pg_temp.try_as('authenticated', 'select count(*) from private.age_attestations'), 'error:42501',
          'a signed-in user cannot read the statements');
select is(pg_temp.try_as('anon', 'select count(*) from private.age_attestations'), 'error:42501',
          'a visitor cannot read the statements');
select is(pg_temp.try_as('authenticated', 'select count(*) from private.age_attestation_wordings'), 'error:42501',
          'a signed-in user cannot read the wordings table');
select is(pg_temp.try_as('anon', 'select count(*) from private.age_attestation_wordings'), 'error:42501',
          'a visitor cannot read the wordings table');
select is(pg_temp.try_as('authenticated', format(
            'insert into private.age_attestations (household_id, wording_version) values (%L, %L)',
            pg_temp.id('larch'), 'age-18-v1')), 'error:42501', 'a signed-in user cannot add a statement');
select is(pg_temp.try_as('authenticated', 'update private.age_attestations set wording_version = ''age-18-v1'''),
          'error:42501', 'a signed-in user cannot change a statement');
select is(pg_temp.try_as('authenticated', 'delete from private.age_attestations'), 'error:42501',
          'a signed-in user cannot delete a statement');
select is(pg_temp.try_as('authenticated', 'update private.age_attestation_wordings set wording = ''x'''),
          'error:42501', 'a signed-in user cannot change a wording');
select is((select count(*)::int from information_schema.role_table_grants
           where table_schema = 'private' and table_name in ('age_attestations', 'age_attestation_wordings')
             and grantee in ('anon', 'authenticated', 'PUBLIC')),
          0, 'neither table grants anything to client roles');
select is((select bool_and(relrowsecurity) from pg_class
           where oid in ('private.age_attestations'::regclass, 'private.age_attestation_wordings'::regclass)),
          true, 'both tables have row level security on');

-- 7. What happens to the statement later (B-2) -------------------------------------------------
-- Ivy registers too; Quinn joins Ivy's household as a parent and takes over as owner (S3.4 hand-off),
-- then Ivy's person row is removed as when she deletes her account.
select is(pg_temp.register('ivy', 'Ivy', 'Rowe', 'age-18-v1') ~ '^[0-9a-f-]{36}$', true, 'setup: Ivy registers');
insert into t_ids select 'rowe', household_id from steward.people where auth_user_id = pg_temp.id('ivy');
insert into t_ids select 'ivy_person', id from steward.people where auth_user_id = pg_temp.id('ivy');
insert into t_ids values ('quinn_person', gen_random_uuid());
insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type)
  values (pg_temp.id('quinn_person'), pg_temp.id('rowe'), pg_temp.id('quinn'), 'Quinn', 'parent', 'email');
update steward.households set owner_person_id = pg_temp.id('quinn_person') where id = pg_temp.id('rowe');
select is(pg_temp.try_as('postgres', format('delete from steward.people where id = %L', pg_temp.id('ivy_person'))),
          'ok', 'setup: Ivy''s person row is removed');
select is((select person_id from private.age_attestations where household_id = pg_temp.id('rowe')), null,
          'the statement stays with the household, with the person cleared');
select is((select wording_version || '/' || (attested_at is not null)::text
           from private.age_attestations where household_id = pg_temp.id('rowe')),
          'age-18-v1/true', 'and keeps its wording and time');
select is(pg_temp.try_as('postgres', format('delete from steward.households where id = %L', pg_temp.id('larch'))),
          'ok', 'setup: the Larch household is deleted');
select is((select count(*)::int from private.age_attestations where household_id = pg_temp.id('larch')), 0,
          'deleting the household removes its statement');

select * from finish();
rollback;
