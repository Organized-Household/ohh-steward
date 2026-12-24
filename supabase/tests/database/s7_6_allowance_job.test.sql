-- S7.6 Daily job: allowance due days and the 18th birthday (DIP-S7.6 Tests; TC-7.6-1 to
-- TC-7.6-4). Invented households only. The job is called with a fixed p_now so the clock is
-- the test's; the 18th-birthday rules are read with the real clock, as the app reads them.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'allowance job tests: the database is not empty; they run only on a fresh local database';
  end if;
end $$;

select plan(59);

-- Helpers ---------------------------------------------------------------------------
create temporary table t_ids (name text primary key, id uuid);

create function pg_temp.id(p_name text) returns uuid
language sql as $$ select id from t_ids where name = p_name $$;

create function pg_temp.today(p_household text) returns date
language sql as $$ select (now() at time zone time_zone)::date from steward.households where id = pg_temp.id(p_household) $$;

-- A birth month that makes a child 18 now in the household's time zone: they count as 18 from
-- the 1st of the month after their 18th birthday month (DIP-S5.7 B-2), so the month before that.
create function pg_temp.adult_birth_month(p_household text) returns date
language sql as $$ select date_trunc('month', pg_temp.today(p_household) - interval '18 years 1 month')::date $$;

create function pg_temp.make_household(p_name text, p_owner text, p_time_zone text) returns uuid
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
    values (v_household, p_name, v_owner, p_time_zone);
  insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type)
    values (v_owner, v_household, v_user, p_owner, 'parent', 'email');
  set constraints all immediate;
  insert into t_ids values (p_name, v_household), (p_owner, v_owner);
  return v_household;
end $$;

create function pg_temp.add_child(p_household text, p_name text, p_birth date) returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
  v_account uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email)
    values (v_user, 'authenticated', 'authenticated', v_user::text || '@example.invalid');
  insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type, birth_month)
    values (v_id, pg_temp.id(p_household), v_user, p_name, 'child', 'email', date_trunc('month', p_birth)::date);
  insert into steward.balance_records (id, household_id, budget_id, kind, name, currency, opening_balance, is_main_spending)
    select v_account, b.household_id, b.id, 'account', 'Invented account', b.currency, 25, true
    from steward.budgets b where b.owner_person_id = v_id and b.kind = 'personal';
  insert into t_ids values (p_name, v_id), (p_name || '_acct', v_account);
  return v_id;
end $$;

-- The first sign-in, the way Auth records it (the trigger on auth.users sets first_signed_in_at).
create function pg_temp.sign_in(p_name text) returns void
language sql as $$
  update auth.users set last_sign_in_at = now()
  where id = (select auth_user_id from steward.people where id = pg_temp.id(p_name))
$$;

create function pg_temp.budget_of(p_person text) returns uuid
language sql as $$ select id from steward.budgets where owner_person_id = pg_temp.id(p_person) and kind = 'personal' $$;

create function pg_temp.add_schedule(p_key text, p_child text, p_frequency steward.allowance_frequency, p_day int,
                                     p_start date, p_saved timestamptz, p_active boolean default true) returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into steward.allowance_schedules (id, household_id, budget_id, child_person_id, amount, frequency, day,
                                          start_date, destination_record_id, active, created_at, entries_from)
    select v_id, p.household_id, pg_temp.budget_of(p_child), p.id, 5, p_frequency, p_day, p_start,
           pg_temp.id(p_child || '_acct'), p_active, p_saved, (p_saved at time zone h.time_zone)::date
    from steward.people p join steward.households h on h.id = p.household_id where p.id = pg_temp.id(p_child);
  insert into t_ids values (p_key, v_id);
  return v_id;
end $$;

-- The due dates a schedule has entries for, oldest first, or 'none'.
create function pg_temp.dates(p_schedule text) returns text
language sql as $$
  select coalesce(string_agg(due_date::text, ',' order by due_date), 'none')
  from steward.allowance_entries where schedule_id = pg_temp.id(p_schedule)
$$;
create function pg_temp.has_date(p_schedule text, p_date date) returns boolean
language sql as $$
  select exists (select 1 from steward.allowance_entries where schedule_id = pg_temp.id(p_schedule) and due_date = p_date)
$$;
create function pg_temp.entry_count(p_schedule text) returns bigint
language sql as $$ select count(*) from steward.allowance_entries where schedule_id = pg_temp.id(p_schedule) $$;
create function pg_temp.run(p_now timestamptz) returns integer
language sql as $$ select private.create_due_allowance_entries(p_now) $$;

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

create function pg_temp.entry_sql(p_child text, p_amount numeric, p_direction text default 'expense') returns text
language sql as $$
  select format('insert into steward.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on, direction) select household_id, id, %L, %s, %L, (now() at time zone %L)::date, %L from steward.budgets where id = %L',
    pg_temp.id(p_child || '_acct'), p_amount, 'Invented entry',
    (select h.time_zone from steward.households h join steward.people p on p.household_id = h.id where p.id = pg_temp.id(p_child)),
    p_direction, pg_temp.budget_of(p_child))
$$;

-- Invented households --------------------------------------------------------------
-- Maple, Toronto (daylight saving 2027: Mar 14 and Nov 7). Atoll, Kiritimati (UTC+14). Reef, Pago Pago (UTC-11).
select pg_temp.make_household('Maple', 'Lia', 'America/Toronto');
select pg_temp.add_child('Maple', 'Rex', '2015-06-01');
select pg_temp.add_child('Maple', 'Nia', '2009-03-20');   -- born March 2009: 18 from Thu 2027-04-01, has signed in
select pg_temp.add_child('Maple', 'Oli', '2009-03-20');   -- born March 2009: 18 from Thu 2027-04-01, no sign-in yet
select pg_temp.add_child('Maple', 'Ben', '2016-02-02');   -- removed below
select pg_temp.sign_in('Rex');
select pg_temp.sign_in('Nia');
select pg_temp.make_household('Atoll', 'Ana', 'Pacific/Kiritimati');
select pg_temp.add_child('Atoll', 'Tavi', '2014-04-04');
select pg_temp.add_child('Atoll', 'Gus', '2014-05-05');   -- budget archived below
select pg_temp.add_child('Atoll', 'Ira', '2009-03-15');   -- born March 2009: 18 from 2027-04-01, has signed in
select pg_temp.sign_in('Ira');
select pg_temp.make_household('Reef', 'Sione', 'Pacific/Pago_Pago');
select pg_temp.add_child('Reef', 'Sefa', '2013-07-07');
select pg_temp.add_child('Reef', 'Malu', '2009-03-15');   -- born March 2009: 18 from 2027-04-01, has signed in
select pg_temp.sign_in('Malu');

-- Saved Mon 2027-03-01 at 10:00 in Toronto unless the case says otherwise.
select pg_temp.add_schedule('R_week', 'Rex', 'weekly', 6, '2027-03-01', '2027-03-01 15:00Z');
select pg_temp.add_schedule('R_two', 'Rex', 'every_two_weeks', 3, '2027-03-04', '2027-03-01 15:00Z');
select pg_temp.add_schedule('R_month', 'Rex', 'monthly', 31, '2027-01-01', '2027-01-01 15:00Z');
select pg_temp.add_schedule('R_off', 'Rex', 'weekly', 6, '2027-03-01', '2027-03-01 15:00Z', false);
select pg_temp.add_schedule('R_late', 'Rex', 'weekly', 6, '2026-09-05', '2027-03-01 15:00Z');  -- saved months after its start
select pg_temp.add_schedule('R_sun', 'Rex', 'weekly', 7, '2027-03-01', '2027-03-01 15:00Z');
select pg_temp.add_schedule('N_week', 'Nia', 'weekly', 6, '2027-03-01', '2027-03-01 15:00Z');
select pg_temp.add_schedule('O_week', 'Oli', 'weekly', 6, '2027-03-01', '2027-03-01 15:00Z');
select pg_temp.add_schedule('B_week', 'Ben', 'weekly', 6, '2027-03-01', '2027-03-01 15:00Z');
select pg_temp.add_schedule('T_sat', 'Tavi', 'weekly', 6, '2027-03-01', '2027-02-28 12:00Z');
select pg_temp.add_schedule('G_sat', 'Gus', 'weekly', 6, '2027-03-01', '2027-02-28 12:00Z');
select pg_temp.add_schedule('S_sat', 'Sefa', 'weekly', 6, '2027-03-01', '2027-03-01 12:00Z');
-- Day 31 and day 1: Mar 31 is the day before Apr 1, the first day they count as 18.
select pg_temp.add_schedule('N_m31', 'Nia', 'monthly', 31, '2027-03-01', '2027-03-01 15:00Z');
select pg_temp.add_schedule('N_m1', 'Nia', 'monthly', 1, '2027-03-01', '2027-03-01 15:00Z');
select pg_temp.add_schedule('I_m31', 'Ira', 'monthly', 31, '2027-03-01', '2027-02-28 12:00Z');
select pg_temp.add_schedule('I_m1', 'Ira', 'monthly', 1, '2027-03-01', '2027-02-28 12:00Z');
select pg_temp.add_schedule('M_m31', 'Malu', 'monthly', 31, '2027-03-01', '2027-03-01 12:00Z');
select pg_temp.add_schedule('M_m1', 'Malu', 'monthly', 1, '2027-03-01', '2027-03-01 12:00Z');
update steward.people set status = 'removed' where id = pg_temp.id('Ben');
update steward.budgets set archived_at = now() where id = pg_temp.budget_of('Gus');

-- Who may run it; the hourly job (DIP-S7.6 D-1, D-3; coordinator notes 1 and 2) -------
select ok(not has_function_privilege('authenticated', 'private.create_due_allowance_entries(timestamptz)', 'execute')
      and not has_function_privilege('anon', 'private.create_due_allowance_entries(timestamptz)', 'execute')
      and not has_function_privilege('service_role', 'private.create_due_allowance_entries(timestamptz)', 'execute'),
  'nobody but the database owner may run the job');
select matches(pg_temp.try_as('Lia', 'select private.create_due_allowance_entries()'), '^42501 ',
  'a signed-in parent calling it is refused');
select is((select count(*) from steward.allowance_entries), 0::bigint, 'and creates nothing');
select is((select schedule || ' | ' || command from cron.job where jobname = 'create-due-allowance-entries'),
  '5 * * * * | select private.create_due_allowance_entries()', 'the job runs hourly at five past, under its fixed name');
do $$
begin
  if exists (select 1 from cron.job where jobname = 'create-due-allowance-entries') then
    perform cron.unschedule('create-due-allowance-entries');
  end if;
  perform cron.schedule('create-due-allowance-entries', '5 * * * *', 'select private.create_due_allowance_entries()');
end $$;
select is((select count(*) from cron.job where jobname = 'create-due-allowance-entries'), 1::bigint,
  'running the migration''s scheduling step again leaves one job');

-- Household time zone: already tomorrow there, still today in UTC (TR-9; note 4) -----
-- 2027-03-05 12:00 UTC is Sat Mar 6 02:00 in Kiritimati and Fri Mar 5 01:00 in Pago Pago.
select ok(pg_temp.run('2027-03-05 12:00Z') >= 1, 'run 1 creates entries');
select is(('2027-03-05 12:00Z'::timestamptz at time zone 'UTC')::date, '2027-03-05'::date, 'setup: it is still Friday in UTC');
select is(pg_temp.dates('T_sat'), '2027-03-06', 'Kiritimati, already Saturday there: Saturday''s entry exists');
select is(pg_temp.dates('S_sat'), 'none', 'Pago Pago, still Friday there: no Saturday entry yet');
select is(pg_temp.dates('R_week'), 'none', 'Toronto, still Friday there: no Saturday entry yet');
select is(pg_temp.dates('R_month'), '2027-01-31,2027-02-28', 'monthly day 31: January 31, then February''s last day');
select is(pg_temp.dates('G_sat'), 'none', 'an archived budget gets nothing');

-- One entry per due day; a second run creates nothing (AC1, AC4) --------------------
select is(pg_temp.run('2027-03-07 12:00Z'), 6, 'run 2 creates exactly the six now due: four Toronto Saturdays, Toronto''s Sunday and Pago Pago''s Saturday');
select is(pg_temp.dates('R_week'), '2027-03-06', 'one entry for the due Saturday');
select is(pg_temp.dates('S_sat'), '2027-03-06', 'Pago Pago''s Saturday entry now exists');
select is(pg_temp.run('2027-03-07 12:00Z'), 0, 'the same run again creates nothing');
select is(pg_temp.entry_count('R_week'), 1::bigint, 'still exactly one entry for that due day');

-- A received entry stays as it is.
select is(pg_temp.try_as('Rex', pg_temp.entry_sql('Rex', 5, 'income')), 'ok:1', 'setup: the allowance income');
update steward.allowance_entries
  set status = 'received',
      received_transaction_id = (select id from steward.transactions where budget_id = pg_temp.budget_of('Rex') and direction = 'income')
  where schedule_id = pg_temp.id('R_week') and due_date = '2027-03-06';

-- Across the spring daylight-saving change in Toronto (note 4) -----------------------
-- Midnight on Sun Mar 14 is still EST (UTC-5): 04:30 UTC is Sat 23:30, 05:30 UTC is Sun 00:30.
select ok(pg_temp.run('2027-03-14 04:30Z') >= 0, 'run 3: Saturday 23:30 in Toronto');
select ok(not pg_temp.has_date('R_sun', '2027-03-14'), 'Sunday''s entry is not there before midnight in Toronto');
select ok(pg_temp.run('2027-03-14 05:30Z') >= 1, 'run 4: Sunday 00:30 in Toronto');
select ok(pg_temp.has_date('R_sun', '2027-03-14'), 'Sunday''s entry is there just after midnight in Toronto');

-- Catch-up after missed runs (DVP row 30) --------------------------------------------
-- No run for two weeks; Sun Mar 28 13:00 in Toronto (EDT).
select ok(pg_temp.run('2027-03-28 17:00Z') > 0, 'run 5, after missed runs');
select is(pg_temp.dates('R_week'), '2027-03-06,2027-03-13,2027-03-20,2027-03-27', 'every missed Saturday is caught up, none twice');
select is(pg_temp.run('2027-03-28 17:00Z'), 0, 'running again at once creates nothing');
select is((select status::text || '/' || (received_transaction_id is not null)::text from steward.allowance_entries
           where schedule_id = pg_temp.id('R_week') and due_date = '2027-03-06'), 'received/true',
  'the received entry is untouched');
select is(pg_temp.dates('R_two'), '2027-03-10,2027-03-24', 'every two weeks: the first Wednesday on or after the start, then every 14 days');
select is(pg_temp.dates('R_month'), '2027-01-31,2027-02-28', 'monthly day 31: March''s comes on the 31st, not yet');
select is(pg_temp.dates('R_off'), 'none', 'an inactive schedule gets nothing');
select is(pg_temp.dates('B_week'), 'none', 'a removed child gets nothing');
select is(pg_temp.dates('R_late'), '2027-03-06,2027-03-13,2027-03-20,2027-03-27',
  'a schedule saved months after its start: nothing before the day it was saved (B-2, note 3)');

-- The 18th birthday (B-1, DIP-S5.7 B-2): Nia has signed in, Oli has not; both born in March 2009,
-- so both count as 18 from Thu Apr 1, 2027: every March Saturday is still before that.
select is(pg_temp.dates('N_week'), '2027-03-06,2027-03-13,2027-03-20,2027-03-27', 'signed-in child: every Saturday of the 18th birthday month');
select is(pg_temp.dates('O_week'), '2027-03-06,2027-03-13,2027-03-20,2027-03-27', 'child with no sign-in: the same');

-- The stop at the 1st of the month after the 18th birthday month, in each household's time zone.
-- 2027-03-31 12:00 UTC is Thu Apr 1 02:00 in Kiritimati and Wed Mar 31 01:00 in Pago Pago.
select ok(pg_temp.run('2027-03-31 12:00Z') > 0, 'run 5b: already Apr 1 in Kiritimati, still Mar 31 in Pago Pago');
select ok(pg_temp.has_date('I_m31', '2027-03-31'), 'Kiritimati: the entry the day before the 1st of the month after the 18th birthday month exists');
select ok(not pg_temp.has_date('I_m1', '2027-04-01'), 'Kiritimati: no entry on the 1st of the month after the 18th birthday month, though it is due today there');
select ok(pg_temp.has_date('M_m31', '2027-03-31'), 'Pago Pago: the entry the day before the 1st of the month after the 18th birthday month exists');
select ok(not pg_temp.has_date('M_m1', '2027-04-01'), 'Pago Pago: nothing yet for Apr 1, which has not come there');

-- Across the autumn change: midnight on Sun Nov 7 is still EDT (UTC-4).
select ok(pg_temp.run('2027-11-07 03:30Z') > 0, 'run 6: Saturday 23:30 in Toronto, months later');
select ok(not pg_temp.has_date('R_sun', '2027-11-07') and pg_temp.has_date('R_sun', '2027-10-31'),
  'Sunday Nov 7''s entry is not there before midnight in Toronto');
select ok(pg_temp.run('2027-11-07 04:30Z') >= 1, 'run 7: Sunday 00:30 in Toronto');
select ok(pg_temp.has_date('R_sun', '2027-11-07'), 'Sunday Nov 7''s entry is there just after midnight in Toronto');
select is(pg_temp.dates('R_month'), '2027-01-31,2027-02-28,2027-03-31,2027-04-30,2027-05-31,2027-06-30,2027-07-31,2027-08-31,2027-09-30,2027-10-31',
  'monthly day 31 through the year: each month''s last day where it has no 31st');
select is(pg_temp.entry_count('N_week'), 4::bigint, 'the signed-in 18-year-old still has only the four March entries');
select ok(pg_temp.has_date('N_m31', '2027-03-31') and not pg_temp.has_date('N_m1', '2027-04-01')
          and not pg_temp.has_date('N_m31', '2027-04-30'),
  'Toronto: Mar 31 yes; Apr 1, the first day as 18, and after: no');
select ok(not pg_temp.has_date('I_m1', '2027-04-01') and not pg_temp.has_date('M_m1', '2027-04-01')
          and not pg_temp.has_date('M_m31', '2027-04-30'),
  'Kiritimati and Pago Pago: nothing from Apr 1, months later');
select is(pg_temp.entry_count('O_week'), 36::bigint, 'the child with no sign-in has every Saturday to Nov 6');

-- Oli signs in: from then on, nothing new past 18; what exists stays.
select pg_temp.sign_in('Oli');
select ok(pg_temp.run('2027-11-14 17:00Z') > 0, 'run 8, after Oli''s first sign-in');
select is(pg_temp.entry_count('O_week'), 36::bigint, 'no new entry after the first sign-in; the earlier ones stay');
select is(pg_temp.dates('B_week') || ' ' || pg_temp.dates('G_sat') || ' ' || pg_temp.dates('R_off'), 'none none none',
  'still nothing for the removed child, the archived budget or the inactive schedule');

-- AC2 and AC3 on today's real date (TC-7.6-2, TC-7.6-3). Already true through is_minor and
-- parent_can_edit_child (S2.4, S2.5); pinned here for S7.6.
-- Kai had a daily limit at 17 and is now 18, signed in. Lua is now 18, never signed in.
select pg_temp.add_child('Reef', 'Kai', (pg_temp.adult_birth_month('Reef') + interval '1 month')::date);
select pg_temp.add_child('Reef', 'Lua', pg_temp.adult_birth_month('Reef'));
insert into steward.daily_limits (household_id, child_person_id, amount)
  values (pg_temp.id('Reef'), pg_temp.id('Kai'), 10);
update steward.people set birth_month = pg_temp.adult_birth_month('Reef') where id = pg_temp.id('Kai');
select pg_temp.sign_in('Kai');
select ok(not private.is_minor(pg_temp.id('Kai')) and not private.is_minor(pg_temp.id('Lua')), 'setup: Kai and Lua are 18 now in Pago Pago');

select matches(pg_temp.try_as('Sione', pg_temp.entry_sql('Kai', 3)), '^42501 ', 'AC2: a parent can no longer add to the signed-in 18-year-old''s budget');
select is(pg_temp.try_as('Sione', format('update steward.daily_limits set amount = 12 where child_person_id = %L', pg_temp.id('Kai'))),
  'P0001 minor_required', 'AC2: a parent can no longer change their daily limit');
select is(pg_temp.try_as('Sione', format('insert into steward.daily_limits (household_id, child_person_id, amount) values (%L, %L, 5)',
  pg_temp.id('Reef'), pg_temp.id('Lua'))), 'P0001 minor_required', 'AC2: nor set one for an 18-year-old');
select matches(pg_temp.try_as('Kai', format('insert into steward.purchase_requests (household_id, budget_id, child_person_id, amount, description) values (%L, %L, %L, 4, %L)',
  pg_temp.id('Reef'), pg_temp.budget_of('Kai'), pg_temp.id('Kai'), 'Invented ask')), '^(P0001 minor_required|42501 )',
  'AC2: purchase requests stop applying');
select is(pg_temp.try_as('Kai', pg_temp.entry_sql('Kai', 50)), 'ok:1', 'Kai spends over the old limit');
select is((select approval_status::text from steward.transactions where budget_id = pg_temp.budget_of('Kai') and amount = 50),
  'not_needed', 'AC2: the limit no longer applies, so it is not marked "not approved"');

select is(pg_temp.try_as('Sione', pg_temp.entry_sql('Lua', 3)), 'ok:1', 'AC3: no first sign-in yet, so a parent can still add to the budget');
select pg_temp.sign_in('Lua');
select matches(pg_temp.try_as('Sione', pg_temp.entry_sql('Lua', 4)), '^42501 ', 'AC3: after the first sign-in, a parent can only view it');

select * from finish();
rollback;
