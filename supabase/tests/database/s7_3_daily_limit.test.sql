-- S7.3 Daily spending limit and "not approved" (DIP-S7.3; TC-7.3-1 to TC-7.3-4). Invented households
-- only. A parent sets a limit for a child under 18; the child's spending counts against it in the
-- household's time zone and yesterday's doesn't (AC1); going over is saved, marked not_approved and
-- leaves one over_daily_limit notice for each active parent, never the child or anyone else (AC2,
-- DIP-S7.3 B-2); a child 18 or over is never marked (AC3); the child can't change their own limit
-- (AC4). Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'daily limit tests: the database is not empty; they run only on a fresh local database';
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

-- An expense added by the named person in their own main spending account: the new row's id.
create function pg_temp.spend(p_person text, p_amount numeric, p_day date) returns uuid
language plpgsql as $$
declare
  v_tag text := 'Invented snack ' || gen_random_uuid()::text;
  v_result text;
begin
  v_result := pg_temp.try_as(p_person, format(
    'insert into steward.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on, direction) values (%L, %L, %L, %s, %L, %L, %L)',
    (select household_id from steward.people where id = pg_temp.id(p_person)), pg_temp.budget_of(p_person),
    pg_temp.id(p_person || '_acct'), p_amount, v_tag, p_day, 'expense'));
  if v_result <> 'ok:1' then
    raise exception 'spend failed: %', v_result;
  end if;
  return (select id from steward.transactions where description = v_tag);
end $$;

create function pg_temp.status(p_id uuid) returns text
language sql as $$ select approval_status::text from steward.transactions where id = p_id $$;

create function pg_temp.notices_for(p_tx uuid) returns bigint
language sql as $$ select count(*) from steward.notices where kind = 'over_daily_limit' and payload ->> 'transaction_id' = p_tx::text $$;

-- Fixtures ----------------------------------------------------------------------------------
select pg_temp.make_household('h1', 'dad');
-- exparent is removed before the second parent joins: a family has at most 2 active parents (STEW-161).
select pg_temp.add_person('h1', 'exparent', 'parent', null);
update steward.people set status = 'removed' where id = pg_temp.id('exparent');
select pg_temp.add_person('h1', 'mom', 'parent', null);
select pg_temp.add_person('h1', 'aunt', 'other_adult', null);
select pg_temp.add_child('h1', 'kid', (current_date - interval '12 years')::date);
select pg_temp.add_child('h1', 'sam', (current_date - interval '17 years')::date);
select pg_temp.make_household('h2', 'p2');

create temporary table t_day (today date, yesterday date);
insert into t_day select (now() at time zone 'America/Toronto')::date, (now() at time zone 'America/Toronto')::date - 1;
create function pg_temp.today() returns date language sql as $$ select today from t_day $$;
create function pg_temp.yesterday() returns date language sql as $$ select yesterday from t_day $$;

-- AC1: a parent sets the limit; the day is the household's ---------------------------------------
select is(pg_temp.try_as('dad', format('insert into steward.daily_limits (household_id, child_person_id, amount) values (%L, %L, 10)',
                                       pg_temp.id('h1'), pg_temp.id('kid'))),
          'ok:1', 'a parent sets a daily limit for a child under 18');
select is(pg_temp.try_as('mom', format('update steward.daily_limits set amount = 10.00 where child_person_id = %L', pg_temp.id('kid'))),
          'ok:1', 'the other parent can change it');
select is(pg_temp.count_as('kid', 'select count(*) from steward.daily_limits'), 1::bigint, 'the child reads their own limit (Child home)');

insert into t_ids values ('yday', pg_temp.spend('kid', 8, pg_temp.yesterday()));
select is(pg_temp.status(pg_temp.id('yday')), 'not_needed', 'yesterday''s $8 is under that day''s limit');
insert into t_ids values ('nine', pg_temp.spend('kid', 9, pg_temp.today()));
select is(pg_temp.status(pg_temp.id('nine')), 'not_needed', 'today''s $9 is under: yesterday''s spending does not count today (reset at midnight)');
select is((select count(*) from steward.notices where kind = 'over_daily_limit'), 0::bigint, 'spending under the limit leaves no notice');

-- AC2: over the limit is saved, marked and seen by the parents ----------------------------------
insert into t_ids values ('two', pg_temp.spend('kid', 2, pg_temp.today()));
select is(pg_temp.status(pg_temp.id('two')), 'not_approved', 'today''s $2 more takes the day over $10: marked not approved');
select ok(exists (select 1 from steward.transactions where id = pg_temp.id('two') and deleted_at is null),
          'the over-limit expense is saved, not blocked');
select is(pg_temp.notices_for(pg_temp.id('two')), 2::bigint, 'one notice for each active parent');
select is((select array_agg(recipient_person_id order by recipient_person_id) from steward.notices
            where kind = 'over_daily_limit' and payload ->> 'transaction_id' = pg_temp.id('two')::text),
          (select array_agg(id order by id) from steward.people where id in (pg_temp.id('dad'), pg_temp.id('mom'))),
          'the notices go to the two active parents, not the child, the other adult or a removed parent');
select is((select payload from steward.notices where recipient_person_id = pg_temp.id('dad') and kind = 'over_daily_limit'),
          jsonb_build_object('transaction_id', pg_temp.id('two'), 'budget_id', pg_temp.budget_of('kid'),
                             'child_person_id', pg_temp.id('kid'), 'amount', 2.00, 'occurred_on', pg_temp.today()),
          'the notice names the entry, the budget, the child, the amount and the day');
select is(pg_temp.try_as('kid', format('update steward.transactions set description = %L where id = %L', 'Invented juice', pg_temp.id('two'))),
          'ok:1', 'the child edits the marked entry''s description');
select is(pg_temp.notices_for(pg_temp.id('two')), 2::bigint, 'an edit to an entry already not approved sends no new notice');
select is(pg_temp.try_as('kid', format('update steward.transactions set amount = 12 where id = %L', pg_temp.id('nine'))),
          'ok:1', 'the child raises today''s $9 to $12');
select is(pg_temp.status(pg_temp.id('nine')), 'not_approved', 'an edit that takes the day over is marked not approved');
select is(pg_temp.notices_for(pg_temp.id('nine')), 2::bigint, 'and the parents get a notice for it');
select is(pg_temp.count_as('dad', 'select count(*) from steward.notices where kind = ''over_daily_limit'''), 2::bigint,
          'a parent reads their own two notices');
select is(pg_temp.count_as('kid', 'select count(*) from steward.notices'), 0::bigint, 'the child reads none of the parents'' notices');
select is(pg_temp.count_as('aunt', 'select count(*) from steward.notices'), 0::bigint, 'the other adult reads none');
select is(pg_temp.count_as('p2', 'select count(*) from steward.notices'), 0::bigint, 'a parent in another household reads none');
select is(pg_temp.try_as('kid', format('insert into steward.notices (household_id, recipient_person_id, kind, payload) values (%L, %L, %L, %L)',
                                       pg_temp.id('h1'), pg_temp.id('kid'), 'over_daily_limit', '{}')),
          '42501 permission denied for table notices', 'a client cannot make a notice');
select ok(not has_function_privilege('authenticated', 'private.notify_over_daily_limit()', 'execute')
          and not has_function_privilege('anon', 'private.notify_over_daily_limit()', 'execute'),
          'the notice trigger function is not callable by client roles');
select ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc
            where oid = 'private.notify_over_daily_limit()'::regprocedure),
          'the notice trigger function is security definer with a fixed search path');
select throws_ok(format('insert into steward.notices (household_id, recipient_person_id, kind, payload) values (%L, %L, %L, %L)',
                        pg_temp.id('h1'), pg_temp.id('dad'), 'over_daily_limit', '{"transaction_id": 1}'),
                 '23514', null, 'an over_daily_limit notice with a wrong payload is refused');

-- AC3: a child 18 or over is never marked ----------------------------------------------------------
select is(pg_temp.try_as('dad', format('insert into steward.daily_limits (household_id, child_person_id, amount) values (%L, %L, 10)',
                                       pg_temp.id('h1'), pg_temp.id('sam'))),
          'ok:1', 'a limit set while the child is 17');
update steward.people set birth_month = date_trunc('month', current_date - interval '19 years')::date where id = pg_temp.id('sam');
insert into t_ids values ('sam50', pg_temp.spend('sam', 50, pg_temp.today()));
select is(pg_temp.status(pg_temp.id('sam50')), 'not_needed', 'once 18 or over, spending over the old limit is not marked');
select is(pg_temp.notices_for(pg_temp.id('sam50')), 0::bigint, 'and leaves no notice');
select is(pg_temp.try_as('dad', format('update steward.daily_limits set amount = 20 where child_person_id = %L', pg_temp.id('sam'))),
          'P0001 minor_required', 'a limit cannot be changed for a child 18 or over');

-- AC4: the child cannot change their own limit -------------------------------------------------
select ok(pg_temp.try_as('kid', format('update steward.daily_limits set amount = 500 where child_person_id = %L', pg_temp.id('kid'))) in ('ok:0', '42501 permission denied for table daily_limits')
          and pg_temp.try_as('kid', format('delete from steward.daily_limits where child_person_id = %L', pg_temp.id('kid'))) in ('ok:0', '42501 permission denied for table daily_limits'),
          'the child''s update and delete of their own limit change nothing');
select is((select amount from steward.daily_limits where child_person_id = pg_temp.id('kid')), 10.00::numeric(12,2),
          'the limit is unchanged after the child''s attempts');

select * from finish();
rollback;
