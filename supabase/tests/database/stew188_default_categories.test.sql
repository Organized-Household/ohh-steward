-- STEW-188 Default categories from a database table (DIP-STEW-188 Tests). Invented names only.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

select plan(30);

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

-- Runs one query as the named account under `authenticated` (or as `anon` for null); its single
-- text value, or the error code.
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

-- Live categories of a household as 'name:kind', in name order.
create function pg_temp.live(p_household text) returns text
language sql as $$
  select coalesce(string_agg(c.name || ':' || c.kind, ',' order by lower(btrim(c.name)) collate "C"), '')
  from steward.categories c
  where c.household_id = pg_temp.id(p_household) and c.deleted_at is null
$$;

-- Setup: household a with parent Avery (owner), parent Blake, other adult Gran and child Sam (11);
-- household b with parent Pat.
select pg_temp.make_household('a', 'Avery');
select pg_temp.add_person('a', 'Blake', 'parent');
select pg_temp.add_person('a', 'Gran', 'other_adult');
select pg_temp.add_person('a', 'Sam', 'child', (current_date - interval '11 years')::date);
select pg_temp.make_household('b', 'Pat');

-- The seeded list (D-1) ----------------------------------------------------------------
select is((select string_agg(name, ',' order by sort_order) from steward.default_categories),
  'Groceries,Eating out,Transport,Home,Bills,Fun,School,Clothes,Gifts,Savings,Charity,Investment,Other',
  'the list holds the 13 starter names in order, Charity and Investment before Other');
select is((select string_agg(distinct kind::text, ',') from steward.default_categories), 'expense',
  'every seeded name is Money out');
select ok((select bool_and(active) from steward.default_categories), 'every seeded name is active');
select throws_ok($$insert into steward.default_categories (name, sort_order) values (' groceries', 5)$$, '23505',
  null, 'the list cannot hold the same name twice, ignoring case and outer spaces');

-- Privileges ------------------------------------------------------------------------------
select ok(not has_any_column_privilege('anon', 'steward.default_categories', 'SELECT'),
  'anonymous callers cannot read the list');
select ok(has_column_privilege('authenticated', 'steward.default_categories', 'name', 'SELECT')
  and has_column_privilege('authenticated', 'steward.default_categories', 'kind', 'SELECT')
  and has_column_privilege('authenticated', 'steward.default_categories', 'sort_order', 'SELECT'),
  'signed-in callers may read name, kind and sort_order');
select ok(not has_column_privilege('authenticated', 'steward.default_categories', 'active', 'SELECT')
  and not has_column_privilege('authenticated', 'steward.default_categories', 'id', 'SELECT')
  and not has_column_privilege('authenticated', 'steward.default_categories', 'created_at', 'SELECT'),
  'signed-in callers may not read id, active or created_at');
select ok(not has_any_column_privilege('authenticated', 'steward.default_categories', 'INSERT')
  and not has_any_column_privilege('authenticated', 'steward.default_categories', 'UPDATE')
  and not has_table_privilege('authenticated', 'steward.default_categories', 'DELETE')
  and not has_any_column_privilege('anon', 'steward.default_categories', 'INSERT')
  and not has_any_column_privilege('anon', 'steward.default_categories', 'UPDATE')
  and not has_table_privilege('anon', 'steward.default_categories', 'DELETE'),
  'nobody writes the list through the API');
select ok((select prosecdef from pg_proc where oid = 'steward.add_default_categories(text[])'::regprocedure),
  'add_default_categories() is security definer');
select ok((select proconfig @> array['search_path=""'] from pg_proc
           where oid = 'steward.add_default_categories(text[])'::regprocedure),
  'add_default_categories() has an empty search_path');
select ok(has_function_privilege('authenticated', 'steward.add_default_categories(text[])', 'EXECUTE'),
  'signed-in callers can run add_default_categories()');
select ok(not has_function_privilege('anon', 'steward.add_default_categories(text[])', 'EXECUTE'),
  'anonymous callers cannot run add_default_categories()');
select ok(not exists (
    select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    where p.oid = 'steward.add_default_categories(text[])'::regprocedure and a.grantee = 0),
  'add_default_categories() is not granted to public');

-- Reading: active rows only (scope 3) -------------------------------------------------------
update steward.default_categories set active = false where name = 'Fun';
update steward.default_categories set kind = 'income' where name = 'Savings';
select is(pg_temp.value_as('Sam',
    $q$select string_agg(name, ',' order by sort_order) from steward.default_categories$q$),
  'Groceries,Eating out,Transport,Home,Bills,School,Clothes,Gifts,Savings,Charity,Investment,Other',
  'any member reads the active names in order; an inactive name is not shown');
select is(pg_temp.value_as('Sam', $q$select count(*)::text from steward.default_categories where not active$q$),
  '42501', 'the active column itself cannot be read, so inactive rows stay out of reach');
select is(pg_temp.value_as(null, $q$select count(*)::text from steward.default_categories$q$),
  '42501', 'anonymous callers read nothing');

-- Who may add (D-2) --------------------------------------------------------------------------
select is(pg_temp.value_as('Sam', $q$select steward.add_default_categories()::text$q$), '42501',
  'a child is refused with not_allowed');
select is(pg_temp.value_as('Gran', $q$select steward.add_default_categories()::text$q$), '42501',
  'an other adult is refused with not_allowed');
select is(pg_temp.value_as(null, $q$select steward.add_default_categories()::text$q$), '42501',
  'an anonymous caller is refused');
select is(pg_temp.live('a'), '', 'refused calls added nothing');

-- Adding (D-2) -----------------------------------------------------------------------------
-- Household a already has a live " groceries " and a deleted "Charity".
insert into steward.categories (household_id, name) values (pg_temp.id('a'), ' groceries ');
insert into steward.categories (household_id, name, deleted_at) values (pg_temp.id('a'), 'Charity', now());
create temporary table t_audit as select count(*) as n from steward.audit_events;

select is(pg_temp.value_as('Avery',
    $q$select steward.add_default_categories(array[' charity', 'INVESTMENT', 'Not on the list', 'Fun'])::text$q$),
  '2', 'with picked names, only those on the active list are added (case and spaces ignored)');
select is(pg_temp.live('a'), 'Charity:expense, groceries :expense,Investment:expense',
  'Charity is added although a deleted Charity exists; Fun (inactive) and unknown names are not');
select is(pg_temp.value_as('Blake', $q$select steward.add_default_categories()::text$q$), '9',
  'another parent adds the rest, skipping names the household already has live');
select is(pg_temp.live('a'),
  'Bills:expense,Charity:expense,Clothes:expense,Eating out:expense,Gifts:expense, groceries :expense,Home:expense,Investment:expense,Other:expense,Savings:income,School:expense,Transport:expense',
  'the household now has each active name once, with the kind from the list');
select is(pg_temp.value_as('Avery', $q$select steward.add_default_categories()::text$q$), '0',
  'a second full call adds nothing');
select is((select count(*)::int from steward.categories
           where household_id = pg_temp.id('a') and lower(name) = 'charity'), 2,
  'the deleted Charity is kept as it was');
select is(pg_temp.live('b'), '', 'another household is never touched');
select ok((select bool_and(c.deleted_at is null and c.created_at is not null) from steward.categories c
           where c.household_id = pg_temp.id('a') and c.name <> 'Charity'),
  'added rows are live with the same defaults as a parent''s own insert');

-- Same side effects as a parent's own insert: categories has no audit or history trigger, and
-- neither path writes audit rows.
select is(pg_temp.value_as('Pat', format(
    $q$with i as (insert into steward.categories (household_id, name) values (%L, 'Books') returning 1)
       select count(*)::text from i$q$, pg_temp.id('b'))),
  '1', 'a parent''s own insert works as before');
select is((select count(*) from steward.audit_events) - (select n from t_audit), 0::bigint,
  'neither adding the defaults nor a parent''s own insert writes audit rows');

select * from finish();
rollback;
