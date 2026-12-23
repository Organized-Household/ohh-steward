-- S5.5 Remove, archive, restore and hand off (DIP-S5.5 Tests). Invented households only (DVP §4.2).
-- Each call runs as the named person under `authenticated`, as the route and the phone send it. Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted database).
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'remove and hand-off tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(93);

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

-- Points request.jwt.claims at the named person (ids looked up before any role switch).
create function pg_temp.claims_for(p_person text) returns void
language plpgsql as $$
declare
  v_user uuid;
begin
  select auth_user_id into v_user from steward.people where id = pg_temp.id(p_person);
  perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
end $$;

-- Runs a statement as the named person under `authenticated`: 'ok:<rows>' or the SQLSTATE.
create function pg_temp.try_as(p_person text, p_sql text) returns text
language plpgsql as $$
declare
  v_rows bigint;
  v_result text;
begin
  perform pg_temp.claims_for(p_person);
  begin
    set local role authenticated;
    execute p_sql;
    get diagnostics v_rows = row_count;
    reset role;
    v_result := 'ok:' || v_rows;
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

-- A count read as the named person under `authenticated`.
create function pg_temp.count_as(p_person text, p_sql text) returns bigint
language plpgsql as $$
declare
  v_count bigint;
begin
  perform pg_temp.claims_for(p_person);
  set local role authenticated;
  execute p_sql into v_count;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v_count;
end $$;



create function pg_temp.budget_of(p_person text) returns uuid
language sql as $$ select id from steward.budgets where owner_person_id = pg_temp.id(p_person) and kind = 'personal' $$;

-- One text value read as the named person under `authenticated`, or the SQLSTATE.
create function pg_temp.value_as(p_person text, p_sql text) returns text
language plpgsql as $$
declare
  v_value text;
begin
  perform pg_temp.claims_for(p_person);
  begin
    set local role authenticated;
    execute p_sql into v_value;
    reset role;
  exception when others then
    reset role;
    v_value := sqlstate;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_value;
end $$;

-- The three calls, as the named person: 'ok:1' or the SQLSTATE.
create function pg_temp.remove_as(p_person text, p_target text) returns text
language sql as $$ select pg_temp.try_as(p_person, format('select steward.remove_person(%L)', pg_temp.id(p_target))) $$;
create function pg_temp.restore_as(p_person text, p_target text) returns text
language sql as $$ select pg_temp.try_as(p_person, format('select steward.restore_person(%L)', pg_temp.id(p_target))) $$;
create function pg_temp.delete_as(p_person text, p_target text) returns text
language sql as $$ select pg_temp.try_as(p_person, format('select steward.delete_removed_person(%L)', pg_temp.id(p_target))) $$;
create function pg_temp.hand_off_as(p_person text, p_target text) returns text
language sql as $$ select pg_temp.try_as(p_person, format('select steward.hand_off_owner(%L)', pg_temp.id(p_target))) $$;

create function pg_temp.status(p_person text) returns text
language sql as $$ select status::text from steward.people where id = pg_temp.id(p_person) $$;
create function pg_temp.auth_of(p_person text) returns text
language sql as $$ select auth_user_id::text from steward.people where id = pg_temp.id(p_person) $$;
create function pg_temp.archived(p_person text) returns boolean
language sql as $$ select archived_at is not null from steward.budgets where id = pg_temp.budget_of(p_person) $$;
create function pg_temp.events(p_household text, p_kind text) returns bigint
language sql as $$
  select count(*) from steward.audit_events where household_id = pg_temp.id(p_household) and kind::text = p_kind
$$;
create function pg_temp.kid_finds(p_household text, p_username text) returns bigint
language sql as $$
  select count(*) from steward.kid_sign_in_begin(
    (select login_code from steward.households where id = pg_temp.id(p_household)), p_username)
$$;
create function pg_temp.add_account(p_person text, p_name text) returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into steward.balance_records (id, household_id, budget_id, kind, name, currency, opening_balance, is_main_spending)
    select v_id, b.household_id, b.id, 'account', p_name, b.currency, 25, true
    from steward.budgets b where b.id = pg_temp.budget_of(p_person);
  insert into t_ids values (p_person || '_acct', v_id);
  return v_id;
end $$;
create function pg_temp.spend_sql(p_person text, p_amount numeric) returns text
language sql as $$
  select format('insert into steward.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on) values (%L, %L, %L, %s, %L, current_date)',
    (select household_id from steward.people where id = pg_temp.id(p_person)), pg_temp.budget_of(p_person),
    pg_temp.id(p_person || '_acct'), p_amount, 'Invented spend')
$$;

-- Setup (invented households only) --------------------------------------------------------
-- Oaks: Pat (owner), Sam (parent), Kit (child, 10, username and PIN), Ada (other adult),
-- Lee (child, 20, never signed in). Elms: Eve (owner), Fay and Gus (parents), Ned (child, 10).
select pg_temp.make_household('Oaks', 'Pat');
select pg_temp.add_person('Oaks', 'Sam', 'parent');
select pg_temp.add_person('Oaks', 'Kit', 'child', (current_date - interval '10 years')::date);
update steward.people set sign_in_type = 'username_pin', username = 'kit_oaks' where id = pg_temp.id('Kit');
select pg_temp.add_person('Oaks', 'Ada', 'other_adult');
select pg_temp.add_person('Oaks', 'Lee', 'child', (current_date - interval '20 years')::date);
select pg_temp.make_household('Elms', 'Eve');
select pg_temp.add_person('Elms', 'Fay', 'parent');
-- Elms has 3 parents, as a household from before STEW-161 can (B-2 (a)). The limit trigger is off
-- only while Gus is set up; nothing else changes.
alter table steward.people disable trigger people_limit;
select pg_temp.add_person('Elms', 'Gus', 'parent');
alter table steward.people enable trigger people_limit;
select pg_temp.add_person('Elms', 'Ned', 'child', (current_date - interval '10 years')::date);
select pg_temp.add_account('Kit', 'Kit wallet');
select pg_temp.add_account('Lee', 'Lee wallet');

select is(private.places_used(pg_temp.id('Oaks')), 5, 'Oaks starts with 5 places used');
select is(pg_temp.kid_finds('Oaks', 'kit_oaks'), 1::bigint, 'the child''s username sign-in finds them while active');

-- AC5 (TC-5.5-5): children, other adults and outsiders are refused ------------------------
select is(pg_temp.remove_as('Kit', 'Ada'), '42501', 'a child can''t remove anyone');
select is(pg_temp.remove_as('Ada', 'Kit'), '42501', 'an other adult can''t remove anyone');
select is(pg_temp.remove_as('Sam', 'Pat'), '42501', 'nobody can remove the owner');
select is(pg_temp.remove_as('Pat', 'Pat'), '42501', 'the owner can''t remove themselves');
select is(pg_temp.remove_as('Sam', 'Sam'), '42501', 'a parent can''t remove themselves');
select is(pg_temp.remove_as('Fay', 'Gus'), '42501', 'a parent who is not the owner can''t remove another parent');
select is(pg_temp.remove_as('Eve', 'Kit'), '42501', 'another household''s owner can''t remove anyone here');
select is(pg_temp.try_as('Pat', format('select steward.remove_person(%L)', gen_random_uuid())), '42501', 'an unknown id gets the same refusal');
select is(pg_temp.hand_off_as('Kit', 'Sam'), '42501', 'a child can''t hand off the owner role');
select is(pg_temp.hand_off_as('Ada', 'Sam'), '42501', 'an other adult can''t hand off the owner role');
select is(pg_temp.hand_off_as('Sam', 'Sam'), '42501', 'a parent who is not the owner can''t take the owner role');
select is(pg_temp.value_as('Kit', 'select count(*) from steward.removed_people()'), '0', 'a child''s Removed list is empty');
select ok(not has_function_privilege('anon', 'steward.remove_person(uuid)', 'execute')
      and not has_function_privilege('anon', 'steward.restore_person(uuid)', 'execute')
      and not has_function_privilege('anon', 'steward.delete_removed_person(uuid)', 'execute')
      and not has_function_privilege('anon', 'steward.hand_off_owner(uuid)', 'execute')
      and not has_function_privilege('anon', 'steward.removed_people()', 'execute')
      and not has_function_privilege('authenticated', 'private.people_admin_target(uuid)', 'execute'),
  'anon can call none of the new functions, and nobody can call the private check');
select is(pg_temp.status('Ada') || pg_temp.status('Kit') || pg_temp.status('Pat'), 'activeactiveactive', 'every refusal changed nothing');

-- AC1 (TC-5.5-1): a parent removes a person ------------------------------------------------
select is(pg_temp.value_as('Pat', format('select steward.remove_person(%L)', pg_temp.id('Kit'))), pg_temp.auth_of('Kit'),
  'the owner removes the child; the answer is their sign-in id for the route to block');
select is(pg_temp.status('Kit'), 'removed', 'the child is removed');
select ok(pg_temp.archived('Kit'), 'their personal budget is archived');
select is(private.places_used(pg_temp.id('Oaks')), 4, 'one place is freed');
select is(pg_temp.kid_finds('Oaks', 'kit_oaks'), 0::bigint, 'their username sign-in no longer finds them');
select is(pg_temp.count_as('Kit', 'select count(*) from steward.budgets'), 0::bigint, 'the removed child sees no budget at all');
select is(pg_temp.count_as('Kit', 'select count(*) from steward.people'), 0::bigint, 'the removed child sees nobody');
select is(pg_temp.count_as('Pat', format('select count(*) from steward.budgets where id = %L', pg_temp.budget_of('Kit'))), 1::bigint,
  'the parent still sees the archived budget (kept for history)');
select is(pg_temp.try_as('Pat', pg_temp.spend_sql('Kit', 3)), '42501', 'the archived budget is read-only to the parent');
select is((select count(*) from steward.audit_events where household_id = pg_temp.id('Oaks') and kind = 'person_status_changed'
            and row_id = pg_temp.id('Kit') and actor_person_id = pg_temp.id('Pat') and after ->> 'status' = 'removed'),
  1::bigint, 'the history records the removal and who did it');
select is(pg_temp.value_as('Pat', format('select steward.remove_person(%L)', pg_temp.id('Kit'))), pg_temp.auth_of('Kit'),
  'removing again changes nothing and gives the same answer (the route''s retry)');
select is(pg_temp.events('Oaks', 'person_status_changed'), 1::bigint, 'the retry writes no second history entry');
select is(pg_temp.remove_as('Sam', 'Ada'), 'ok:1', 'a parent who is not the owner removes an other adult');
select is(pg_temp.count_as('Ada', 'select count(*) from steward.budgets'), 0::bigint, 'the removed adult sees nothing');
select is(pg_temp.remove_as('Eve', 'Gus'), 'ok:1', 'the owner removes another parent');
select is(pg_temp.status('Gus'), 'removed', 'the other parent is removed');

-- The Removed list -------------------------------------------------------------------------
select is(pg_temp.value_as('Pat', 'select string_agg(display_name || '':'' || can_restore || '':'' || can_delete, '','' order by display_name) from steward.removed_people()'),
  'Ada:true:false,Kit:true:false', 'the owner''s Removed list: both can be restored, neither deleted (a minor; an other adult)');
select is(pg_temp.value_as('Sam', 'select count(*) from steward.removed_people()'), '2', 'the other parent sees the same list');
select is(pg_temp.value_as('Fay', 'select string_agg(display_name || '':'' || can_restore, '','') from steward.removed_people()'),
  'Gus:false', 'a parent who is not the owner may not restore a removed parent');
select is(pg_temp.value_as('Ned', 'select count(*) from steward.removed_people()'), '0', 'a child''s list is empty');

-- AC4 (TC-5.5-4): restore -------------------------------------------------------------------
insert into steward.people (id, household_id, display_name, role, sign_in_type)
  select gen_random_uuid(), pg_temp.id('Oaks'), n, 'other_adult', 'none' from unnest(array['Mo', 'Jo', 'Lu', 'Bo']) n;
insert into t_ids select display_name, id from steward.people where display_name in ('Mo', 'Jo', 'Lu', 'Bo');
select is(pg_temp.restore_as('Pat', 'Kit'), 'P0001', 'restoring with every place used is refused (limit_reached)');
select is(pg_temp.status('Kit'), 'removed', 'the child stays removed');
select is(pg_temp.restore_as('Fay', 'Gus'), '42501', 'a parent who is not the owner can''t restore a parent');
select is(pg_temp.restore_as('Kit', 'Ada'), '42501', 'a removed child can''t restore anyone');
select is(pg_temp.value_as('Pat', format('select steward.remove_person(%L)', pg_temp.id('Mo'))), null,
  'removing a person with no sign-in gives no sign-in id');
select is(pg_temp.value_as('Pat', format('select steward.restore_person(%L)', pg_temp.id('Kit'))), pg_temp.auth_of('Kit'),
  'with a place free, the owner restores the child; the answer is their sign-in id for the route to unblock');
select is(pg_temp.status('Kit'), 'active', 'the child is active again');
select ok(not pg_temp.archived('Kit'), 'their budget is no longer archived');
select is((select opening_balance from steward.balance_records where id = pg_temp.id('Kit_acct')), 25.00::numeric(12, 2),
  'their account returns as it was');
select is(pg_temp.count_as('Kit', format('select count(*) from steward.budgets where id = %L', pg_temp.budget_of('Kit'))), 1::bigint,
  'the child sees their own budget again');
select is(pg_temp.kid_finds('Oaks', 'kit_oaks'), 1::bigint, 'their username sign-in finds them again');
select is(pg_temp.restore_as('Pat', 'Kit'), 'ok:1', 'restoring again is allowed (the route''s retry)');
select is(pg_temp.events('Oaks', 'person_status_changed'), 4::bigint, 'the retry writes no extra history (Kit out, Ada out, Mo out, Kit back)');
select is(pg_temp.restore_as('Eve', 'Gus'), 'P0001', 'a third parent can''t be restored while 2 are active (STEW-161)');
select is(pg_temp.remove_as('Eve', 'Fay'), 'ok:1', 'the owner removes the other active parent');
select is(pg_temp.restore_as('Eve', 'Gus'), 'ok:1', 'the owner restores a removed parent');

-- AC3 (TC-5.5-3): delete a removed adult child for good ---------------------------------------
select is(pg_temp.try_as('Pat', pg_temp.spend_sql('Lee', 7)), 'ok:1', 'a parent adds spending in the adult child''s budget (never signed in)');
select is(pg_temp.delete_as('Pat', 'Lee'), '42501', 'an active adult child can''t be deleted');
select is(pg_temp.remove_as('Pat', 'Lee'), 'ok:1', 'the owner removes the adult child');
select is(pg_temp.value_as('Pat', 'select string_agg(display_name || '':'' || can_delete, '','' order by display_name) from steward.removed_people()'),
  'Ada:false,Lee:true,Mo:false', 'the database offers Delete for good only for the adult child');
select is(pg_temp.delete_as('Pat', 'Ada'), '42501', 'a removed other adult can''t be deleted');
select is(pg_temp.remove_as('Pat', 'Kit'), 'ok:1', 'the owner removes the 10-year-old again');
select is(pg_temp.delete_as('Pat', 'Kit'), '42501', 'a removed child under 18 can''t be deleted');
select is(pg_temp.delete_as('Kit', 'Lee'), '42501', 'a removed child can''t delete anyone');
select is(pg_temp.delete_as('Ned', 'Lee'), '42501', 'another household''s child can''t delete anyone');
select is(pg_temp.delete_as('Eve', 'Lee'), '42501', 'another household''s owner can''t delete anyone');
select is(pg_temp.delete_as('Gus', 'Lee'), '42501', 'another household''s parent can''t delete anyone');
insert into t_ids values ('Lee_budget', pg_temp.budget_of('Lee')), ('Lee_auth', pg_temp.auth_of('Lee')::uuid);
select is(pg_temp.value_as('Sam', format('select steward.delete_removed_person(%L)', pg_temp.id('Lee'))), pg_temp.id('Lee_auth')::text,
  'a parent deletes the removed adult child; the answer is their sign-in id for the route to delete');
select is((select count(*) from steward.people where id = pg_temp.id('Lee')), 0::bigint, 'the person is gone');
select is((select count(*) from steward.budgets where id = pg_temp.id('Lee_budget')), 0::bigint, 'their budget is gone');
select is((select count(*) from steward.balance_records where budget_id = pg_temp.id('Lee_budget'))
        + (select count(*) from steward.transactions where budget_id = pg_temp.id('Lee_budget')), 0::bigint,
  'their accounts and spending are gone');
select is((select count(*) from steward.audit_events where row_id = pg_temp.id('Lee') and kind = 'person_status_changed'), 1::bigint,
  'the history of their removal stays');
select is((select count(*) from steward.audit_events where budget_id = pg_temp.id('Lee_budget') and kind = 'child_budget_edit'), 1::bigint,
  'the parent''s earlier spending entry stays in history, and the delete itself adds no budget-edit entries');
select is(pg_temp.try_as('Sam', format('select steward.delete_removed_person(%L)', pg_temp.id('Lee'))), '42501', 'deleting again is refused');
select is(private.places_used(pg_temp.id('Oaks')), 5, 'Oaks now uses 5 places (Pat, Sam, Jo, Lu, Bo)');

-- AC2 (TC-5.5-2): the owner hands off the owner role -------------------------------------------
select is(pg_temp.hand_off_as('Pat', 'Kit'), '42501', 'the owner can''t hand off to a removed child');
select is(pg_temp.hand_off_as('Pat', 'Jo'), '42501', 'the owner can''t hand off to an other adult');
select is(pg_temp.hand_off_as('Pat', 'Pat'), '42501', 'the owner can''t hand off to themselves');
select is(pg_temp.hand_off_as('Pat', 'Fay'), '42501', 'the owner can''t hand off to another household''s parent');
select is(pg_temp.hand_off_as('Pat', 'Ned'), '42501', 'the owner can''t hand off to a child');
select is(pg_temp.remove_as('Eve', 'Gus'), 'ok:1', 'Elms removes Gus again');
select is(pg_temp.hand_off_as('Eve', 'Gus'), '42501', 'the owner can''t hand off to a removed parent');
select is(pg_temp.hand_off_as('Pat', 'Sam'), 'ok:1', 'the owner hands the owner role to the other parent');
select is((select owner_person_id from steward.households where id = pg_temp.id('Oaks')), pg_temp.id('Sam'), 'the owner flag moves');
select is(pg_temp.status('Pat') || ':' || (select role::text from steward.people where id = pg_temp.id('Pat')), 'active:parent',
  'the old owner stays an active parent');
select is((select count(*) from steward.audit_events where household_id = pg_temp.id('Oaks') and kind = 'owner_changed'
            and actor_person_id = pg_temp.id('Pat') and before ->> 'owner_person_id' = pg_temp.id('Pat')::text
            and after ->> 'owner_person_id' = pg_temp.id('Sam')::text), 1::bigint, 'the history records the hand-off and who did it');
select is(pg_temp.hand_off_as('Pat', 'Sam'), '42501', 'the old owner can''t hand off any more');
select is(pg_temp.remove_as('Pat', 'Sam'), '42501', 'the old owner can''t remove the new owner');
select is(pg_temp.value_as('Pat', 'select is_owner::text from steward.my_person()'), 'false', 'the old owner is no longer the owner');
select lives_ok('set constraints all immediate', 'the household still has an active parent as owner');

-- B-1 (a): parents restore a deleted category with the S2.4 rules (no new function) -------------
insert into steward.categories (household_id, name, deleted_at)
  values (pg_temp.id('Oaks'), 'Fun', now()), (pg_temp.id('Oaks'), 'Gifts', now()), (pg_temp.id('Oaks'), 'gifts ', null);
insert into t_ids select 'Fun', id from steward.categories where household_id = pg_temp.id('Oaks') and name = 'Fun';
insert into t_ids select 'Gifts', id from steward.categories where household_id = pg_temp.id('Oaks') and name = 'Gifts';
select is(pg_temp.count_as('Sam', 'select count(*) from steward.categories where deleted_at is not null'), 2::bigint,
  'a parent sees the deleted categories');
select is(pg_temp.try_as('Jo', format('update steward.categories set deleted_at = null where id = %L', pg_temp.id('Fun'))), 'ok:0',
  'an other adult can''t restore a category');
select is(pg_temp.try_as('Eve', format('update steward.categories set deleted_at = null where id = %L', pg_temp.id('Fun'))), 'ok:0',
  'another household''s parent can''t restore it');
select is((select deleted_at is not null from steward.categories where id = pg_temp.id('Fun')), true, 'so it stays deleted');
select is(pg_temp.try_as('Pat', format('update steward.categories set deleted_at = null where id = %L', pg_temp.id('Fun'))), 'ok:1',
  'a parent restores a deleted category');
select is((select deleted_at is null from steward.categories where id = pg_temp.id('Fun')), true, 'it is live again');
select is(pg_temp.try_as('Pat', format('update steward.categories set deleted_at = null where id = %L', pg_temp.id('Gifts'))), '23505',
  'restoring is refused while a live category has the same name');

select * from finish();
rollback;
