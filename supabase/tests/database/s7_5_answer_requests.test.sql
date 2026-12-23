-- S7.5 Approve or decline requests (DIP-S7.5; TC-7.5-1 to TC-7.5-5). Invented households only. A
-- parent who can edit the child's budget approves (one expense in the child's budget, in the main
-- spending account unless they pick another, with the category picked, tagged approved by them,
-- History written) or declines (nothing spent); the second answer is refused; a child, an adult
-- child, another household's parent and a parent of a child who is 18 and has signed in are refused
-- with nothing changed. Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'answer request tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(42);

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

create function pg_temp.approve_as(p_person text, p_request uuid, p_category uuid, p_account uuid) returns text
language sql as $$ select pg_temp.try_as(p_person, format('select steward.approve_purchase_request(%L, %L, %L)', p_request, p_category, p_account)) $$;

create function pg_temp.decline_as(p_person text, p_request uuid) returns text
language sql as $$ select pg_temp.try_as(p_person, format('select steward.decline_purchase_request(%L)', p_request)) $$;

create function pg_temp.spent_for(p_request uuid) returns int
language sql as $$ select count(*)::int from steward.transactions where purchase_request_id = p_request $$;

-- A statement run without the client role (grants skipped) but signed in as the named person,
-- so only the table's triggers and constraints decide: 'ok:<rows>' or 'SQLSTATE message'.
create function pg_temp.try_direct(p_person text, p_sql text) returns text
language plpgsql as $$
declare
  v_rows bigint;
  v_result text;
begin
  perform pg_temp.claims_for(p_person);
  begin
    execute p_sql;
    get diagnostics v_rows = row_count;
    v_result := 'ok:' || v_rows;
  exception when others then
    v_result := sqlstate || ' ' || sqlerrm;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end $$;

create function pg_temp.request_expense_sql(p_request uuid) returns text
language sql as $$
  select format(
    'insert into steward.transactions (household_id, budget_id, balance_record_id, direction, amount, description, occurred_on, source, purchase_request_id) select household_id, budget_id, balance_record_id, %L, amount, description, current_date, %L, id from steward.purchase_requests where id = %L',
    'expense', 'request', p_request)
$$;

-- Fixtures: h1 with dad (owner), mom, kid (12), sib (10) and lee (17, who turns 19 and
-- signs in below, so Lee is also the adult child); h2 with p2 and kid2 (10).
select pg_temp.make_household('h1', 'dad');
select pg_temp.add_person('h1', 'mom', 'parent', null);
select pg_temp.add_child('h1', 'kid', (current_date - interval '12 years')::date);
select pg_temp.add_child('h1', 'sib', (current_date - interval '10 years')::date);
select pg_temp.add_child('h1', 'lee', (current_date - interval '17 years')::date);
select pg_temp.make_household('h2', 'p2');
select pg_temp.add_child('h2', 'kid2', (current_date - interval '10 years')::date);
insert into steward.categories (household_id, name) values
  (pg_temp.id('h1'), 'Invented toys'), (pg_temp.id('h1'), 'Invented gone'), (pg_temp.id('h2'), 'Invented elsewhere');
insert into t_ids values
  ('toys', (select id from steward.categories where name = 'Invented toys')),
  ('gone', (select id from steward.categories where name = 'Invented gone')),
  ('elsewhere', (select id from steward.categories where name = 'Invented elsewhere'));
update steward.categories set deleted_at = now() where id = pg_temp.id('gone');
insert into steward.balance_records (household_id, budget_id, kind, name, currency, opening_balance, target_amount) values
  (pg_temp.id('h1'), pg_temp.budget_of('kid'), 'savings', 'Invented savings', 'CAD', 40, null),
  (pg_temp.id('h1'), pg_temp.budget_of('kid'), 'goal', 'Invented goal', 'CAD', 0, 50),
  (pg_temp.id('h1'), pg_temp.budget_of('kid'), 'account', 'Invented old account', 'CAD', 5, null);
insert into t_ids values
  ('kid_savings', (select id from steward.balance_records where name = 'Invented savings')),
  ('kid_goal', (select id from steward.balance_records where name = 'Invented goal')),
  ('kid_old', (select id from steward.balance_records where name = 'Invented old account'));
update steward.balance_records set archived_at = now() where id = pg_temp.id('kid_old');

-- The requests (in a block, so their 'ok:1' answers don't print as TAP lines).
do $$
begin
  perform pg_temp.ask('kid', 'h1', pg_temp.budget_of('kid'), 'kid', '24.00', 'Invented brick set', null, 'Invented reason');
  perform pg_temp.ask('kid', 'h1', pg_temp.budget_of('kid'), 'kid', '12.50', 'Invented comic');
  perform pg_temp.ask('kid', 'h1', pg_temp.budget_of('kid'), 'kid', '9.00', 'Invented game coins');
  perform pg_temp.ask('kid', 'h1', pg_temp.budget_of('kid'), 'kid', '3.00', 'Invented sticker');
  perform pg_temp.ask('kid', 'h1', pg_temp.budget_of('kid'), 'kid', '4.00', 'Invented cancelled');
  perform pg_temp.cancel_as('kid', pg_temp.request('Invented cancelled'));
  perform pg_temp.ask('lee', 'h1', pg_temp.budget_of('lee'), 'lee', '7.00', 'Invented lee ask');
end $$;
-- Lee turns 19 and signs in: parents can now only view Lee's budget (S2.4, S7.6).
update steward.people set birth_month = date_trunc('month', current_date - interval '19 years')::date, first_signed_in_at = now()
  where id = pg_temp.id('lee');

select is((select count(*) from steward.purchase_requests where status = 'pending')::int, 5, 'fixtures: five pending requests');

-- AC5: only a parent who can edit the child's budget answers --------------------------------
select is(pg_temp.approve_as('kid', pg_temp.request('Invented sticker'), null, pg_temp.id('kid_acct')), '42501 not_allowed',
  'AC5: the asking child can''t approve their own request');
select is(pg_temp.decline_as('kid', pg_temp.request('Invented sticker')), '42501 not_allowed',
  'AC5: nor decline it');
select is(pg_temp.approve_as('lee', pg_temp.request('Invented sticker'), null, pg_temp.id('kid_acct')),
  pg_temp.approve_as('sib', pg_temp.request('Invented sticker'), null, pg_temp.id('kid_acct')),
  'AC5: an adult child answers the same as a sibling');
select ok(pg_temp.approve_as('lee', pg_temp.request('Invented sticker'), null, pg_temp.id('kid_acct'))
            in ('42501 not_allowed', 'P0001 request_not_found'),
  'AC5: an adult child can''t approve');
select is(pg_temp.approve_as('p2', pg_temp.request('Invented sticker'), null, pg_temp.id('kid_acct')), 'P0001 request_not_found',
  'AC5: another household''s parent can''t approve, and learns nothing');
select is(pg_temp.decline_as('p2', pg_temp.request('Invented sticker')), 'P0001 request_not_found',
  'AC5: nor decline');
select ok(pg_temp.approve_as('dad', pg_temp.request('Invented lee ask'), null, pg_temp.id('lee_acct'))
            in ('42501 not_allowed', 'P0001 request_not_found'),
  'AC5: a parent of a child who is 18 and has signed in can''t approve');
select ok(pg_temp.decline_as('mom', pg_temp.request('Invented lee ask'))
            in ('42501 not_allowed', 'P0001 request_not_found'),
  'AC5: nor decline');
select ok((select bool_and(status = 'pending' and decided_by is null and decided_at is null)
             from steward.purchase_requests where id in (pg_temp.request('Invented sticker'), pg_temp.request('Invented lee ask')))
          and pg_temp.spent_for(pg_temp.request('Invented sticker')) = 0
          and pg_temp.spent_for(pg_temp.request('Invented lee ask')) = 0,
  'AC5: the refused answers changed nothing and spent nothing');
select is(pg_temp.approve_as('dad', gen_random_uuid(), null, pg_temp.id('kid_acct')), 'P0001 request_not_found',
  'an unknown request reads the same as another household''s');

-- No way around the functions: a request expense needs an approved request -------------------
select is(left(pg_temp.try_as('dad', pg_temp.request_expense_sql(pg_temp.request('Invented sticker'))), 5), '42501',
  'a parent can''t insert a request expense directly');
select is(left(pg_temp.try_as('kid', pg_temp.request_expense_sql(pg_temp.request('Invented sticker'))), 5), '42501',
  'nor can the child');
select is(pg_temp.try_direct('dad', pg_temp.request_expense_sql(pg_temp.request('Invented sticker'))), 'P0001 request_not_approved',
  'even past the grants, a pending request can''t have an expense');

-- AC2: approve with the request's own account -------------------------------------------------
select is(pg_temp.approve_as('dad', pg_temp.request('Invented brick set'), null, pg_temp.id('kid_acct')), 'ok:1',
  'AC2: a parent approves');
select ok((select status = 'approved' and decided_by = pg_temp.id('dad') and decided_at is not null
             and balance_record_id = pg_temp.id('kid_acct') and category_id is null
             from steward.purchase_requests where id = pg_temp.request('Invented brick set')),
  'AC2: the request is approved and names the parent');
select is(pg_temp.spent_for(pg_temp.request('Invented brick set')), 1, 'AC2: exactly one expense is made');
select ok((select budget_id = pg_temp.budget_of('kid') and balance_record_id = pg_temp.id('kid_acct')
             and direction = 'expense' and amount = 24.00 and description = 'Invented brick set'
             and source = 'request' and approval_status = 'approved' and created_by = pg_temp.id('dad')
             and category_id is null and deleted_at is null
             and occurred_on = (now() at time zone 'America/Toronto')::date
             from steward.transactions where purchase_request_id = pg_temp.request('Invented brick set')),
  'AC2: in the child''s budget and main spending account, tagged approved by that parent, dated today');
select ok(exists (select 1 from steward.audit_events
                   where row_id = pg_temp.request('Invented brick set') and kind = 'request_decided'
                     and actor_person_id = pg_temp.id('dad') and after ->> 'status' = 'approved'),
  'AC2: History records the decision');
select ok(exists (select 1 from steward.audit_events
                   where row_id = (select id from steward.transactions where purchase_request_id = pg_temp.request('Invented brick set'))),
  'AC2: History records the expense');

-- AC4: the second answer is refused --------------------------------------------------------
select is(pg_temp.approve_as('mom', pg_temp.request('Invented brick set'), null, pg_temp.id('kid_acct')), 'P0001 request_not_pending',
  'AC4: the other parent''s approve is refused');
select is(pg_temp.decline_as('mom', pg_temp.request('Invented brick set')), 'P0001 request_not_pending',
  'AC4: so is the other parent''s decline');
select is(pg_temp.approve_as('dad', pg_temp.request('Invented brick set'), null, pg_temp.id('kid_acct')), 'P0001 request_not_pending',
  'AC4: approving twice is refused');
select ok(pg_temp.spent_for(pg_temp.request('Invented brick set')) = 1
          and (select status = 'approved' and decided_by = pg_temp.id('dad') from steward.purchase_requests where id = pg_temp.request('Invented brick set')),
  'AC4: still one expense, and the first answer stands');
select is(left(pg_temp.try_direct('dad', pg_temp.request_expense_sql(pg_temp.request('Invented brick set'))), 5), '23505',
  'AC4: even past the grants, an approved request can''t get a second expense');
select is(pg_temp.approve_as('dad', pg_temp.request('Invented cancelled'), null, pg_temp.id('kid_acct')), 'P0001 request_not_pending',
  'a cancelled request can''t be approved');

-- AC2: another account and a category ---------------------------------------------------------
select is(pg_temp.approve_as('mom', pg_temp.request('Invented comic'), null, pg_temp.id('kid_goal')), 'P0001 account_unavailable',
  'a goal can''t pay for a request');
select is(pg_temp.approve_as('mom', pg_temp.request('Invented comic'), null, pg_temp.id('kid_old')), 'P0001 account_unavailable',
  'nor can an archived account');
select is(pg_temp.approve_as('mom', pg_temp.request('Invented comic'), null, pg_temp.id('sib_acct')), 'P0001 account_unavailable',
  'nor another budget''s account');
select is(pg_temp.approve_as('mom', pg_temp.request('Invented comic'), pg_temp.id('gone'), pg_temp.id('kid_savings')), 'P0001 category_unavailable',
  'a deleted category is refused');
select is(pg_temp.approve_as('mom', pg_temp.request('Invented comic'), pg_temp.id('elsewhere'), pg_temp.id('kid_savings')), 'P0001 category_unavailable',
  'another household''s category is refused');
select ok((select status = 'pending' from steward.purchase_requests where id = pg_temp.request('Invented comic'))
          and pg_temp.spent_for(pg_temp.request('Invented comic')) = 0,
  'the refused approves left it pending and spent nothing');
select is(pg_temp.approve_as('mom', pg_temp.request('Invented comic'), pg_temp.id('toys'), pg_temp.id('kid_savings')), 'ok:1',
  'AC2: a parent approves with another account and a category');
select ok((select t.balance_record_id = pg_temp.id('kid_savings') and t.category_id = pg_temp.id('toys')
             and t.created_by = pg_temp.id('mom') and t.approval_status = 'approved'
             and r.balance_record_id = pg_temp.id('kid_savings') and r.category_id = pg_temp.id('toys') and r.decided_by = pg_temp.id('mom')
             from steward.transactions t join steward.purchase_requests r on r.id = t.purchase_request_id
             where r.id = pg_temp.request('Invented comic')),
  'AC2: the expense and the request carry the account and category picked');

-- AC3: decline spends nothing ------------------------------------------------------------------
select is(pg_temp.decline_as('mom', pg_temp.request('Invented game coins')), 'ok:1', 'AC3: a parent declines');
select ok((select status = 'declined' and decided_by = pg_temp.id('mom') and decided_at is not null
             from steward.purchase_requests where id = pg_temp.request('Invented game coins'))
          and pg_temp.spent_for(pg_temp.request('Invented game coins')) = 0,
  'AC3: it is declined, names the parent, and nothing is spent');
select ok(exists (select 1 from steward.audit_events
                   where row_id = pg_temp.request('Invented game coins') and kind = 'request_decided' and after ->> 'status' = 'declined'),
  'AC3: History records the decline');
select is(pg_temp.count_as('kid', format('select count(*) from steward.purchase_requests where id = %L and status = %L',
                                         pg_temp.request('Invented game coins'), 'declined')), 1::bigint,
  'AC3: the child can read that it was declined');
select is(pg_temp.approve_as('dad', pg_temp.request('Invented game coins'), null, pg_temp.id('kid_acct')), 'P0001 request_not_pending',
  'AC4: a declined request can''t be approved afterwards');
select is(pg_temp.try_direct('dad', pg_temp.request_expense_sql(pg_temp.request('Invented game coins'))), 'P0001 request_not_approved',
  'even past the grants, a declined request can''t have an expense');

-- The functions' own safety ----------------------------------------------------------------
select ok(has_function_privilege('authenticated', 'steward.approve_purchase_request(uuid, uuid, uuid)', 'execute')
          and has_function_privilege('authenticated', 'steward.decline_purchase_request(uuid)', 'execute')
          and not has_function_privilege('anon', 'steward.approve_purchase_request(uuid, uuid, uuid)', 'execute')
          and not has_function_privilege('anon', 'steward.decline_purchase_request(uuid)', 'execute')
          and not has_function_privilege('authenticated', 'private.lock_request_to_answer(uuid)', 'execute'),
  'signed-in callers may call approve and decline; anon may not; nobody calls the shared check directly');
select ok((select bool_and(prosecdef and proconfig = array['search_path=""']) from pg_proc
            where oid in ('steward.approve_purchase_request(uuid, uuid, uuid)'::regprocedure,
                          'steward.decline_purchase_request(uuid)'::regprocedure,
                          'private.lock_request_to_answer(uuid)'::regprocedure)),
  'all three are security definer with an empty search_path');

select * from finish();
rollback;
