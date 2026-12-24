-- S3.4 Delete my account and owner hand-off (DIP-S3.4 Tests). Invented households only (DVP §4.2).
-- Each call runs as the named person under `authenticated`, as the route sends it. Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- Refuse to run on a database that already holds households (never a shared or hosted database).
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'delete account tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(74);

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

-- 'ok:<rows>' or 'SQLSTATE message', as the named person.
create function pg_temp.try_msg(p_person text, p_sql text) returns text
language plpgsql as $$
declare
  v_result text;
begin
  perform pg_temp.claims_for(p_person);
  begin
    set local role authenticated;
    execute p_sql;
    reset role;
    v_result := 'ok';
  exception when others then
    reset role;
    v_result := sqlstate || ' ' || sqlerrm;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

-- Like try_as, for a sign-in that has no person row.
create function pg_temp.try_sub(p_sub uuid, p_sql text) returns text
language plpgsql as $$
declare
  v_result text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_sub)::text, true);
  begin
    set local role authenticated;
    execute p_sql;
    reset role;
    v_result := 'ok';
  exception when others then
    reset role;
    v_result := sqlstate;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

create function pg_temp.delete_sql(p_target uuid default null) returns text
language sql as $$
  select case when p_target is null then 'select steward.delete_my_account()'
              else format('select steward.delete_my_account(%L)', p_target) end
$$;
create function pg_temp.delete_as(p_person text) returns text
language sql as $$ select pg_temp.try_as(p_person, pg_temp.delete_sql()) $$;
create function pg_temp.hand_off_delete_as(p_person text, p_target uuid) returns text
language sql as $$ select pg_temp.try_as(p_person, pg_temp.delete_sql(p_target)) $$;

create function pg_temp.household_budget(p_household text) returns uuid
language sql as $$ select id from steward.budgets where household_id = pg_temp.id(p_household) and kind = 'household' $$;
create function pg_temp.add_account(p_key text, p_budget uuid) returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into steward.balance_records (id, household_id, budget_id, kind, name, currency, opening_balance, is_main_spending)
    select v_id, b.household_id, b.id, 'account', 'Invented account', b.currency, 25, true
    from steward.budgets b where b.id = p_budget;
  insert into t_ids values (p_key, v_id);
  return v_id;
end $$;
create function pg_temp.spend_sql(p_budget uuid, p_account text, p_amount numeric) returns text
language sql as $$
  select format('insert into steward.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on) select household_id, id, %L, %s, %L, current_date from steward.budgets where id = %L',
    pg_temp.id(p_account), p_amount, 'Invented spend', p_budget)
$$;
create function pg_temp.exists_person(p_name text) returns boolean
language sql as $$ select exists (select 1 from steward.people where id = pg_temp.id(p_name)) $$;
create function pg_temp.owner_of(p_household text) returns uuid
language sql as $$ select owner_person_id from steward.households where id = pg_temp.id(p_household) $$;
create function pg_temp.events(p_household text, p_kind text) returns bigint
language sql as $$
  select count(*) from steward.audit_events where household_id = pg_temp.id(p_household) and kind::text = p_kind
$$;
create function pg_temp.child_notices(p_person text) returns bigint
language sql as $$
  select count(*) from steward.notices where recipient_person_id = pg_temp.id(p_person) and kind = 'child_deleted_account'
$$;

-- Setup (invented households only) --------------------------------------------------------
-- Oaks: Pat (owner), Sam (parent), Kit (child, 10), Ada (other adult), Zed (parent, to be removed).
-- Elms: Eve (owner, the only parent), Ned (child, 10). Pines: Ivy (owner), Jo (parent), Mo (child, 12).
select pg_temp.make_household('Oaks', 'Pat');
-- Zed is removed before Sam joins: a family has at most 2 active parents (STEW-161).
select pg_temp.add_person('Oaks', 'Zed', 'parent');
select is(pg_temp.try_as('Pat', format('select steward.remove_person(%L)', pg_temp.id('Zed'))), 'ok:1', 'setup: the owner removes Zed');
select pg_temp.add_person('Oaks', 'Sam', 'parent');
select pg_temp.add_person('Oaks', 'Kit', 'child', (current_date - interval '10 years')::date);
select pg_temp.add_person('Oaks', 'Ada', 'other_adult');
select pg_temp.make_household('Elms', 'Eve');
select pg_temp.add_person('Elms', 'Ned', 'child', (current_date - interval '10 years')::date);
select pg_temp.make_household('Pines', 'Ivy');
select pg_temp.add_person('Pines', 'Jo', 'parent');
select pg_temp.add_person('Pines', 'Mo', 'child', (current_date - interval '12 years')::date);
insert into t_ids select p.display_name || '_auth', p.auth_user_id from steward.people p;
insert into t_ids select p.display_name || '_budget', b.id
  from steward.people p join steward.budgets b on b.owner_person_id = p.id and b.kind = 'personal';
select pg_temp.add_account('Kit_acct', pg_temp.budget_of('Kit'));
select pg_temp.add_account('Oaks_acct', pg_temp.household_budget('Oaks'));
select pg_temp.add_account('Ivy_acct', pg_temp.budget_of('Ivy'));

select is(pg_temp.try_as('Kit', pg_temp.spend_sql(pg_temp.budget_of('Kit'), 'Kit_acct', 4)), 'ok:1', 'setup: the child adds spending in their own budget');
select is(pg_temp.try_as('Sam', pg_temp.spend_sql(pg_temp.budget_of('Kit'), 'Kit_acct', 6)), 'ok:1', 'setup: a parent adds spending in the child''s budget');
select is(pg_temp.try_as('Sam', pg_temp.spend_sql(pg_temp.household_budget('Oaks'), 'Oaks_acct', 30)), 'ok:1', 'setup: the other parent adds spending in the household budget');
select is(pg_temp.try_as('Ivy', pg_temp.spend_sql(pg_temp.budget_of('Ivy'), 'Ivy_acct', 9)), 'ok:1', 'setup: the Pines owner adds spending in their own budget');
select is(private.places_used(pg_temp.id('Oaks')), 4, 'Oaks uses 4 places (Zed removed)');

-- Grants -------------------------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'steward.delete_my_account(uuid)', 'execute'), 'anon can''t call delete_my_account');
select ok(has_function_privilege('authenticated', 'steward.delete_my_account(uuid)', 'execute'), 'a signed-in person can call delete_my_account');
select ok(not has_function_privilege('anon', 'steward.sign_in_has_person(uuid)', 'execute')
      and not has_function_privilege('authenticated', 'steward.sign_in_has_person(uuid)', 'execute')
      and has_function_privilege('service_role', 'steward.sign_in_has_person(uuid)', 'execute'),
  'only the server (service_role) can ask whether a sign-in still has a person');
select ok(not has_function_privilege('authenticated', 'private.set_transaction_people()', 'execute'), 'nobody can call the entry trigger function');

-- AC5 (TC-3.4-5): only your own account, never anyone else's ---------------------------------
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'steward' and p.proname = 'delete_my_account')::int, 1, 'there is one delete_my_account');
select is((select pg_get_function_identity_arguments(p.oid) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'steward' and p.proname = 'delete_my_account'), 'p_hand_off_to uuid',
  'its only argument is the new owner, so nothing names whose account goes');
select is(pg_temp.try_as('Pat', format('delete from steward.people where id = %L', pg_temp.id('Kit'))), '42501', 'a parent can''t delete a person row directly');
select is(pg_temp.try_as('Kit', format('delete from steward.people where id = %L', pg_temp.id('Kit'))), '42501', 'nobody can delete even their own person row directly');
select is(pg_temp.hand_off_delete_as('Sam', pg_temp.id('Kit')), '42501', 'a parent who is not the owner can''t pass a person id');
select is(pg_temp.hand_off_delete_as('Kit', pg_temp.id('Pat')), '42501', 'a child can''t pass a person id');
select is(pg_temp.delete_as('Zed'), '42501', 'a removed person can''t delete their account');
select ok(pg_temp.exists_person('Zed'), 'the removed person is still there');
insert into auth.users (id, aud, role, email)
  values ('00000000-0000-4000-8000-00000000a0a0', 'authenticated', 'authenticated', 'nobody@example.invalid');
select is(pg_temp.try_sub('00000000-0000-4000-8000-00000000a0a0', pg_temp.delete_sql()), '42501', 'a sign-in with no person is refused');

-- AC3 (TC-3.4-3): the owner must hand off first; the last parent can't --------------------
select is(pg_temp.try_msg('Pat', pg_temp.delete_sql()), 'P0001 hand_off_required', 'the owner without a new owner gets hand_off_required');
select is(pg_temp.hand_off_delete_as('Pat', pg_temp.id('Kit')), '42501', 'the owner can''t hand off to a child');
select is(pg_temp.hand_off_delete_as('Pat', pg_temp.id('Ada')), '42501', 'the owner can''t hand off to an other adult');
select is(pg_temp.hand_off_delete_as('Pat', pg_temp.id('Zed')), '42501', 'the owner can''t hand off to a removed parent');
select is(pg_temp.hand_off_delete_as('Pat', pg_temp.id('Pat')), '42501', 'the owner can''t hand off to themselves');
select is(pg_temp.hand_off_delete_as('Pat', pg_temp.id('Jo')), '42501', 'the owner can''t hand off to another household''s parent');
select is(pg_temp.hand_off_delete_as('Pat', gen_random_uuid()), '42501', 'an unknown id is refused the same way');
select is(pg_temp.try_msg('Eve', pg_temp.delete_sql()), 'P0001 hand_off_required', 'the last parent is refused without a new owner');
select is(pg_temp.hand_off_delete_as('Eve', pg_temp.id('Ned')), '42501', 'the last parent can''t hand off to their child');
select is(pg_temp.hand_off_delete_as('Eve', pg_temp.id('Sam')), '42501', 'the last parent can''t hand off to someone in another household');
select ok(pg_temp.owner_of('Oaks') = pg_temp.id('Pat') and pg_temp.owner_of('Elms') = pg_temp.id('Eve')
      and pg_temp.exists_person('Pat') and pg_temp.exists_person('Eve') and pg_temp.exists_person('Kit'),
  'every refusal changed nothing');
select is(pg_temp.events('Oaks', 'owner_changed') + pg_temp.events('Elms', 'owner_changed'), 0::bigint, 'and wrote no owner_changed history');

-- Reviewer note 2: when the delete fails after the hand-off, nothing changes -----------------
create function pg_temp.refuse_people_delete() returns trigger
language plpgsql as $$ begin raise exception 'invented failure' using errcode = 'P0001'; end $$;
create trigger t_refuse_people_delete before delete on steward.people
  for each row execute function pg_temp.refuse_people_delete();
select is(pg_temp.try_msg('Ivy', pg_temp.delete_sql(pg_temp.id('Jo'))), 'P0001 invented failure', 'a delete that fails after the hand-off raises');
select is(pg_temp.owner_of('Pines'), pg_temp.id('Ivy'), 'the owner role did not move');
select is(pg_temp.events('Pines', 'owner_changed'), 0::bigint, 'no owner_changed history was written');
select ok(pg_temp.exists_person('Ivy') and pg_temp.budget_of('Ivy') is not null, 'the owner and their budget are still there');
drop trigger t_refuse_people_delete on steward.people;

-- AC4 (TC-3.4-4): a child deletes their account; each parent gets a notice ----------------
select is(pg_temp.value_as('Kit', pg_temp.delete_sql()), pg_temp.id('Kit_auth')::text, 'the child deletes their account; the answer is their sign-in id for the route');
select ok(not pg_temp.exists_person('Kit'), 'the child''s person row is deleted, not archived');
select is((select count(*) from steward.budgets where id = pg_temp.id('Kit_budget')), 0::bigint, 'their personal budget is deleted');
select is((select count(*) from steward.balance_records where budget_id = pg_temp.id('Kit_budget'))
        + (select count(*) from steward.transactions where budget_id = pg_temp.id('Kit_budget'))
        + (select count(*) from steward.periods where budget_id = pg_temp.id('Kit_budget')), 0::bigint,
  'their accounts, periods and spending are deleted, the parent''s entry in it included');
select is(pg_temp.events('Oaks', 'child_budget_edit'), 1::bigint, 'the parent''s earlier edit stays in history');
select is(pg_temp.child_notices('Pat'), 1::bigint, 'the owner gets one notice');
select is(pg_temp.child_notices('Sam'), 1::bigint, 'the other parent gets one notice');
select is(pg_temp.child_notices('Ada') + pg_temp.child_notices('Zed') + pg_temp.child_notices('Eve'), 0::bigint,
  'the other adult, the removed parent and other households get none');
select is((select payload from steward.notices where recipient_person_id = pg_temp.id('Pat') and kind = 'child_deleted_account'),
  '{"name": "Kit"}'::jsonb, 'the notice holds only the child''s name');
select is((select read_at from steward.notices where recipient_person_id = pg_temp.id('Sam') and kind = 'child_deleted_account'),
  null, 'the notice is unread, so the badge counts it');
select is(pg_temp.count_as('Sam', 'select count(*) from steward.notices where kind = ''child_deleted_account'''), 1::bigint,
  'the parent can read their own notice');
select is(private.places_used(pg_temp.id('Oaks')), 3, 'the child''s place is free');
select is(pg_temp.delete_as('Kit'), '42501', 'deleting again is refused (no person any more)');
select ok(exists (select 1 from auth.users where id = pg_temp.id('Kit_auth')), 'the sign-in is left for the route to delete');

-- AC1 (TC-3.4-1): an other adult and a parent who is not the owner -------------------------
select is(pg_temp.value_as('Ada', pg_temp.delete_sql()), pg_temp.id('Ada_auth')::text, 'the other adult deletes their account');
select ok(not pg_temp.exists_person('Ada') and not exists (select 1 from steward.budgets where id = pg_temp.id('Ada_budget')),
  'their person row and personal budget are deleted');
select is(pg_temp.child_notices('Pat'), 1::bigint, 'an adult''s delete sends no notice');
select is(pg_temp.value_as('Sam', pg_temp.delete_sql()), pg_temp.id('Sam_auth')::text, 'the parent who is not the owner deletes their account');
select ok(not pg_temp.exists_person('Sam') and not exists (select 1 from steward.budgets where id = pg_temp.id('Sam_budget')),
  'their person row and personal budget are deleted');
select is((select count(*)::text || '/' || max(amount)::text || '/' || count(created_by)::text || '/' || count(updated_by)::text
           from steward.transactions where budget_id = pg_temp.household_budget('Oaks')), '1/30.00/0/0',
  'their entry in the household budget stays, with no "added by" or "changed by"');
select is(pg_temp.try_as('Pat', format('update steward.transactions set amount = 31 where budget_id = %L',
  pg_temp.household_budget('Oaks'))), 'ok:1', 'a parent can still change that entry afterwards');
select is((select coalesce(created_by::text, 'none') || '/' || coalesce(updated_by::text, 'none')
           from steward.transactions where budget_id = pg_temp.household_budget('Oaks')),
  'none/' || pg_temp.id('Pat')::text, 'an ordinary change is still stamped with who made it (the D-2 change only lets the cascade through)');
select is((select count(*) from steward.notices where recipient_person_id = pg_temp.id('Sam')), 0::bigint, 'their own notices went with them');
select is(pg_temp.owner_of('Oaks'), pg_temp.id('Pat'), 'the owner is unchanged');
select is(private.places_used(pg_temp.id('Oaks')), 1, 'only the owner''s place is used now (Zed is removed)');

-- AC2 (TC-3.4-2): the owner hands off and is deleted in one step --------------------------
select is(pg_temp.value_as('Ivy', pg_temp.delete_sql(pg_temp.id('Jo'))), pg_temp.id('Ivy_auth')::text,
  'the owner names the other parent and deletes their account');
select is(pg_temp.owner_of('Pines'), pg_temp.id('Jo'), 'the other parent is the owner');
select is(pg_temp.events('Pines', 'owner_changed'), 1::bigint, 'history records owner_changed');
select ok(not pg_temp.exists_person('Ivy') and not exists (select 1 from steward.budgets where id = pg_temp.id('Ivy_budget'))
      and not exists (select 1 from steward.transactions where budget_id = pg_temp.id('Ivy_budget')),
  'the old owner, their budget and its spending are deleted');
select ok(pg_temp.household_budget('Pines') is not null and pg_temp.exists_person('Mo'), 'the household budget and the child stay');
select is(pg_temp.child_notices('Jo'), 0::bigint, 'a parent''s delete sends no notice');
select is(pg_temp.try_msg('Jo', pg_temp.delete_sql()), 'P0001 hand_off_required', 'the new owner is now the last parent and must hand off first');
select is(pg_temp.try_msg('Pat', pg_temp.delete_sql()), 'P0001 hand_off_required', 'Oaks''s owner, now the only active parent, is refused too');

-- The notice payload check --------------------------------------------------------------------
select throws_ok(format($$insert into steward.notices (household_id, recipient_person_id, kind, payload)
  values (%L, %L, 'child_deleted_account', '{"name": "Kit", "budget": "x"}')$$, pg_temp.id('Oaks'), pg_temp.id('Pat')),
  '23514', null, 'a child_deleted_account notice holds nothing but the name');
select throws_ok(format($$insert into steward.notices (household_id, recipient_person_id, kind, payload)
  values (%L, %L, 'child_deleted_account', '{"name": " "}')$$, pg_temp.id('Oaks'), pg_temp.id('Pat')),
  '23514', null, 'and the name is not blank');

-- B-2: whether a sign-in still has a person --------------------------------------------------
select ok(steward.sign_in_has_person(pg_temp.id('Pat_auth')), 'an active person''s sign-in has a person');
select ok(steward.sign_in_has_person(pg_temp.id('Zed_auth')), 'a removed person''s sign-in still has a person');
select ok(not steward.sign_in_has_person(pg_temp.id('Kit_auth')), 'a deleted person''s leftover sign-in has none');
select ok(not steward.sign_in_has_person(gen_random_uuid()), 'an unknown id has none');

select * from finish();
rollback;
