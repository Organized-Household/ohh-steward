-- S2.5 Access test suite (DIP-S2.5). Every FC-04 role pair and setting, as a grid.
-- TC-2.5-1 and TC-2.5-4. The coverage table in supabase/tests/README.md names each case.
-- Runs with `supabase test db` against a fresh local stack; everything rolls back.
-- Invented households and people only. Each grid cell is one assertion whose message
-- names the case, the phase, who looks and whose budget, so a failing CI run says which
-- rule broke.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = steward, public, extensions;

-- AC4: refuse to run on a database that already holds households (never a shared or
-- hosted database). The whole file stops here, which CI reports as a failure.
do $$
begin
  if exists (select 1 from steward.households) then
    raise exception 'access suite: the database is not empty; it runs only on a fresh local database';
  end if;
end $$;

select plan(193);

-- Helpers -----------------------------------------------------------------------------
create temporary table t_ids (name text primary key, id uuid not null);

create function pg_temp.id(p_name text) returns uuid
language sql as $$ select id from t_ids where name = p_name $$;

create function pg_temp.today(p_household text) returns date
language sql as $$ select (now() at time zone time_zone)::date from steward.households where id = pg_temp.id(p_household) $$;

-- A birth month (always the 1st, DIP-S5.7): p_years and p_months before the household's today.
create function pg_temp.born(p_household text, p_years int, p_months int default 0) returns date
language sql as $$
  select date_trunc('month', pg_temp.today(p_household) - make_interval(years => p_years, months => p_months))::date
$$;

create function pg_temp.make_household(p_key text, p_name text, p_owner_key text, p_owner_name text, p_time_zone text) returns void
language plpgsql as $$
declare
  v_household uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
begin
  set constraints all deferred;
  insert into steward.households (id, name, owner_person_id, time_zone)
    values (v_household, p_name, v_owner, p_time_zone);
  insert into steward.people (id, household_id, display_name, role, sign_in_type)
    values (v_owner, v_household, p_owner_name, 'parent', 'email');
  set constraints all immediate;
  insert into t_ids values (p_key, v_household), (p_owner_key, v_owner);
end $$;

create function pg_temp.add_person(p_key text, p_household text, p_name text, p_role steward.person_role,
                                   p_sign_in steward.sign_in_type, p_birth date default null,
                                   p_username text default null) returns void
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into steward.people (id, household_id, display_name, role, sign_in_type, birth_month, username)
    values (v_id, pg_temp.id(p_household), p_name, p_role, p_sign_in, p_birth, p_username);
  insert into t_ids values (p_key, v_id);
end $$;

-- The budget a grid target names: a person's key, or 'hh:<household key>'.
create function pg_temp.target_budget(p_target text) returns uuid
language sql as $$
  select case when p_target like 'hh:%'
    then (select id from steward.budgets where household_id = pg_temp.id(substr(p_target, 4)) and kind = 'household')
    else (select id from steward.budgets where owner_person_id = pg_temp.id(p_target) and kind = 'personal')
  end
$$;

-- Links an invented auth user to the person (without a sign-in) and makes it the caller.
create function pg_temp.sign_in_as(p_person text) returns void
language plpgsql as $$
declare
  v_user uuid;
begin
  select auth_user_id into v_user from steward.people where id = pg_temp.id(p_person);
  if v_user is null then
    v_user := gen_random_uuid();
    insert into auth.users (id, aud, role, email)
      values (v_user, 'authenticated', 'authenticated', v_user::text || '@example.invalid');
    update steward.people set auth_user_id = v_user where id = pg_temp.id(p_person);
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
end $$;

create function pg_temp.sign_out() returns void
language sql as $$ select set_config('request.jwt.claims', '', true) $$;

-- The person's first sign-in: Auth records it on auth.users, and S2.1's trigger copies it.
create function pg_temp.first_sign_in(p_person text) returns void
language plpgsql as $$
begin
  perform pg_temp.sign_in_as(p_person);
  perform pg_temp.sign_out();
  update auth.users set last_sign_in_at = now()
    where id = (select auth_user_id from steward.people where id = pg_temp.id(p_person));
end $$;

create function pg_temp.count_as(p_person text, p_sql text, p_role text default 'authenticated') returns bigint
language plpgsql as $$
declare
  v_count bigint;
begin
  if p_person is null then
    perform pg_temp.sign_out();
  else
    perform pg_temp.sign_in_as(p_person);
  end if;
  if p_role = 'anon' then
    set local role anon;
  else
    set local role authenticated;
  end if;
  execute p_sql into v_count;
  reset role;
  perform pg_temp.sign_out();
  return v_count;
end $$;

-- 'yes' when the person sees the budget and its seeded transaction, 'no' when neither,
-- 'partial' otherwise (which never matches an expected value).
create function pg_temp.reads(p_person text, p_target text) returns text
language plpgsql as $$
declare
  v_seen bigint;
begin
  v_seen := pg_temp.count_as(p_person, format(
    'select (select count(*) from steward.budgets where id = %1$L) + (select count(*) from steward.transactions where budget_id = %1$L and description = %2$L)',
    pg_temp.target_budget(p_target), 'Seed row'));
  return case v_seen when 2 then 'yes' when 0 then 'no' else 'partial' end;
end $$;

-- 'yes' when the person may add a transaction to the budget; 'no' when row level
-- security, a missing grant or S2.2's person check refuses it; anything else is returned
-- as its SQLSTATE and message, which never matches an expected value.
create function pg_temp.writes(p_person text, p_target text) returns text
language plpgsql as $$
declare
  v_budget uuid := pg_temp.target_budget(p_target);
  v_sql text;
begin
  select format('insert into steward.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on) values (%L, %L, %L, 1, %L, date %L)',
                br.household_id, br.budget_id, br.id, 'Grid entry', '2026-12-02')
    into v_sql
    from steward.balance_records br where br.budget_id = v_budget;
  perform pg_temp.sign_in_as(p_person);
  begin
    set local role authenticated;
    execute v_sql;
    reset role;
  exception when others then
    perform pg_temp.sign_out();
    if sqlstate = '42501' or (sqlstate = 'P0001' and sqlerrm = 'person_required') then
      return 'no';
    end if;
    return sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.sign_out();
  return 'yes';
end $$;

-- The grid. Expected values are written out by hand from PIB §6.2, never computed.
create temporary table t_grid (
  n serial primary key,
  case_id text not null,
  phase text not null,
  viewer text not null,
  target text not null,
  want_read text not null check (want_read in ('yes', 'no')),
  want_write text not null check (want_write in ('yes', 'no'))
);

create function pg_temp.grid(p_phase text, p_rows text) returns void
language plpgsql as $$
declare
  v_line text;
  v_parts text[];
begin
  foreach v_line in array string_to_array(btrim(p_rows, E' \n'), E'\n') loop
    continue when btrim(v_line) = '';
    v_parts := regexp_split_to_array(trim(v_line), '\s+');
    insert into t_grid (case_id, phase, viewer, target, want_read, want_write)
      values (v_parts[1], p_phase, v_parts[2], v_parts[3], v_parts[4], v_parts[5]);
  end loop;
end $$;

-- Runs every cell of a phase: one assertion for reading, one for writing.
create function pg_temp.check_phase(p_phase text) returns setof text
language plpgsql as $$
declare
  c record;
begin
  for c in select * from t_grid where phase = p_phase order by n loop
    return next is(pg_temp.reads(c.viewer, c.target), c.want_read,
                   format('%s (%s): %s reads %s', c.case_id, c.phase, c.viewer, c.target));
    return next is(pg_temp.writes(c.viewer, c.target), c.want_write,
                   format('%s (%s): %s writes in %s', c.case_id, c.phase, c.viewer, c.target));
  end loop;
end $$;

set constraints all immediate;

-- Setup -------------------------------------------------------------------------------
-- Household k (Pacific/Kiritimati, UTC+14) and household p (Pacific/Pago_Pago, UTC-11):
-- their local dates always differ from each other, and at every moment at least one of
-- them differs from the UTC date, so a rule that ignored the household time zone fails.
select pg_temp.make_household('k', 'Halvorsen Test Home', 'k_owner', 'Maren Halvorsen', 'Pacific/Kiritimati');
select pg_temp.add_person('k_par', 'k', 'Tobias Halvorsen', 'parent', 'email');
select pg_temp.add_person('k_17', 'k', 'Ilse Halvorsen', 'child', 'email', pg_temp.born('k', 18, 0));
select pg_temp.add_person('k_18', 'k', 'Sander Halvorsen', 'child', 'none', pg_temp.born('k', 18, 1));
select pg_temp.add_person('k_oa', 'k', 'Greta Halvorsen', 'other_adult', 'email');

select pg_temp.make_household('p', 'Tuilagi Test Home', 'p_owner', 'Sina Tuilagi', 'Pacific/Pago_Pago');
select pg_temp.add_person('p_12', 'p', 'Lagi Tuilagi', 'child', 'none', pg_temp.born('p', 12));
select pg_temp.add_person('p_17', 'p', 'Malia Tuilagi', 'child', 'username_pin', pg_temp.born('p', 18, 0), 'malia_t');
select pg_temp.add_person('p_18', 'p', 'Ioane Tuilagi', 'child', 'username_pin', pg_temp.born('p', 18, 1), 'ioane_t');
select pg_temp.add_person('p_19', 'p', 'Fetu Tuilagi', 'child', 'none', pg_temp.born('p', 19));

select pg_temp.make_household('d', 'Ostrowski Test Home', 'd_owner', 'Kasia Ostrowski', 'America/Toronto');
select pg_temp.add_person('d_9', 'd', 'Jan Ostrowski', 'child', 'email', pg_temp.born('d', 9));

-- One account and one seeded transaction in every budget.
do $$
declare
  b record;
  v_account uuid;
begin
  for b in select id, household_id, currency, owner_person_id from steward.budgets loop
    v_account := gen_random_uuid();
    insert into steward.balance_records (id, household_id, budget_id, kind, name, currency, opening_balance)
      values (v_account, b.household_id, b.id, 'account', 'Test account', b.currency, 10);
    -- Written by the budget's owner, or the household owner for the household budget.
    perform pg_temp.sign_in_as((select name from t_ids where id = coalesce(b.owner_person_id,
      (select owner_person_id from steward.households where id = b.household_id))));
    insert into steward.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on)
      values (b.household_id, b.id, v_account, 1, 'Seed row', date '2026-12-01');
    perform pg_temp.sign_out();
  end loop;
end $$;

-- Household d gets a row in every other table too, with people named in each "who" column,
-- so its deletion later goes through every link to a person.
do $$
declare
  v_h uuid := pg_temp.id('d');
  v_kid_budget uuid := pg_temp.target_budget('d_9');
  v_kid_account uuid := (select id from steward.balance_records where budget_id = pg_temp.target_budget('d_9'));
  v_schedule uuid;
  v_tx uuid;
  v_period uuid;
  v_category uuid;
begin
  insert into steward.categories (household_id, name) values (v_h, 'Snacks') returning id into v_category;
  insert into steward.periods (household_id, budget_id, start_date, end_date)
    values (v_h, v_kid_budget, date '2026-12-01', date '2026-12-31') returning id into v_period;
  insert into steward.budget_lines (household_id, period_id, category_id, planned_amount) values (v_h, v_period, v_category, 20);
  insert into steward.daily_limits (household_id, child_person_id, amount) values (v_h, pg_temp.id('d_9'), 5);
  insert into steward.allowance_schedules (household_id, budget_id, child_person_id, amount, frequency, day, start_date, destination_record_id)
    values (v_h, v_kid_budget, pg_temp.id('d_9'), 5, 'weekly', 6, date '2026-12-01', v_kid_account) returning id into v_schedule;
  perform pg_temp.sign_in_as('d_owner');
  insert into steward.transactions (household_id, budget_id, balance_record_id, direction, amount, description, occurred_on)
    values (v_h, v_kid_budget, v_kid_account, 'income', 5, 'Allowance', date '2026-12-05') returning id into v_tx;
  perform pg_temp.sign_out();
  insert into steward.allowance_entries (household_id, budget_id, schedule_id, due_date, amount, status, received_transaction_id, received_by)
    values (v_h, v_kid_budget, v_schedule, date '2026-12-05', 5, 'received', v_tx, pg_temp.id('d_owner'));
  insert into steward.purchase_requests (household_id, budget_id, child_person_id, amount, description, balance_record_id, status, decided_by, decided_at)
    values (v_h, v_kid_budget, pg_temp.id('d_9'), 3, 'Comic', v_kid_account, 'approved', pg_temp.id('d_owner'), now());
  insert into steward.notices (household_id, recipient_person_id, kind, payload)
    values (v_h, pg_temp.id('d_owner'), 'visibility_changed', '{"changed_by": null, "old": true, "new": false}');
end $$;

-- Sanity of the setup itself --------------------------------------------------------------
select is((select count(*) from steward.budgets), 15::bigint, 'setup: 15 budgets (5 + 5 + 2 people and 3 household budgets)');
select isnt(pg_temp.today('k'), pg_temp.today('p'), 'setup: the two households are on different dates right now');
select is((select count(*) from steward.people where first_signed_in_at is not null), 0::bigint, 'setup: nobody has signed in yet');

-- Ages and birthdays in the household time zone (DVP S2.5 item 2) -----------------------
-- DIP-S5.7 B-2: a child counts as 18 from the 1st of the month after their 18th birthday month.
select ok(private.is_minor(pg_temp.id('k_17')), 'BD-1: in Kiritimati, a child in their 18th birthday month there is under 18');
select ok(not private.is_minor(pg_temp.id('k_18')), 'BD-2: in Kiritimati, a child past their 18th birthday month there is 18');
select ok(private.is_minor(pg_temp.id('p_17')), 'BD-3: in Pago Pago, a child in their 18th birthday month there is under 18');
select ok(not private.is_minor(pg_temp.id('p_18')), 'BD-4: in Pago Pago, a child past their 18th birthday month there is 18');

-- Phase "on": household k with parent visibility on, before any child signs in ----------
-- Columns: case, viewer, target budget, reads, writes. hh:k is k's household budget.
-- k_18 has no app access and has never signed in, so it is not a viewer yet.
select pg_temp.grid('on', $g$
  PP-1  k_owner k_owner yes yes
  PP-1  k_owner k_par   yes no
  PP-1  k_par   k_par   yes yes
  PP-1  k_par   k_owner yes no
  HB-1  k_owner hh:k    yes yes
  HB-1  k_par   hh:k    yes yes
  PC-1  k_owner k_17    yes yes
  PC-1  k_par   k_17    yes yes
  NA-2  k_owner k_18    yes yes
  NA-2  k_par   k_18    yes yes
  OA-1  k_owner k_oa    no  no
  OA-1  k_par   k_oa    no  no
  OA-1  k_oa    k_oa    yes yes
  OA-1  k_oa    k_owner no  no
  OA-1  k_oa    k_par   no  no
  OA-1  k_oa    k_17    no  no
  OA-1  k_oa    k_18    no  no
  OA-1  k_oa    hh:k    no  no
  CC-1  k_17    k_17    yes yes
  CC-1  k_17    k_18    no  no
  CH-1  k_17    hh:k    no  no
  CP-1  k_17    k_owner no  no
  CP-1  k_17    k_par   no  no
  CP-1  k_17    k_oa    no  no
$g$);

-- Phase "off": the owner has turned parent visibility off ------------------------------
select pg_temp.grid('off', $g$
  PP-2  k_owner k_owner yes yes
  PP-2  k_owner k_par   no  no
  PP-2  k_par   k_par   yes yes
  PP-2  k_par   k_owner no  no
  HB-2  k_owner hh:k    yes yes
  HB-2  k_par   hh:k    yes yes
  PC-2  k_owner k_17    yes yes
  PC-2  k_par   k_17    yes yes
  OA-2  k_owner k_oa    no  no
  OA-2  k_oa    k_oa    yes yes
$g$);

-- Phase "signed-in": visibility back on; k_18 (18 today, no app access) signs in -------
select pg_temp.grid('signed-in', $g$
  PP-3  k_owner k_par   yes no
  PP-3  k_par   k_owner yes no
  NA-3  k_owner k_18    yes no
  NA-3  k_par   k_18    yes no
  NA-3  k_18    k_18    yes yes
  CC-2  k_18    k_17    no  no
  CC-2  k_17    k_18    no  no
  CH-2  k_18    hh:k    no  no
  CP-2  k_18    k_owner no  no
  CP-2  k_18    k_par   no  no
  CP-2  k_18    k_oa    no  no
  PC-1  k_owner k_17    yes yes
$g$);

-- Phase "p-before": household p, nobody but the owner has signed in --------------------
-- p_12 has no app access (under 18); p_17 (username and PIN) is in their 18th birthday month there;
-- p_18 (username and PIN) is past their 18th birthday month there; p_19 has no app access and is 19.
select pg_temp.grid('p-before', $g$
  NA-1  p_owner p_12    yes yes
  PC-1  p_owner p_17    yes yes
  PC-3  p_owner p_18    yes yes
  NA-2  p_owner p_19    yes yes
  HB-1  p_owner hh:p    yes yes
  PP-1  p_owner p_owner yes yes
$g$);

-- Phase "p-after": p_12, p_17, p_18 and p_19 have each signed in once --------------------
select pg_temp.grid('p-after', $g$
  NA-4  p_owner p_12    yes yes
  PC-1  p_owner p_17    yes yes
  PC-4  p_owner p_18    yes no
  NA-3  p_owner p_19    yes no
  NA-4  p_12    p_12    yes yes
  CC-1  p_12    p_17    no  no
  CC-1  p_12    p_19    no  no
  CH-1  p_12    hh:p    no  no
  CP-1  p_12    p_owner no  no
  CC-1  p_17    p_17    yes yes
  CC-1  p_17    p_12    no  no
  CC-2  p_18    p_18    yes yes
  CC-2  p_18    p_17    no  no
  CH-2  p_19    hh:p    no  no
  CC-2  p_19    p_19    yes yes
  CP-2  p_19    p_owner no  no
$g$);

-- Phase "cross": nobody reaches another household's budgets ----------------------------
select pg_temp.grid('cross', $g$
  SH-1  k_owner p_owner no no
  SH-1  k_owner p_12    no no
  SH-1  k_owner hh:p    no no
  SH-1  k_par   p_19    no no
  SH-1  k_17    p_17    no no
  SH-1  k_oa    hh:p    no no
  SH-1  p_owner k_owner no no
  SH-1  p_owner k_17    no no
  SH-1  p_owner k_18    no no
  SH-1  p_owner hh:k    no no
  SH-1  p_12    k_17    no no
  SH-1  d_owner k_owner no no
  SH-1  d_owner p_owner no no
$g$);

-- Phase "d-before": household d before it is deleted -------------------------------------
select pg_temp.grid('d-before', $g$
  DH-1  d_owner d_owner yes yes
  DH-1  d_owner d_9     yes yes
  DH-1  d_9     d_9     yes yes
$g$);

-- Every cell is still there (a cell can't drop out of the grid unnoticed).
select is((select count(*) from t_grid), 84::bigint, 'the grid holds all 84 cells');

-- Run the grid ----------------------------------------------------------------------------
select * from pg_temp.check_phase('on');

select is((select pg_temp.count_as('k_owner', format('with u as (update steward.households set parent_visibility = false where id = %L returning 1) select count(*) from u', pg_temp.id('k')))),
          1::bigint, 'the owner turns parent visibility off');
select * from pg_temp.check_phase('off');

select is((select pg_temp.count_as('k_owner', format('with u as (update steward.households set parent_visibility = true where id = %L returning 1) select count(*) from u', pg_temp.id('k')))),
          1::bigint, 'the owner turns parent visibility back on');
select pg_temp.first_sign_in('k_18');
select isnt((select first_signed_in_at from steward.people where id = pg_temp.id('k_18')), null,
            'NA-3: the adult child with no app access has signed in for the first time');
select * from pg_temp.check_phase('signed-in');

select pg_temp.sign_in_as('p_owner');
select pg_temp.sign_out();
select * from pg_temp.check_phase('p-before');
select pg_temp.first_sign_in(k) from unnest(array['p_12', 'p_17', 'p_18', 'p_19']) k;
select is((select count(*) from steward.people where household_id = pg_temp.id('p') and first_signed_in_at is not null),
          4::bigint, 'the four children of household p have each signed in once');
select * from pg_temp.check_phase('p-after');

select * from pg_temp.check_phase('cross');

-- Signed out --------------------------------------------------------------------------------
select is(pg_temp.count_as(null, 'select (select count(*) from steward.budgets) + (select count(*) from steward.transactions) + (select count(*) from steward.people) + (select count(*) from steward.households)', 'anon'),
          0::bigint, 'AN-1: signed out, nothing is readable');
select is(pg_temp.count_as(null, 'select (select count(*) from steward.budgets) + (select count(*) from steward.transactions) + (select count(*) from steward.people) + (select count(*) from steward.households)'),
          0::bigint, 'AN-1: a session with no person behind it reads nothing');

-- Midnight in the household time zone (daily limit, DVP S2.5 item 2) ---------------------
-- Each child has a limit of 10. 8 yesterday and 8 today are both within it; 3 more dated
-- tomorrow count against today (DIP-S2.3) and go over it. In whichever household's date
-- differs from the UTC date right now, a rule using UTC dates would get one of these wrong.
insert into steward.daily_limits (household_id, child_person_id, amount)
  values (pg_temp.id('k'), pg_temp.id('k_17'), 10), (pg_temp.id('p'), pg_temp.id('p_17'), 10);

create function pg_temp.spend(p_child text, p_household text, p_days int, p_amount numeric) returns text
language plpgsql as $$
declare
  v_status text;
  v_sql text;
begin
  select format('insert into steward.transactions (household_id, budget_id, balance_record_id, amount, description, occurred_on) values (%L, %L, %L, %s, %L, %L) returning approval_status::text',
                br.household_id, br.budget_id, br.id, p_amount, 'Midnight check', pg_temp.today(p_household) + p_days)
    into v_sql
    from steward.balance_records br where br.budget_id = pg_temp.target_budget(p_child);
  perform pg_temp.sign_in_as(p_child);
  set local role authenticated;
  execute v_sql into v_status;
  reset role;
  perform pg_temp.sign_out();
  return v_status;
end $$;

select is(pg_temp.spend('k_17', 'k', -1, 8), 'not_needed', 'MN-1 (Kiritimati): 8 yesterday is within the limit');
select is(pg_temp.spend('k_17', 'k', 0, 8), 'not_needed', 'MN-1 (Kiritimati): 8 today is within the limit; yesterday does not count');
select is(pg_temp.spend('k_17', 'k', 1, 3), 'not_approved', 'MN-1 (Kiritimati): 3 more dated tomorrow counts against today and goes over');
select is(pg_temp.spend('p_17', 'p', -1, 8), 'not_needed', 'MN-2 (Pago Pago): 8 yesterday is within the limit');
select is(pg_temp.spend('p_17', 'p', 0, 8), 'not_needed', 'MN-2 (Pago Pago): 8 today is within the limit; yesterday does not count');
select is(pg_temp.spend('p_17', 'p', 1, 3), 'not_approved', 'MN-2 (Pago Pago): 3 more dated tomorrow counts against today and goes over');

-- A deleted household (S3.5 deletes it through the service role) ----------------------
select * from pg_temp.check_phase('d-before');
insert into t_ids select 'd_owner_user', auth_user_id from steward.people where id = pg_temp.id('d_owner');
insert into t_ids select 'd_9_user', auth_user_id from steward.people where id = pg_temp.id('d_9');
-- Removes every row of the household as the service role, the rows that point at others
-- first, then the household itself (its people and budgets go with it). DIP-S2.5 D-6: a
-- single `delete from households` is refused today; S3.5 owns the real deletion.
create function pg_temp.delete_household_as_service(p_household text) returns void
language plpgsql as $$
declare
  v_id uuid := pg_temp.id(p_household);
begin
  set local role service_role;
  delete from steward.allowance_entries where household_id = v_id;
  delete from steward.purchase_requests where household_id = v_id;
  delete from steward.transactions where household_id = v_id;
  delete from steward.allowance_schedules where household_id = v_id;
  delete from steward.daily_limits where household_id = v_id;
  delete from steward.notices where household_id = v_id;
  delete from steward.budget_lines where household_id = v_id;
  delete from steward.periods where household_id = v_id;
  delete from steward.balance_records where household_id = v_id;
  delete from steward.categories where household_id = v_id;
  delete from steward.households where id = v_id;
  reset role;
end $$;
select pg_temp.delete_household_as_service('d');

create function pg_temp.count_as_user(p_user text, p_sql text) returns bigint
language plpgsql as $$
declare
  v_count bigint;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(p_user))::text, true);
  set local role authenticated;  -- p_sql names no pg_temp table
  execute p_sql into v_count;
  reset role;
  perform pg_temp.sign_out();
  return v_count;
end $$;

create function pg_temp.all_rows_sql() returns text
language sql as $$
  select 'select (select count(*) from steward.households) + (select count(*) from steward.people)'
      || ' + (select count(*) from steward.budgets) + (select count(*) from steward.categories)'
      || ' + (select count(*) from steward.periods) + (select count(*) from steward.budget_lines)'
      || ' + (select count(*) from steward.balance_records) + (select count(*) from steward.transactions)'
      || ' + (select count(*) from steward.allowance_schedules) + (select count(*) from steward.allowance_entries)'
      || ' + (select count(*) from steward.daily_limits) + (select count(*) from steward.purchase_requests)'
      || ' + (select count(*) from steward.notices) + (select count(*) from steward.balance_record_totals)'
$$;

select is(pg_temp.count_as_user('d_owner_user', pg_temp.all_rows_sql()), 0::bigint, 'DH-2: the former owner of a deleted household reads nothing');
select is(pg_temp.count_as_user('d_9_user', pg_temp.all_rows_sql()), 0::bigint, 'DH-2: a former child of a deleted household reads nothing');
select is((select (select count(*) from steward.people where household_id = pg_temp.id('d'))
                + (select count(*) from steward.budgets where household_id = pg_temp.id('d'))
                + (select count(*) from steward.transactions where household_id = pg_temp.id('d'))
                + (select count(*) from steward.balance_records where household_id = pg_temp.id('d'))
                + (select count(*) from steward.allowance_entries where household_id = pg_temp.id('d'))
                + (select count(*) from steward.purchase_requests where household_id = pg_temp.id('d'))
                + (select count(*) from steward.notices where household_id = pg_temp.id('d'))),
          0::bigint, 'DH-2: none of the deleted household''s rows are left');
update auth.users set last_sign_in_at = now() where id = pg_temp.id('d_owner_user');
select is((select count(*) from steward.people where auth_user_id = pg_temp.id('d_owner_user')), 0::bigint,
          'DH-2: signing in again after the deletion brings nothing back');
select is(pg_temp.count_as('k_owner', 'select count(*) from steward.budgets'), 5::bigint,
          'DH-2: other households are unaffected (household k''s owner still reads 5 budgets)');

select * from finish();
rollback;
