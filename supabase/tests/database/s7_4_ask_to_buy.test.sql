-- S7.4 Ask to buy and cancel (DIP-S7.4; TC-7.4-1 to TC-7.4-4). Invented households only. A child
-- under 18 asks with item and amount (category and reason optional) and the request is pending in
-- their main spending account (AC1); the child cancels their own pending request and it can't be
-- answered or cancelled again (AC2, D-1, B-3); a zero, negative or non-numeric amount is refused
-- (AC3); a request in someone else's budget is refused, and nobody but the child sees or cancels
-- it (AC4). Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'ask to buy tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(30);

-- Helpers ---------------------------------------------------------------------------
create temporary table t_ids (name text primary key, id uuid);

create function pg_temp.id(p_name text) returns uuid
language sql as $$ select id from t_ids where name = p_name $$;

create function pg_temp.add_person(p_household text, p_name text, p_role steward.person_role, p_birth date) returns uuid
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
  insert into t_ids values (p_name, v_household), (p_owner, v_owner),
    (p_name || '_house', (select id from steward.budgets where household_id = v_household and kind = 'household'));
  return v_household;
end $$;

create function pg_temp.budget_of(p_person text) returns uuid
language sql as $$ select id from steward.budgets where owner_person_id = pg_temp.id(p_person) and kind = 'personal' $$;

create function pg_temp.claims_for(p_person text) returns void
language plpgsql as $$
declare
  v_user uuid;
begin
  select auth_user_id into v_user from steward.people where id = pg_temp.id(p_person);
  perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
end $$;

-- Runs a statement as the named person under `authenticated`: 'ok:<rows>' or 'SQLSTATE message'.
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
    v_result := sqlstate || ' ' || sqlerrm;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

-- One count read as the named person under `authenticated`.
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

create function pg_temp.add_child(p_household text, p_name text, p_birth date) returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  v_id := pg_temp.add_person(p_household, p_name, 'child', p_birth);
  insert into t_ids values (p_name || '_acct', (select id from steward.balance_records
                                                 where budget_id = pg_temp.budget_of(p_name) and is_main_spending));
  if pg_temp.id(p_name || '_acct') is null then
    insert into steward.balance_records (household_id, budget_id, kind, name, currency, opening_balance, is_main_spending)
      values (pg_temp.id(p_household), pg_temp.budget_of(p_name), 'account', 'Invented spending', 'CAD', 25, true);
    update t_ids set id = (select id from steward.balance_records where budget_id = pg_temp.budget_of(p_name) and is_main_spending)
      where name = p_name || '_acct';
  end if;
  return v_id;
end $$;

-- A request the named person tries to make: try_as's answer. The amount goes in as text, so a
-- non-numeric one reaches the database as it would from the app.
create function pg_temp.ask(p_person text, p_household text, p_budget uuid, p_child text, p_amount text,
                            p_what text, p_category uuid default null, p_reason text default null) returns text
language sql as $$
  select pg_temp.try_as(p_person, format(
    'insert into steward.purchase_requests (household_id, budget_id, child_person_id, amount, description, category_id, reason) values (%L, %L, %L, %L, %L, %L, %L)',
    pg_temp.id(p_household), p_budget, pg_temp.id(p_child), p_amount, p_what, p_category, p_reason))
$$;

create function pg_temp.request(p_what text) returns uuid
language sql as $$ select id from steward.purchase_requests where description = p_what $$;

create function pg_temp.cancel_as(p_person text, p_request uuid) returns text
language sql as $$ select pg_temp.try_as(p_person, format('select steward.cancel_purchase_request(%L)', p_request)) $$;

-- Fixtures: h1 with dad (owner), mom, kid (12), sib (10) and sam (19); h2 with p2 and kid2 (10).
select pg_temp.make_household('h1', 'dad');
select pg_temp.add_person('h1', 'mom', 'parent', null);
select pg_temp.add_child('h1', 'kid', (current_date - interval '12 years')::date);
select pg_temp.add_child('h1', 'sib', (current_date - interval '10 years')::date);
select pg_temp.add_child('h1', 'sam', (current_date - interval '19 years')::date);
select pg_temp.make_household('h2', 'p2');
select pg_temp.add_child('h2', 'kid2', (current_date - interval '10 years')::date);
insert into steward.categories (household_id, name) values (pg_temp.id('h1'), 'Invented toys');
insert into t_ids values ('toys', (select id from steward.categories where name = 'Invented toys'));

-- AC1: ask with item and amount, then with category and reason ---------------------------
select is(pg_temp.ask('kid', 'h1', pg_temp.budget_of('kid'), 'kid', '24.00', 'Invented brick set'), 'ok:1',
  'AC1: a child under 18 sends a request with item and amount');
select is((select status::text from steward.purchase_requests where id = pg_temp.request('Invented brick set')), 'pending',
  'AC1: it is pending');
select is((select balance_record_id from steward.purchase_requests where id = pg_temp.request('Invented brick set')), pg_temp.id('kid_acct'),
  'AC1: its account is the child''s main spending account');
select ok((select decided_at is null and decided_by is null and category_id is null and reason is null
             from steward.purchase_requests where id = pg_temp.request('Invented brick set')),
  'AC1: nobody has answered it, and the optional fields are empty');
select is(pg_temp.ask('kid', 'h1', pg_temp.budget_of('kid'), 'kid', '12.50', 'Invented comic', pg_temp.id('toys'), 'Invented reason'), 'ok:1',
  'AC1: a request with a category and a reason is sent too');
select ok((select category_id = pg_temp.id('toys') and reason = 'Invented reason' and amount = 12.50
             from steward.purchase_requests where id = pg_temp.request('Invented comic')),
  'AC1: the category, reason and amount are kept');

-- AC2: the child cancels their own pending request ----------------------------------------
select is(pg_temp.cancel_as('kid', pg_temp.request('Invented comic')), 'ok:1', 'AC2: the child cancels their pending request');
select ok((select status = 'cancelled' and decided_at is not null and decided_by is null
             from steward.purchase_requests where id = pg_temp.request('Invented comic')),
  'AC2: it is cancelled, with the time set and no parent named (B-3)');
select is(pg_temp.cancel_as('kid', pg_temp.request('Invented comic')), 'P0001 request_not_pending',
  'AC2: it can''t be cancelled twice');
select pg_temp.try_as('dad', format('update steward.purchase_requests set status = %L where id = %L', 'approved', pg_temp.request('Invented comic')));
select is((select status::text from steward.purchase_requests where id = pg_temp.request('Invented comic')), 'cancelled',
  'AC2: a parent can no longer answer it; it stays cancelled');
select is((select count(*) from steward.audit_events where row_id = pg_temp.request('Invented comic'))::int, 0,
  'AC2: a cancel writes no History (only parents'' decisions do)');

-- AC3: zero, negative and non-numeric amounts ---------------------------------------------
select is(left(pg_temp.ask('kid', 'h1', pg_temp.budget_of('kid'), 'kid', '0', 'Invented zero'), 5), '23514',
  'AC3: an amount of zero is refused');
select is(left(pg_temp.ask('kid', 'h1', pg_temp.budget_of('kid'), 'kid', '-5', 'Invented negative'), 5), '23514',
  'AC3: a negative amount is refused');
select is(left(pg_temp.ask('kid', 'h1', pg_temp.budget_of('kid'), 'kid', 'abc', 'Invented letters'), 5), '22P02',
  'AC3: a non-numeric amount is refused');
select is((select count(*) from steward.purchase_requests where description in ('Invented zero', 'Invented negative', 'Invented letters'))::int, 0,
  'AC3: none of them was saved');
select is(pg_temp.ask('sam', 'h1', pg_temp.budget_of('sam'), 'sam', '5', 'Invented grown-up ask'), 'P0001 minor_required',
  'AC3 (DVP row 34): a child 18 or over can''t ask');

-- AC4: someone else's budget. The budget rule (child_budget_required) runs before the access
-- rule, so a budget that isn't the child's own is refused by it; a request in someone else's name
-- is refused by the access rule (42501).
select is(pg_temp.ask('kid', 'h1', pg_temp.budget_of('sib'), 'kid', '5', 'Invented sib ask 1'), 'P0001 child_budget_required',
  'AC4: a child can''t ask in a sibling''s budget');
select is(left(pg_temp.ask('kid', 'h1', pg_temp.budget_of('sib'), 'sib', '5', 'Invented sib ask 2'), 5), '42501',
  'AC4: a child can''t ask in a sibling''s name');
select is(pg_temp.ask('kid', 'h1', pg_temp.budget_of('dad'), 'kid', '5', 'Invented dad ask'), 'P0001 child_budget_required',
  'AC4: a child can''t ask in a parent''s budget');
select is(pg_temp.ask('kid', 'h2', pg_temp.budget_of('kid2'), 'kid', '5', 'Invented other ask'), 'P0001 child_budget_required',
  'AC4: a child can''t ask in another household''s budget');
select is(left(pg_temp.ask('dad', 'h1', pg_temp.budget_of('kid'), 'kid', '5', 'Invented parent ask'), 5), '42501',
  'AC4: a parent can''t ask in the child''s name');

-- Nobody but the child lists or cancels a pending request (the coordinator's build note) ----
select is(pg_temp.ask('sib', 'h1', pg_temp.budget_of('sib'), 'sib', '8', 'Invented sib request'), 'ok:1',
  'the sibling sends a request of their own');
select is(pg_temp.count_as('kid', 'select count(*) from steward.purchase_requests where status = ''pending'''), 1::bigint,
  'the child''s pending list holds only their own request, not the sibling''s');
select is(pg_temp.cancel_as('kid', pg_temp.request('Invented sib request')), 'P0001 request_not_found',
  'AC4: a child can''t cancel a sibling''s request');
select is(pg_temp.cancel_as('dad', pg_temp.request('Invented sib request')), 'P0001 request_not_found',
  'AC4: a parent can''t cancel it either');
select is(pg_temp.cancel_as('p2', pg_temp.request('Invented sib request')), 'P0001 request_not_found',
  'AC4: another household can''t cancel it');
select is((select status::text from steward.purchase_requests where id = pg_temp.request('Invented sib request')), 'pending',
  'AC4: the sibling''s request is still pending');
select is(pg_temp.cancel_as('kid', gen_random_uuid()), 'P0001 request_not_found',
  'an unknown request reads the same as someone else''s');

-- The function's own safety ---------------------------------------------------------------
select ok(has_function_privilege('authenticated', 'steward.cancel_purchase_request(uuid)', 'execute')
          and not has_function_privilege('anon', 'steward.cancel_purchase_request(uuid)', 'execute'),
  'signed-in callers may call cancel_purchase_request; anon may not');
select ok((select prosecdef and proconfig = array['search_path=""'] from pg_proc
            where oid = 'steward.cancel_purchase_request(uuid)'::regprocedure),
  'cancel_purchase_request is security definer with an empty search_path');

select * from finish();
rollback;
