-- Batch 2 fix before S7.4: the apps read only columns a signed-in caller may select.
-- Child home and the allowance page read people.birth_month and people.auth_user_id, which the
-- column grant leaves out; under 18 now comes from my_person() and household_people().
-- The list between the client-reads markers is every (table, column) the phone and the web app
-- select; apps/mobile/lib/client-reads.test.ts keeps it equal to what the code reads.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back. Invented names.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

select plan(23);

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

-- Runs one query as the named account under `authenticated`; its single text value, or the
-- error code.
create function pg_temp.value_as(p_name text, p_sql text) returns text
language plpgsql as $$
declare
  v_user uuid;
  v_result text;
begin
  select user_id into v_user from t_users where name = p_name;
  perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
  begin
    set local role authenticated;
    execute p_sql into v_result;
    reset role;
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

-- my_person() as 'person-is-me/is_minor'.
create function pg_temp.me_as(p_name text) returns text
language sql as $$
  select pg_temp.value_as(p_name,
    format($q$select string_agg((m.person_id = %L)::text || '/' || m.is_minor, ';') from steward.my_person() m$q$,
           pg_temp.id(p_name)))
$$;

-- household_people() as 'name/is_minor' rows, null shown as 'null'.
create function pg_temp.people_as(p_name text) returns text
language sql as $$
  select pg_temp.value_as(p_name,
    $q$select string_agg(h.display_name || '/' || coalesce(h.is_minor::text, 'null'), ';' order by h.display_name)
         from steward.household_people() h$q$)
$$;

-- Setup: household a with parent Avery (owner), parent Blake, other adult Gran, child Sam (11)
-- and child Lee (19); household b with parent Pat.
select pg_temp.make_household('a', 'Avery');
select pg_temp.add_person('a', 'Blake', 'parent');
select pg_temp.add_person('a', 'Gran', 'other_adult');
select pg_temp.add_person('a', 'Sam', 'child', (current_date - interval '11 years')::date);
select pg_temp.add_person('a', 'Lee', 'child', (current_date - interval '19 years')::date);
select pg_temp.make_household('b', 'Pat');

-- Shape and privileges ---------------------------------------------------------------
select is((select pg_get_function_result('steward.my_person()'::regprocedure)),
  'TABLE(display_name text, role person_role, is_owner boolean, person_id uuid, is_minor boolean, body_font text, color_pair text)',
  'my_person() returns display_name, role, is_owner, person_id, is_minor, body_font and color_pair (S1.7; STEW-144)');
select is((select pg_get_function_result('steward.household_people()'::regprocedure)),
  'TABLE(id uuid, display_name text, role person_role, is_owner boolean, sign_in_type sign_in_type, username text, is_minor boolean)',
  'household_people() adds is_minor to its columns');
select ok((select prosecdef from pg_proc where oid = 'steward.my_person()'::regprocedure),
  'my_person() is security definer');
select ok((select prosecdef from pg_proc where oid = 'steward.household_people()'::regprocedure),
  'household_people() is security definer');
select ok((select proconfig @> array['search_path=""'] from pg_proc where oid = 'steward.my_person()'::regprocedure),
  'my_person() has an empty search_path');
select ok((select proconfig @> array['search_path=""'] from pg_proc where oid = 'steward.household_people()'::regprocedure),
  'household_people() has an empty search_path');
select ok(has_function_privilege('authenticated', 'steward.my_person()', 'EXECUTE'),
  'signed-in callers can run my_person()');
select ok(has_function_privilege('authenticated', 'steward.household_people()', 'EXECUTE'),
  'signed-in callers can run household_people()');
select ok(not has_function_privilege('anon', 'steward.my_person()', 'EXECUTE'),
  'anonymous callers cannot run my_person()');
select ok(not has_function_privilege('anon', 'steward.household_people()', 'EXECUTE'),
  'anonymous callers cannot run household_people()');
select ok(not exists (
    select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    where p.oid = 'steward.my_person()'::regprocedure and a.grantee = 0),
  'my_person() is not granted to public');
select ok(not exists (
    select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    where p.oid = 'steward.household_people()'::regprocedure and a.grantee = 0),
  'household_people() is not granted to public');

-- my_person(): the caller's own id and under-18 flag only ------------------------------
select is(pg_temp.me_as('Sam'), 'true/true', 'a child of 11 gets their own person id and is under 18');
select is(pg_temp.me_as('Lee'), 'true/false', 'a child of 19 gets their own person id and is not under 18');
select is(pg_temp.me_as('Avery'), 'true/false', 'a parent gets their own person id and is not under 18');
select is(pg_temp.me_as('Gran'), 'true/false', 'an other adult gets their own person id and is not under 18');

-- household_people(): is_minor for parents only ----------------------------------------
select is(pg_temp.people_as('Avery'), 'Avery/false;Blake/false;Gran/false;Lee/false;Sam/true',
  'the owner sees who is under 18');
select is(pg_temp.people_as('Blake'), 'Avery/false;Blake/false;Gran/false;Lee/false;Sam/true',
  'a second parent sees who is under 18');
select is(pg_temp.people_as('Gran'), 'Avery/null;Blake/null;Gran/null;Lee/null;Sam/null',
  'an other adult sees no under-18 flags');
select is(pg_temp.people_as('Sam'), 'Avery/null;Blake/null;Gran/null;Lee/null;Sam/null',
  'a child sees no under-18 flags');
select is(pg_temp.people_as('Pat'), 'Pat/false', 'a parent of another household sees only their own household');

-- Every column the apps select is one signed-in callers may read --------------------------
select is(
  (select coalesce(array_agg(t || '.' || c order by t, c), '{}') from (values
-- client-reads:start
  ('allowance_entries', 'amount'),
  ('allowance_entries', 'due_date'),
  ('allowance_entries', 'id'),
  ('allowance_entries', 'received_by'),
  ('allowance_entries', 'received_transaction_id'),
  ('allowance_entries', 'schedule_id'),
  ('allowance_entries', 'status'),
  ('allowance_schedules', 'active'),
  ('allowance_schedules', 'amount'),
  ('allowance_schedules', 'budget_id'),
  ('allowance_schedules', 'created_at'),
  ('allowance_schedules', 'day'),
  ('allowance_schedules', 'destination_record_id'),
  ('allowance_schedules', 'frequency'),
  ('allowance_schedules', 'id'),
  ('allowance_schedules', 'start_date'),
  ('audit_events', 'actor_person_id'),
  ('audit_events', 'after'),
  ('audit_events', 'before'),
  ('audit_events', 'budget_id'),
  ('audit_events', 'created_at'),
  ('audit_events', 'id'),
  ('audit_events', 'kind'),
  ('audit_events', 'row_id'),
  ('audit_events', 'table_name'),
  ('balance_record_totals', 'balance_record_id'),
  ('balance_record_totals', 'current_balance'),
  ('balance_records', 'archived_at'),
  ('balance_records', 'budget_id'),
  ('balance_records', 'created_at'),
  ('balance_records', 'currency'),
  ('balance_records', 'deleted_at'),
  ('balance_records', 'household_id'),
  ('balance_records', 'id'),
  ('balance_records', 'is_main_spending'),
  ('balance_records', 'kind'),
  ('balance_records', 'name'),
  ('balance_records', 'opening_balance'),
  ('balance_records', 'target_amount'),
  ('balance_records', 'target_date'),
  ('budget_lines', 'category_id'),
  ('budget_lines', 'planned_amount'),
  ('budgets', 'household_id'),
  ('budgets', 'owner_person_id'),
  ('categories', 'deleted_at'),
  ('categories', 'id'),
  ('categories', 'kind'),
  ('categories', 'name'),
  ('currency', 'code'),
  ('currency', 'name'),
  ('daily_limits', 'amount'),
  ('daily_limits', 'child_person_id'),
  ('default_categories', 'kind'),
  ('default_categories', 'name'),
  ('default_categories', 'sort_order'),
  ('favourites', 'amount'),
  ('favourites', 'balance_record_id'),
  ('favourites', 'budget_id'),
  ('favourites', 'category_id'),
  ('favourites', 'description'),
  ('favourites', 'direction'),
  ('favourites', 'id'),
  ('favourites', 'last_used_at'),
  ('favourites', 'use_count'),
  ('households', 'billing_period'),
  ('households', 'id'),
  ('households', 'login_code'),
  ('households', 'name'),
  ('households', 'nickname'),
  ('households', 'parent_visibility'),
  ('households', 'plan'),
  ('households', 'subscription_status'),
  ('households', 'time_zone'),
  ('import_review', 'amount'),
  ('import_review', 'balance_record_id'),
  ('import_review', 'budget_id'),
  ('import_review', 'category_id'),
  ('import_review', 'description'),
  ('import_review', 'direction'),
  ('import_review', 'id'),
  ('import_review', 'looks_like_copy'),
  ('import_review', 'occurred_on'),
  ('leftover_moves', 'period_id'),
  ('leftover_moves', 'transfer_id'),
  ('notices', 'created_at'),
  ('notices', 'id'),
  ('notices', 'kind'),
  ('notices', 'payload'),
  ('people', 'display_name'),
  ('people', 'household_id'),
  ('people', 'id'),
  ('period_received', 'category_id'),
  ('period_received', 'received'),
  ('period_spending', 'category_id'),
  ('period_spending', 'spent'),
  ('periods', 'budget_id'),
  ('periods', 'end_date'),
  ('periods', 'id'),
  ('periods', 'start_date'),
  ('purchase_requests', 'amount'),
  ('purchase_requests', 'balance_record_id'),
  ('purchase_requests', 'budget_id'),
  ('purchase_requests', 'category_id'),
  ('purchase_requests', 'child_person_id'),
  ('purchase_requests', 'created_at'),
  ('purchase_requests', 'decided_at'),
  ('purchase_requests', 'decided_by'),
  ('purchase_requests', 'description'),
  ('purchase_requests', 'id'),
  ('purchase_requests', 'reason'),
  ('purchase_requests', 'status'),
  ('transaction_splits', 'amount'),
  ('transaction_splits', 'category_id'),
  ('transaction_splits', 'position'),
  ('transaction_splits', 'transaction_id'),
  ('transactions', 'amount'),
  ('transactions', 'approval_status'),
  ('transactions', 'balance_record_id'),
  ('transactions', 'budget_id'),
  ('transactions', 'category_id'),
  ('transactions', 'created_at'),
  ('transactions', 'created_by'),
  ('transactions', 'deleted_at'),
  ('transactions', 'description'),
  ('transactions', 'direction'),
  ('transactions', 'id'),
  ('transactions', 'occurred_on'),
  ('transactions', 'reset_id'),
  ('transactions', 'source'),
  ('transactions', 'transfer_id'),
  ('transactions', 'updated_by')
-- client-reads:end
  ) v(t, c)
   where not has_column_privilege('authenticated', 'steward.' || t, c, 'SELECT')),
  '{}'::text[],
  'signed-in callers can read every column the apps select');
select ok(not has_column_privilege('authenticated', 'steward.people', 'birth_month', 'SELECT')
          and not has_column_privilege('authenticated', 'steward.people', 'auth_user_id', 'SELECT'),
  'signed-in callers still cannot read people.birth_month or people.auth_user_id');

select * from finish();
rollback;
