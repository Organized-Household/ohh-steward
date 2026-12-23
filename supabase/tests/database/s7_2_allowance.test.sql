-- S7.2 Allowance: expected and received (DIP-S7.2; TC-7.2-1 to TC-7.2-4). Invented households only.
-- The job is called with a fixed p_now where a test needs another day; everything else reads the
-- real clock in the household's time zone, as the app does. Runs with `supabase test db` against a
-- fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'allowance tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(51);

-- Helpers ---------------------------------------------------------------------------
create temporary table t_ids (name text primary key, id uuid);

create function pg_temp.id(p_name text) returns uuid
language sql as $$ select id from t_ids where name = p_name $$;

create function pg_temp.today() returns date
language sql as $$ select (now() at time zone 'America/Toronto')::date $$;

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

create function pg_temp.add_person(p_household text, p_name text, p_role steward.person_role, p_birth date) returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
  v_account uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email)
    values (v_user, 'authenticated', 'authenticated', v_user::text || '@example.invalid');
  insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type, birth_month)
    values (v_id, pg_temp.id(p_household), v_user, p_name, p_role, 'email', date_trunc('month', p_birth)::date);
  insert into steward.balance_records (id, household_id, budget_id, kind, name, currency, opening_balance, is_main_spending)
    select v_account, b.household_id, b.id, 'account', 'Invented spending', b.currency, 20, true
    from steward.budgets b where b.owner_person_id = v_id and b.kind = 'personal';
  insert into t_ids values (p_name, v_id), (p_name || '_main', v_account);
  return v_id;
end $$;

create function pg_temp.budget_of(p_person text) returns uuid
language sql as $$ select id from steward.budgets where owner_person_id = pg_temp.id(p_person) and kind = 'personal' $$;

create function pg_temp.balance(p_record text) returns numeric
language sql as $$ select current_balance from steward.balance_record_totals where balance_record_id = pg_temp.id(p_record) $$;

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

-- Calls mark_allowance_received as the named person: its status, or 'SQLSTATE message'.
create function pg_temp.mark_as(p_person text, p_entry uuid) returns text
language plpgsql as $$
declare
  v_result jsonb;
  v_text text;
begin
  perform pg_temp.claims_for(p_person);
  begin
    set local role authenticated;
    v_result := steward.mark_allowance_received(p_entry);
    reset role;
    v_text := v_result ->> 'status';
    insert into t_ids values ('last_tx', (v_result ->> 'transaction_id')::uuid)
      on conflict (name) do update set id = excluded.id;
  exception when others then
    reset role;
    v_text := sqlstate || ' ' || sqlerrm;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_text;
end $$;

-- An entry the database itself puts in (as the job does), with its amount.
create function pg_temp.entry(p_key text, p_schedule text, p_due date, p_amount numeric) returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into steward.allowance_entries (id, household_id, budget_id, schedule_id, due_date, amount)
    select v_id, s.household_id, s.budget_id, s.id, p_due, p_amount
    from steward.allowance_schedules s where s.id = pg_temp.id(p_schedule);
  insert into t_ids values (p_key, v_id);
  return v_id;
end $$;

create function pg_temp.schedule_sql(p_child text, p_amount numeric, p_frequency text, p_day int, p_start date, p_record text) returns text
language sql as $$
  select format('insert into steward.allowance_schedules (household_id, budget_id, child_person_id, amount, frequency, day, start_date, destination_record_id) values (%L, %L, %L, %s, %L, %s, %L, %L)',
                p.household_id, pg_temp.budget_of(p_child), p.id, p_amount, p_frequency, p_day, p_start, pg_temp.id(p_record))
  from steward.people p where p.id = pg_temp.id(p_child)
$$;

create function pg_temp.entries_from(p_schedule text) returns date
language sql as $$ select entries_from from steward.allowance_schedules where id = pg_temp.id(p_schedule) $$;

-- Sets entries_from back, as the database itself could for a schedule saved weeks ago.
create function pg_temp.saved_on(p_schedule text, p_day date) returns void
language plpgsql as $$
begin
  alter table steward.allowance_schedules disable trigger allowance_schedules_entries_from;
  update steward.allowance_schedules set entries_from = p_day where id = pg_temp.id(p_schedule);
  alter table steward.allowance_schedules enable trigger allowance_schedules_entries_from;
end $$;

-- Invented households --------------------------------------------------------------
select pg_temp.make_household('Oaks', 'Pat');
select pg_temp.add_person('Oaks', 'Leo', 'child', '2014-05-01');
select pg_temp.add_person('Oaks', 'Mia', 'child', '2016-08-09');
select pg_temp.add_person('Oaks', 'Ana', 'other_adult', null);
select pg_temp.add_person('Oaks', 'Sam', 'child', (current_date - interval '20 years')::date);
select pg_temp.make_household('Pines', 'Ray');

-- Sam is 18 or older and has signed in, so a parent only reads Sam's budget.
update auth.users set last_sign_in_at = now() where id = (select auth_user_id from steward.people where id = pg_temp.id('Sam'));

-- A second account in Leo's budget for the allowance to go into.
insert into steward.balance_records (household_id, budget_id, kind, name, currency, opening_balance)
  values (pg_temp.id('Oaks'), pg_temp.budget_of('Leo'), 'account', 'Invented jar', 'CAD', 0);
insert into t_ids select 'Leo_jar', id from steward.balance_records where name = 'Invented jar';

-- AC1 / TC-7.2-1: a parent saves a schedule, history records it ------------------------
select is(pg_temp.try_as('Pat', pg_temp.schedule_sql('Leo', 5, 'weekly', extract(isodow from pg_temp.today())::int,
                                                     pg_temp.today() - 70, 'Leo_jar')),
          'ok:1', 'a parent saves an amount, frequency, day and start date for a child');
insert into t_ids select 'leo_sched', id from steward.allowance_schedules where child_person_id = pg_temp.id('Leo');
select is((select concat_ws(' ', amount, frequency, day, start_date = pg_temp.today() - 70, destination_record_id = pg_temp.id('Leo_jar'), active)
           from steward.allowance_schedules where id = pg_temp.id('leo_sched')),
          '5.00 weekly ' || extract(isodow from pg_temp.today())::int || ' t t t', 'the schedule is saved as set');
select is((select count(*) from steward.audit_events
           where kind = 'child_budget_edit' and table_name = 'allowance_schedules' and row_id = pg_temp.id('leo_sched')
             and actor_person_id = pg_temp.id('Pat') and before is null and (after ->> 'amount')::numeric = 5),
          1::bigint, 'the history records the parent saving it');
select is(pg_temp.entries_from('leo_sched'), pg_temp.today(), 'a new schedule makes entries from the day it was saved (B-2)');

-- AC4 / TC-7.2-4: only a parent who can edit the child's budget may change it ---------------
select matches(pg_temp.try_as('Leo', pg_temp.schedule_sql('Leo', 50, 'weekly', 1, pg_temp.today(), 'Leo_main')),
               '^42501', 'a child cannot set up their own allowance');
select is(pg_temp.try_as('Leo', format('update steward.allowance_schedules set amount = 50 where id = %L', pg_temp.id('leo_sched'))),
          'ok:0', 'a child''s change to their schedule changes nothing');
select is((select amount from steward.allowance_schedules where id = pg_temp.id('leo_sched')), 5.00::numeric,
          'the amount is still the parent''s');
select matches(pg_temp.try_as('Ana', pg_temp.schedule_sql('Leo', 5, 'weekly', 1, pg_temp.today(), 'Leo_main')),
               '^42501', 'the other adult cannot set up an allowance');
select matches(pg_temp.try_as('Ray', pg_temp.schedule_sql('Leo', 5, 'weekly', 1, pg_temp.today(), 'Leo_main')),
               '^42501', 'a parent in another household cannot set one up');
select matches(pg_temp.try_as('Pat', pg_temp.schedule_sql('Sam', 5, 'weekly', 1, pg_temp.today(), 'Sam_main')),
               '^42501', 'a parent cannot set one up for a child 18 or older who has signed in');
select matches(pg_temp.try_as('Pat', format('update steward.allowance_schedules set entries_from = %L where id = %L',
                                            pg_temp.today() - 100, pg_temp.id('leo_sched'))),
               '^42501', 'nobody can write entries_from from the app (B-2)');

-- AC2 / TC-7.2-2: due days make expected entries that are in no balance ---------------------
select pg_temp.saved_on('leo_sched', pg_temp.today() - 70);
select is(private.create_due_allowance_entries(), 11, 'the job makes the eleven weekly entries due since the start');
select is((select string_agg(distinct (amount::text || ' ' || status::text), ',') from steward.allowance_entries
           where schedule_id = pg_temp.id('leo_sched')),
          '5.00 expected', 'each is expected with the schedule''s amount that day (B-1)');
select is((select count(*) from steward.allowance_entries where schedule_id = pg_temp.id('leo_sched') and due_date = pg_temp.today()),
          1::bigint, 'today''s entry is there for Child home');
select is(pg_temp.balance('Leo_jar') || ' ' || pg_temp.balance('Leo_main'), '0.00 20.00', 'expected entries count in no balance');

-- B-1: changing the amount leaves every existing entry as it is ------------------------------
select is(pg_temp.try_as('Pat', format('update steward.allowance_schedules set amount = 8 where id = %L', pg_temp.id('leo_sched'))),
          'ok:1', 'a parent raises the allowance to $8');
select is((select count(*) from steward.allowance_entries where schedule_id = pg_temp.id('leo_sched') and amount = 5),
          11::bigint, 'every entry already made keeps $5');
select is(pg_temp.entries_from('leo_sched'), pg_temp.today() - 70, 'a change to the amount alone leaves entries_from (B-2)');
select is(private.create_due_allowance_entries(now() + interval '7 days'), 1, 'next week''s entry is made');
select is((select amount from steward.allowance_entries where schedule_id = pg_temp.id('leo_sched') and due_date = pg_temp.today() + 7),
          8.00::numeric, 'and it has the new amount');
select is((select count(*) from steward.audit_events where table_name = 'allowance_schedules' and row_id = pg_temp.id('leo_sched')
           and (before ->> 'amount')::numeric = 5 and (after ->> 'amount')::numeric = 8),
          1::bigint, 'the history records the change of amount');

-- B-2: a change of day, frequency, start date or a restart makes no back-dated entries --------
select is(pg_temp.try_as('Pat', format('update steward.allowance_schedules set day = %s where id = %L',
                                       extract(isodow from pg_temp.today() + 1)::int, pg_temp.id('leo_sched'))),
          'ok:1', 'a parent moves the allowance to another weekday');
select is(pg_temp.entries_from('leo_sched'), pg_temp.today(), 'a change of day sets entries_from to today');
select is(private.create_due_allowance_entries(now() + interval '7 days'), 1, 'the job makes only the new weekday''s next entry, nothing back-dated');
select is((select count(*) from steward.allowance_entries where schedule_id = pg_temp.id('leo_sched') and status = 'expected'
           and due_date <= pg_temp.today()), 11::bigint, 'the past expected entries already made stay as they are');

select pg_temp.saved_on('leo_sched', pg_temp.today() - 30);
select is(pg_temp.try_as('Pat', format('update steward.allowance_schedules set frequency = %L where id = %L', 'every_two_weeks', pg_temp.id('leo_sched'))),
          'ok:1', 'a parent changes how often');
select is(pg_temp.entries_from('leo_sched'), pg_temp.today(), 'a change of frequency sets entries_from to today');

select pg_temp.saved_on('leo_sched', pg_temp.today() - 30);
select is(pg_temp.try_as('Pat', format('update steward.allowance_schedules set start_date = %L where id = %L', pg_temp.today() - 60, pg_temp.id('leo_sched'))),
          'ok:1', 'a parent changes the start date');
select is(pg_temp.entries_from('leo_sched'), pg_temp.today(), 'a change of start date sets entries_from to today');

select pg_temp.saved_on('leo_sched', pg_temp.today() - 30);
select is(pg_temp.try_as('Pat', format('update steward.allowance_schedules set active = false where id = %L', pg_temp.id('leo_sched'))),
          'ok:1', 'a parent stops the allowance');
select is(pg_temp.entries_from('leo_sched'), pg_temp.today() - 30, 'stopping leaves entries_from');
select is(pg_temp.try_as('Pat', format('update steward.allowance_schedules set active = true where id = %L', pg_temp.id('leo_sched'))),
          'ok:1', 'and starts it again');
select is(pg_temp.entries_from('leo_sched'), pg_temp.today(), 'starting again sets entries_from to today');

-- AC3 / TC-7.2-3: the child or a parent marks it received, once ------------------------------
select is(pg_temp.mark_as('Leo', (select id from steward.allowance_entries where schedule_id = pg_temp.id('leo_sched') and due_date = pg_temp.today())),
          'received', 'the child marks today''s allowance received');
insert into t_ids values ('leo_tx', pg_temp.id('last_tx'));
select is((select concat_ws(' ', t.direction, t.amount, t.source, t.balance_record_id = pg_temp.id('Leo_jar'),
                            t.budget_id = pg_temp.budget_of('Leo'), t.occurred_on = pg_temp.today(), t.created_by = pg_temp.id('Leo'))
           from steward.transactions t where t.id = pg_temp.id('leo_tx')),
          'income 5.00 allowance t t t t',
          'one income entry: the entry''s stored $5 (not the schedule''s $8), into the chosen account, in Leo''s budget, today, by Leo');
select is(pg_temp.balance('Leo_jar'), 5.00::numeric, 'the balance goes up by the amount');
select is((select concat_ws(' ', status, received_transaction_id = pg_temp.id('leo_tx'), received_by = pg_temp.id('Leo'))
           from steward.allowance_entries where schedule_id = pg_temp.id('leo_sched') and due_date = pg_temp.today()),
          'received t t', 'the entry is received and linked');

-- Two taps: the second finds it received and adds nothing (the row lock makes a racing tap wait).
select is(pg_temp.mark_as('Pat', (select id from steward.allowance_entries where schedule_id = pg_temp.id('leo_sched') and due_date = pg_temp.today())),
          'already_received', 'a second tap returns already received');
select is(pg_temp.id('last_tx'), pg_temp.id('leo_tx'), 'with the same transaction');
select is((select count(*) from steward.transactions where source = 'allowance'), 1::bigint, 'and no second transaction');
select ok((select prosrc ~* 'where e\.id = p_entry_id for update' from pg_proc where proname = 'mark_allowance_received'),
          'the function locks the entry row before it checks the status, so a racing tap waits');

-- A parent marks one too; the history records the parent's entry in the child's budget.
select is(pg_temp.mark_as('Pat', (select id from steward.allowance_entries where schedule_id = pg_temp.id('leo_sched') and due_date = pg_temp.today() - 7)),
          'received', 'a parent who can edit the budget marks one received');
select is((select count(*) from steward.audit_events where table_name = 'transactions' and row_id = pg_temp.id('last_tx')
           and actor_person_id = pg_temp.id('Pat')), 1::bigint, 'the history records the parent''s income entry');

-- Who else: nobody.
select matches(pg_temp.mark_as('Mia', (select id from steward.allowance_entries where schedule_id = pg_temp.id('leo_sched') and due_date = pg_temp.today() - 14)),
               '^P0002 not_found', 'a sibling cannot mark it');
select matches(pg_temp.mark_as('Ana', (select id from steward.allowance_entries where schedule_id = pg_temp.id('leo_sched') and due_date = pg_temp.today() - 14)),
               '^P0002 not_found', 'the other adult cannot mark it');
select matches(pg_temp.mark_as('Ray', (select id from steward.allowance_entries where schedule_id = pg_temp.id('leo_sched') and due_date = pg_temp.today() - 14)),
               '^P0002 not_found', 'a parent in another household cannot mark it');
insert into steward.allowance_schedules (household_id, budget_id, child_person_id, amount, frequency, day, start_date, destination_record_id)
  values (pg_temp.id('Oaks'), pg_temp.budget_of('Sam'), pg_temp.id('Sam'), 5, 'weekly', 1, pg_temp.today() - 30, pg_temp.id('Sam_main'));
insert into t_ids select 'sam_sched', id from steward.allowance_schedules where child_person_id = pg_temp.id('Sam');
select pg_temp.entry('sam_entry', 'sam_sched', pg_temp.today() - 1, 5);
select matches(pg_temp.mark_as('Pat', pg_temp.id('sam_entry')), '^42501 not_allowed',
               'a parent who only reads a signed-in adult child''s budget cannot mark it');
select is(pg_temp.mark_as('Sam', pg_temp.id('sam_entry')), 'received', 'the adult child marks their own');

-- Not yet due, and where the money goes (B-3).
select pg_temp.entry('future', 'leo_sched', pg_temp.today() + 3, 5);
select matches(pg_temp.mark_as('Leo', pg_temp.id('future')), '^P0001 not_due', 'an entry not due yet cannot be received');
update steward.balance_records set archived_at = now() where id = pg_temp.id('Leo_jar');
select is(pg_temp.mark_as('Leo', (select id from steward.allowance_entries where schedule_id = pg_temp.id('leo_sched') and due_date = pg_temp.today() - 14)),
          'received', 'with the chosen account closed it is still received');
select is((select balance_record_id from steward.transactions where id = pg_temp.id('last_tx')), pg_temp.id('Leo_main'),
          'into the main spending account');

select * from finish();
rollback;
